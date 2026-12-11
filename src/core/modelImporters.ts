import * as THREE from 'three';
import JSZip from 'jszip';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import {
  buildTagRig,
  computeBoundsFromPositions,
  defaultPartTransform,
  PART_PALETTE,
  parsePartTagFromName,
} from './partTags';
import {
  base64ToUint8,
  decodeImageBytesToRgba,
  encodePngRgba,
  pngBytesToDataUrl,
} from './pngCodec';
import type { MeshPart, ModelAsset, PartTag, TextureAsset } from './types';

function normalizePartsToHumanoidScale(parts: MeshPart[]): MeshPart[] {
  let minY = Infinity;
  let maxY = -Infinity;
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;

  for (const p of parts) {
    for (let i = 0; i < p.positions.length; i += 3) {
      const x = p.positions[i];
      const y = p.positions[i + 1];
      const z = p.positions[i + 2];
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
      if (z < minZ) minZ = z;
      if (z > maxZ) maxZ = z;
    }
  }

  const h = maxY - minY;
  if (!Number.isFinite(h) || h <= 1e-5) return parts;

  const targetH = 2.0;
  const scale = targetH / h;
  const cx = (minX + maxX) * 0.5;
  const cz = (minZ + maxZ) * 0.5;

  return parts.map((p) => {
    const nextPos = new Array<number>(p.positions.length);
    for (let i = 0; i < p.positions.length; i += 3) {
      nextPos[i] = (p.positions[i] - cx) * scale;
      nextPos[i + 1] = (p.positions[i + 1] - minY) * scale;
      nextPos[i + 2] = (p.positions[i + 2] - cz) * scale;
    }
    return {
      ...p,
      positions: nextPos,
      bounds: computeBoundsFromPositions(nextPos),
    };
  });
}

export function buildTexturedBoxGeometry(
  minX: number,
  minY: number,
  minZ: number,
  sizeX: number,
  sizeY: number,
  sizeZ: number,
  texW: number,
  texH: number,
  faceRects: Record<
    'front' | 'back' | 'left' | 'right' | 'top' | 'bottom',
    { u: number; v: number; w: number; h: number }
  >,
): { positions: number[]; normals: number[]; uvs: number[]; indices: number[] } {
  const maxX = minX + sizeX;
  const maxY = minY + sizeY;
  const maxZ = minZ + sizeZ;

  // Front is +Z facing the viewer camera; UVs use top-left (0,0) matching flipY=false Three textures
  const faces: Array<{
    key: keyof typeof faceRects;
    verts: [number, number, number][];
    norm: [number, number, number];
  }> = [
    {
      key: 'front',
      verts: [
        [minX, maxY, maxZ],
        [maxX, maxY, maxZ],
        [maxX, minY, maxZ],
        [minX, minY, maxZ],
      ],
      norm: [0, 0, 1],
    },
    {
      key: 'back',
      verts: [
        [maxX, maxY, minZ],
        [minX, maxY, minZ],
        [minX, minY, minZ],
        [maxX, minY, minZ],
      ],
      norm: [0, 0, -1],
    },
    {
      key: 'right',
      verts: [
        [minX, maxY, minZ],
        [minX, maxY, maxZ],
        [minX, minY, maxZ],
        [minX, minY, minZ],
      ],
      norm: [-1, 0, 0],
    },
    {
      key: 'left',
      verts: [
        [maxX, maxY, maxZ],
        [maxX, maxY, minZ],
        [maxX, minY, minZ],
        [maxX, minY, maxZ],
      ],
      norm: [1, 0, 0],
    },
    {
      key: 'top',
      verts: [
        [minX, maxY, minZ],
        [maxX, maxY, minZ],
        [maxX, maxY, maxZ],
        [minX, maxY, maxZ],
      ],
      norm: [0, 1, 0],
    },
    {
      key: 'bottom',
      verts: [
        [minX, minY, maxZ],
        [maxX, minY, maxZ],
        [maxX, minY, minZ],
        [minX, minY, minZ],
      ],
      norm: [0, -1, 0],
    },
  ];

  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let f = 0; f < faces.length; f++) {
    const face = faces[f];
    const r = faceRects[face.key];
    const u0 = r.u / texW;
    const v0 = r.v / texH;
    const u1 = (r.u + r.w) / texW;
    const v1 = (r.v + r.h) / texH;
    const base = f * 4;
    for (const v of face.verts) {
      positions.push(v[0], v[1], v[2]);
      normals.push(face.norm[0], face.norm[1], face.norm[2]);
    }
    uvs.push(u0, v0, u1, v0, u1, v1, u0, v1);
    indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }

  return { positions, normals, uvs, indices };
}

export function boxUvFaceRects(boxU: number, boxV: number, w: number, h: number, d: number, mirror = false) {
  const rightRect = { u: boxU, v: boxV + d, w: d, h };
  const leftRect = { u: boxU + d + w, v: boxV + d, w: d, h };
  return {
    front: { u: boxU + d, v: boxV + d, w, h },
    back: { u: boxU + d + w + d, v: boxV + d, w, h },
    right: mirror ? leftRect : rightRect,
    left: mirror ? rightRect : leftRect,
    top: { u: boxU + d, v: boxV, w, h: d },
    bottom: { u: boxU + d + w, v: boxV, w, h: d },
  };
}

function regionHasOpaquePixels(
  tex: TextureAsset,
  rx: number,
  ry: number,
  rw: number,
  rh: number,
  scaleFactor: number,
): boolean {
  const x0 = Math.max(0, Math.floor(rx * scaleFactor));
  const y0 = Math.max(0, Math.floor(ry * scaleFactor));
  const x1 = Math.min(tex.width, Math.ceil((rx + rw) * scaleFactor));
  const y1 = Math.min(tex.height, Math.ceil((ry + rh) * scaleFactor));
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const a = tex.rgba[(y * tex.width + x) * 4 + 3];
      if (a > 24) return true;
    }
  }
  return false;
}

/**
 * Ported from MineSkin-4d's StarterTemplates.fromImageTexture:
 * Detects standard 64x64, 64x32, 128x128 Minecraft skin PNGs (or general artwork)
 * and generates a multi-layered 3D rigged humanoid with exact L1/L2/T/H/A1/A2 tags + outer armor/hat 4D layers!
 */
export function buildModelFromSkinTexture(
  fileName: string,
  tex: TextureAsset,
): ModelAsset {
  const cleanName = fileName.replace(/\.[^.]+$/, '') || 'Minecraft Skin';
  const isLegacy64x32 = tex.width === tex.height * 2;
  const isStandardSquare = tex.width >= 64 && tex.width === tex.height;
  const scaleFactor = tex.width / 64;

  const texW = tex.width;
  const texH = tex.height;

  const makeSkinPart = (
    id: string,
    name: string,
    tag: PartTag,
    min: [number, number, number],
    size: [number, number, number],
    boxU: number,
    boxV: number,
    bw: number,
    bh: number,
    bd: number,
    colorHex: string,
  ): MeshPart => {
    const rects = boxUvFaceRects(
      boxU * scaleFactor,
      boxV * scaleFactor,
      bw * scaleFactor,
      bh * scaleFactor,
      bd * scaleFactor,
    );
    const geo = buildTexturedBoxGeometry(
      min[0],
      min[1],
      min[2],
      size[0],
      size[1],
      size[2],
      texW,
      texH,
      rects,
    );
    return {
      id,
      name,
      tag,
      ...geo,
      colorHex,
      textureDataUrl: tex.dataUrl,
      visible: true,
      assignedBoneId: null,
      sourceNodeName: name,
      transform: defaultPartTransform(),
      bounds: computeBoundsFromPositions(geo.positions),
    };
  };

  // Official Minecraft 64px / 128px skin layout -> 3D humanoid scaled to 2.0m (16 px/m)
  const px = 1 / 16; // 1 Bedrock pixel = 0.0625m (32 px * 0.0625 = 2.0m tall)
  const rawParts: MeshPart[] = [
    makeSkinPart('part_head', 'H_head', 'H', [-4 * px, 24 * px, -4 * px], [8 * px, 8 * px, 8 * px], 0, 0, 8, 8, 8, '#38BDF8'),
    makeSkinPart('part_body', 'T_body', 'T', [-4 * px, 12 * px, -2 * px], [8 * px, 12 * px, 4 * px], 16, 16, 8, 12, 4, '#9D6CFF'),
    makeSkinPart('part_arm_r', 'A2_rightArm', 'A2', [-8 * px, 12 * px, -2 * px], [4 * px, 12 * px, 4 * px], 40, 16, 4, 12, 4, '#A3E635'),
    makeSkinPart(
      'part_arm_l',
      'A1_leftArm',
      'A1',
      [4 * px, 12 * px, -2 * px],
      [4 * px, 12 * px, 4 * px],
      isLegacy64x32 ? 40 : 32,
      isLegacy64x32 ? 16 : 48,
      4,
      12,
      4,
      '#E056FD',
    ),
    makeSkinPart('part_leg_r', 'L2_rightLeg', 'L2', [-4 * px, 0, -2 * px], [4 * px, 12 * px, 4 * px], 0, 16, 4, 12, 4, '#FBBF24'),
    makeSkinPart(
      'part_leg_l',
      'L1_leftLeg',
      'L1',
      [0, 0, -2 * px],
      [4 * px, 12 * px, 4 * px],
      isLegacy64x32 ? 0 : 16,
      isLegacy64x32 ? 16 : 48,
      4,
      12,
      4,
      '#34D399',
    ),
  ];

  // Add second outer 3D/4D skin layers (Hat, Jacket, Sleeves, Pants) when opaque pixels are painted!
  const inf = 0.45 * px;
  if (isStandardSquare && regionHasOpaquePixels(tex, 32, 0, 32, 16, scaleFactor)) {
    rawParts.push(
      makeSkinPart(
        'part_hat',
        'H_hat_layer',
        'H',
        [-4 * px - inf, 24 * px - inf, -4 * px - inf],
        [8 * px + inf * 2, 8 * px + inf * 2, 8 * px + inf * 2],
        32,
        0,
        8,
        8,
        8,
        '#7DD3FC',
      ),
    );
  }
  if (isStandardSquare && regionHasOpaquePixels(tex, 16, 32, 24, 16, scaleFactor)) {
    rawParts.push(
      makeSkinPart(
        'part_jacket',
        'T_jacket_layer',
        'T',
        [-4 * px - inf * 0.6, 12 * px - inf * 0.6, -2 * px - inf * 0.6],
        [8 * px + inf * 1.2, 12 * px + inf * 1.2, 4 * px + inf * 1.2],
        16,
        32,
        8,
        12,
        4,
        '#B48CFF',
      ),
    );
  }
  if (isStandardSquare && regionHasOpaquePixels(tex, 40, 32, 16, 16, scaleFactor)) {
    rawParts.push(
      makeSkinPart(
        'part_rsleeve',
        'A2_sleeve_layer',
        'A2',
        [-8 * px - inf * 0.6, 12 * px - inf * 0.6, -2 * px - inf * 0.6],
        [4 * px + inf * 1.2, 12 * px + inf * 1.2, 4 * px + inf * 1.2],
        40,
        32,
        4,
        12,
        4,
        '#BEF264',
      ),
    );
  }
  if (isStandardSquare && regionHasOpaquePixels(tex, 48, 48, 16, 16, scaleFactor)) {
    rawParts.push(
      makeSkinPart(
        'part_lsleeve',
        'A1_sleeve_layer',
        'A1',
        [4 * px - inf * 0.6, 12 * px - inf * 0.6, -2 * px - inf * 0.6],
        [4 * px + inf * 1.2, 12 * px + inf * 1.2, 4 * px + inf * 1.2],
        48,
        48,
        4,
        12,
        4,
        '#F0ABFC',
      ),
    );
  }
  if (isStandardSquare && regionHasOpaquePixels(tex, 0, 32, 16, 16, scaleFactor)) {
    rawParts.push(
      makeSkinPart(
        'part_rpants',
        'L2_pants_layer',
        'L2',
        [-4 * px - inf * 0.6, -inf * 0.6, -2 * px - inf * 0.6],
        [4 * px + inf * 1.2, 12 * px + inf * 1.2, 4 * px + inf * 1.2],
        0,
        32,
        4,
        12,
        4,
        '#FDE047',
      ),
    );
  }
  if (isStandardSquare && regionHasOpaquePixels(tex, 0, 48, 16, 16, scaleFactor)) {
    rawParts.push(
      makeSkinPart(
        'part_lpants',
        'L1_pants_layer',
        'L1',
        [-inf * 0.6, -inf * 0.6, -2 * px - inf * 0.6],
        [4 * px + inf * 1.2, 12 * px + inf * 1.2, 4 * px + inf * 1.2],
        0,
        48,
        4,
        12,
        4,
        '#6EE7B7',
      ),
    );
  }

  const { parts, bones } = buildTagRig(rawParts, 'independent', false);
  return {
    id: `model_${Date.now()}`,
    name: cleanName,
    sourceFormat: 'IMAGE',
    parts,
    bones,
    rigMode: 'independent',
    textureWidth: tex.width,
    textureHeight: tex.height,
    primaryTexture: tex,
  };
}

/**
 * Parses a Wavefront .obj text (with optional .mtl + companion texture) into independent MeshParts.
 */
export function parseObjText(
  fileName: string,
  objText: string,
  mtlText?: string,
  companionTexture?: TextureAsset | null,
): ModelAsset {
  const mtlColors = new Map<string, string>();
  if (mtlText) {
    let currentMtl = '';
    for (const rawLine of mtlText.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (line.startsWith('newmtl ')) {
        currentMtl = line.slice(7).trim();
      } else if (line.startsWith('Kd ') && currentMtl) {
        const parts = line.split(/\s+/).slice(1).map(Number);
        if (parts.length >= 3 && parts.every(Number.isFinite)) {
          const toHex = (n: number) =>
            Math.max(0, Math.min(255, Math.round(n * 255)))
              .toString(16)
              .padStart(2, '0');
          mtlColors.set(currentMtl, `#${toHex(parts[0])}${toHex(parts[1])}${toHex(parts[2])}`);
        }
      }
    }
  }

  const rawVerts: number[][] = [];
  const rawUvs: number[][] = [];
  const rawNormals: number[][] = [];

  interface GroupBucket {
    name: string;
    mtlName: string;
    positions: number[];
    normals: number[];
    uvs: number[];
    indices: number[];
  }

  const buckets = new Map<string, GroupBucket>();
  let activeGroup = fileName.replace(/\.[^.]+$/, '') || 'obj_mesh';
  let activeMtl = '';

  const getBucket = (key: string, mtl: string): GroupBucket => {
    let b = buckets.get(key);
    if (!b) {
      b = { name: key, mtlName: mtl, positions: [], normals: [], uvs: [], indices: [] };
      buckets.set(key, b);
    }
    return b;
  };

  for (const rawLine of objText.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;

    const tokens = line.split(/\s+/);
    const cmd = tokens[0];
    if (cmd === 'v' && tokens.length >= 4) {
      rawVerts.push([Number(tokens[1]) || 0, Number(tokens[2]) || 0, Number(tokens[3]) || 0]);
    } else if (cmd === 'vt' && tokens.length >= 3) {
      // Flip OBJ bottom-left V to top-left V so flipY=false textures map accurately
      rawUvs.push([Number(tokens[1]) || 0, 1 - (Number(tokens[2]) || 0)]);
    } else if (cmd === 'vn' && tokens.length >= 4) {
      rawNormals.push([Number(tokens[1]) || 0, Number(tokens[2]) || 0, Number(tokens[3]) || 0]);
    } else if ((cmd === 'o' || cmd === 'g') && tokens.length >= 2) {
      activeGroup = tokens.slice(1).join('_');
    } else if (cmd === 'usemtl' && tokens.length >= 2) {
      activeMtl = tokens.slice(1).join('_');
    } else if (cmd === 'f' && tokens.length >= 4) {
      const bucketKey = activeGroup || activeMtl || 'default_part';
      const bucket = getBucket(bucketKey, activeMtl);
      const faceVerts = tokens.slice(1).map((tok) => {
        const [vStr, vtStr, vnStr] = tok.split('/');
        const vi = parseObjIndex(vStr, rawVerts.length);
        const vti = vtStr ? parseObjIndex(vtStr, rawUvs.length) : -1;
        const vni = vnStr ? parseObjIndex(vnStr, rawNormals.length) : -1;
        return { vi, vti, vni };
      });

      for (let k = 1; k < faceVerts.length - 1; k++) {
        const tri = [faceVerts[0], faceVerts[k], faceVerts[k + 1]];
        const v0 = rawVerts[tri[0].vi] ?? [0, 0, 0];
        const v1 = rawVerts[tri[1].vi] ?? [0, 0, 0];
        const v2 = rawVerts[tri[2].vi] ?? [0, 0, 0];

        const ax = v1[0] - v0[0];
        const ay = v1[1] - v0[1];
        const az = v1[2] - v0[2];
        const bx = v2[0] - v0[0];
        const by = v2[1] - v0[1];
        const bz = v2[2] - v0[2];
        let nx = ay * bz - az * by;
        let ny = az * bx - ax * bz;
        let nz = ax * by - ay * bx;
        const len = Math.hypot(nx, ny, nz) || 1;
        nx /= len;
        ny /= len;
        nz /= len;

        for (const fv of tri) {
          const base = bucket.positions.length / 3;
          const pos = rawVerts[fv.vi] ?? [0, 0, 0];
          const uv = fv.vti >= 0 ? (rawUvs[fv.vti] ?? [0, 0]) : [0, 0];
          const norm = fv.vni >= 0 ? (rawNormals[fv.vni] ?? [nx, ny, nz]) : [nx, ny, nz];
          bucket.positions.push(pos[0], pos[1], pos[2]);
          bucket.normals.push(norm[0], norm[1], norm[2]);
          bucket.uvs.push(uv[0], uv[1]);
          bucket.indices.push(base);
        }
      }
    }
  }

  let idx = 0;
  const rawParts: MeshPart[] = [];
  for (const b of buckets.values()) {
    if (b.indices.length < 3) continue;
    const tag = parsePartTagFromName(b.name);
    rawParts.push({
      id: `obj_${idx}_${Math.random().toString(36).slice(2, 6)}`,
      name: b.name,
      tag,
      positions: b.positions,
      normals: b.normals,
      uvs: b.uvs,
      indices: b.indices,
      colorHex: mtlColors.get(b.mtlName) ?? PART_PALETTE[idx % PART_PALETTE.length],
      textureDataUrl: companionTexture?.dataUrl,
      visible: true,
      assignedBoneId: null,
      sourceNodeName: b.name,
      transform: defaultPartTransform(),
      bounds: computeBoundsFromPositions(b.positions),
    });
    idx++;
  }

  if (rawParts.length === 0) {
    throw new Error(`No mesh triangles found in OBJ file '${fileName}'.`);
  }

  const normalized = normalizePartsToHumanoidScale(rawParts);
  const { parts, bones } = buildTagRig(normalized, 'independent', false);
  return {
    id: `model_${Date.now()}`,
    name: fileName.replace(/\.[^.]+$/, ''),
    sourceFormat: 'OBJ',
    parts,
    bones,
    rigMode: 'independent',
    textureWidth: companionTexture?.width ?? 64,
    textureHeight: companionTexture?.height ?? 64,
    primaryTexture: companionTexture ?? null,
  };
}

function parseObjIndex(raw: string, length: number): number {
  const n = parseInt(raw, 10);
  if (Number.isNaN(n)) return 0;
  return n < 0 ? length + n : n - 1;
}

/**
 * Parses a Minecraft Bedrock `.geo.json` (1.8.0–1.26.40) into textured 3D MeshParts
 * with authentic box-UV and per-face UV coordinates.
 */
export function parseLenientJson(rawText: string): Record<string, unknown> {
  const cleaned = rawText.replace(/^\uFEFF/, '').trim();
  try {
    return JSON.parse(cleaned) as Record<string, unknown>;
  } catch {
    // Strip trailing commas (common in MCPE geometry.json / skins.json like `"geometry.null":{},}`)
    const noTrailing = cleaned.replace(/,\s*([}\]])/g, '$1');
    try {
      return JSON.parse(noTrailing) as Record<string, unknown>;
    } catch {
      const noComments = noTrailing
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/^\s*\/\/.*$/gm, '');
      return JSON.parse(noComments) as Record<string, unknown>;
    }
  }
}

export function parseBedrockGeoJson(
  fileName: string,
  jsonText: string,
  targetIdentifier?: string,
  companionTexture?: TextureAsset | null,
): ModelAsset {
  const root = parseLenientJson(jsonText);
  const geoList = root['minecraft:geometry'] as Array<Record<string, unknown>> | undefined;
  let geo: Record<string, unknown> | undefined;
  let texWidth = companionTexture?.width ?? 64;
  let texHeight = companionTexture?.height ?? 64;

  if (Array.isArray(geoList) && geoList.length > 0) {
    if (targetIdentifier) {
      geo = geoList.find((g) => {
        const d = g.description as Record<string, unknown> | undefined;
        return d?.identifier === targetIdentifier;
      });
    }
    if (!geo) geo = geoList[0];
    const desc = geo.description as Record<string, unknown> | undefined;
    if (typeof desc?.texture_width === 'number') texWidth = desc.texture_width;
    if (typeof desc?.texture_height === 'number') texHeight = desc.texture_height;
  } else {
    const legacyEntry = targetIdentifier && typeof root[targetIdentifier] === 'object'
      ? (root[targetIdentifier] as Record<string, unknown>)
      : (Object.entries(root).find(([k, v]) => k !== 'format_version' && typeof v === 'object' && v && 'bones' in v)?.[1] as Record<string, unknown> | undefined);
    geo = legacyEntry;
    if (typeof geo?.texturewidth === 'number') texWidth = geo.texturewidth;
    if (typeof geo?.textureheight === 'number') texHeight = geo.textureheight;
  }

  if (!geo || !Array.isArray(geo.bones)) {
    throw new Error(`Invalid Bedrock geometry JSON in '${fileName}'.`);
  }

  const scale = 1 / 16;
  const rawParts: MeshPart[] = [];
  let idx = 0;

  for (const bone of geo.bones as Array<Record<string, unknown>>) {
    const boneName = String(bone.name ?? `bone_${idx}`);
    const cubes = Array.isArray(bone.cubes) ? (bone.cubes as Array<Record<string, unknown>>) : [];
    if (cubes.length === 0) continue;

    const positions: number[] = [];
    const normals: number[] = [];
    const uvs: number[] = [];
    const indices: number[] = [];

    const bonePivotArr = Array.isArray(bone.pivot) ? (bone.pivot as number[]) : null;
    const boneRotArr = Array.isArray(bone.rotation) ? (bone.rotation as number[]) : null;

    const boneMat = new THREE.Matrix4();
    if (bonePivotArr && boneRotArr && boneRotArr.some((v) => Math.abs(v) > 0.001)) {
      const p = new THREE.Vector3(
        (bonePivotArr[0] ?? 0) * scale,
        (bonePivotArr[1] ?? 0) * scale,
        -(bonePivotArr[2] ?? 0) * scale,
      );
      const r = new THREE.Euler(
        THREE.MathUtils.degToRad(-(boneRotArr[0] ?? 0)),
        THREE.MathUtils.degToRad(-(boneRotArr[1] ?? 0)),
        THREE.MathUtils.degToRad(boneRotArr[2] ?? 0),
        'ZYX',
      );
      boneMat
        .makeTranslation(p.x, p.y, p.z)
        .multiply(new THREE.Matrix4().makeRotationFromEuler(r))
        .multiply(new THREE.Matrix4().makeTranslation(-p.x, -p.y, -p.z));
    }

    for (const c of cubes) {
      const origin = (c.origin as number[]) ?? [0, 0, 0];
      const size = (c.size as number[]) ?? [4, 4, 4];
      const inflate = typeof c.inflate === 'number' ? c.inflate : 0;
      const mirror = Boolean(c.mirror);

      const sx = Math.max(0.1, (size[0] ?? 4) + inflate * 2);
      const sy = Math.max(0.1, (size[1] ?? 4) + inflate * 2);
      const sz = Math.max(0.1, (size[2] ?? 4) + inflate * 2);

      // Convert Bedrock (-Z front, +X player-left) into studio Three (+Z front, +X player-left)
      const ox = (origin[0] ?? 0) - inflate;
      const oy = (origin[1] ?? 0) - inflate;
      const oz = -((origin[2] ?? 0) + (size[2] ?? 0) + inflate);

      let rects = boxUvFaceRects(0, 0, Math.round(size[0] ?? 4), Math.round(size[1] ?? 4), Math.round(size[2] ?? 4), mirror);
      if (Array.isArray(c.uv)) {
        rects = boxUvFaceRects(
          Number(c.uv[0] ?? 0),
          Number(c.uv[1] ?? 0),
          Math.max(1, size[0] ?? 4),
          Math.max(1, size[1] ?? 4),
          Math.max(1, size[2] ?? 4),
          mirror,
        );
      } else if (c.uv && typeof c.uv === 'object') {
        const uvObj = c.uv as Record<string, { uv?: number[]; uv_size?: number[] }>;
        const readFace = (key: string, fb: { u: number; v: number; w: number; h: number }) => {
          const f = uvObj[key];
          if (!f?.uv) return fb;
          return {
            u: Number(f.uv[0] ?? fb.u),
            v: Number(f.uv[1] ?? fb.v),
            w: Number(f.uv_size?.[0] ?? fb.w),
            h: Number(f.uv_size?.[1] ?? fb.h),
          };
        };
        rects = {
          front: readFace('north', rects.front),
          back: readFace('south', rects.back),
          right: readFace('west', rects.right),
          left: readFace('east', rects.left),
          top: readFace('up', rects.top),
          bottom: readFace('down', rects.bottom),
        };
      }

      const box = buildTexturedBoxGeometry(
        ox * scale,
        oy * scale,
        oz * scale,
        sx * scale,
        sy * scale,
        sz * scale,
        texWidth,
        texHeight,
        rects,
      );

      let cubeMat = boneMat.clone();
      const cPivot = Array.isArray(c.pivot) ? (c.pivot as number[]) : null;
      const cRot = Array.isArray(c.rotation) ? (c.rotation as number[]) : null;
      if (cPivot && cRot && cRot.some((v) => Math.abs(v) > 0.001)) {
        const cp = new THREE.Vector3((cPivot[0] ?? 0) * scale, (cPivot[1] ?? 0) * scale, -(cPivot[2] ?? 0) * scale);
        const cr = new THREE.Euler(
          THREE.MathUtils.degToRad(-(cRot[0] ?? 0)),
          THREE.MathUtils.degToRad(-(cRot[1] ?? 0)),
          THREE.MathUtils.degToRad(cRot[2] ?? 0),
          'ZYX',
        );
        const localM = new THREE.Matrix4()
          .makeTranslation(cp.x, cp.y, cp.z)
          .multiply(new THREE.Matrix4().makeRotationFromEuler(cr))
          .multiply(new THREE.Matrix4().makeTranslation(-cp.x, -cp.y, -cp.z));
        cubeMat = cubeMat.multiply(localM);
      }

      const base = positions.length / 3;
      const tmp = new THREE.Vector3();
      const nTmp = new THREE.Vector3();
      const normalMat = new THREE.Matrix3().getNormalMatrix(cubeMat);
      for (let i = 0; i < box.positions.length; i += 3) {
        tmp.set(box.positions[i], box.positions[i + 1], box.positions[i + 2]).applyMatrix4(cubeMat);
        positions.push(tmp.x, tmp.y, tmp.z);
        nTmp
          .set(box.normals[i], box.normals[i + 1], box.normals[i + 2])
          .applyMatrix3(normalMat)
          .normalize();
        normals.push(nTmp.x, nTmp.y, nTmp.z);
      }
      for (let i = 0; i < box.uvs.length; i++) uvs.push(box.uvs[i]);
      for (let i = 0; i < box.indices.length; i++) indices.push(box.indices[i] + base);
    }

    const tag = parsePartTagFromName(boneName) ?? inferTagFromBedrockBoneName(boneName);
    rawParts.push({
      id: `geo_${idx}_${Math.random().toString(36).slice(2, 6)}`,
      name: boneName,
      tag,
      positions,
      normals,
      uvs,
      indices,
      colorHex: PART_PALETTE[idx % PART_PALETTE.length],
      textureDataUrl: companionTexture?.dataUrl,
      visible: true,
      assignedBoneId: null,
      sourceNodeName: boneName,
      transform: defaultPartTransform(),
      bounds: computeBoundsFromPositions(positions),
    });
    idx++;
  }

  if (rawParts.length === 0) {
    throw new Error(`No cubes found inside Bedrock geometry '${fileName}'.`);
  }

  const normalized = normalizePartsToHumanoidScale(rawParts);
  const { parts, bones } = buildTagRig(normalized, 'independent', false);
  return {
    id: `model_${Date.now()}`,
    name: fileName.replace(/\.(geo\.)?json$/i, ''),
    sourceFormat: 'BEDROCK_GEO',
    parts,
    bones,
    rigMode: 'independent',
    textureWidth: texWidth,
    textureHeight: texHeight,
    primaryTexture: companionTexture ?? null,
  };
}

function inferTagFromBedrockBoneName(name: string): PartTag | null {
  const lower = name.toLowerCase();
  if (/head|hat|hair|helmet|face/.test(lower)) return 'H';
  if (/body|torso|waist|chest|jacket|cape/.test(lower)) return 'T';
  if (/leftarm|left_arm|l_arm|arm_l/.test(lower)) return 'A1';
  if (/rightarm|right_arm|r_arm|arm_r/.test(lower)) return 'A2';
  if (/leftleg|left_leg|l_leg|leg_l/.test(lower)) return 'L1';
  if (/rightleg|right_leg|r_leg|leg_r/.test(lower)) return 'L2';
  return null;
}

/**
 * Parses a Blockbench `.bbmodel` JSON including embedded textures & per-face UVs.
 */
export async function parseBlockbenchModel(
  fileName: string,
  jsonText: string,
): Promise<ModelAsset> {
  const root = JSON.parse(jsonText) as Record<string, unknown>;
  const elements = Array.isArray(root.elements) ? (root.elements as Array<Record<string, unknown>>) : [];
  if (elements.length === 0) {
    throw new Error(`No elements found in Blockbench file '${fileName}'.`);
  }

  let primaryTex: TextureAsset | null = null;
  const texturesArr = Array.isArray(root.textures)
    ? (root.textures as Array<Record<string, unknown>>)
    : [];
  const firstTexSource = typeof texturesArr[0]?.source === 'string' ? texturesArr[0].source : null;
  if (firstTexSource?.startsWith('data:image/')) {
    const rawBytes = base64ToUint8(firstTexSource);
    const decoded = await decodeImageBytesToRgba(rawBytes, 'image/png');
    if (decoded) {
      primaryTex = {
        id: 'bb_tex_0',
        name: String(texturesArr[0]?.name ?? 'blockbench_skin.png'),
        width: decoded.width,
        height: decoded.height,
        rgba: decoded.rgba,
        dataUrl: firstTexSource,
        hasTransparency: decoded.hasTransparency,
      };
    }
  }

  const res = (root.resolution as { width?: number; height?: number } | undefined) ?? {};
  const texW = Number(res.width ?? primaryTex?.width ?? 64);
  const texH = Number(res.height ?? primaryTex?.height ?? 64);
  const scale = 1 / 16;
  const rawParts: MeshPart[] = [];

  elements.forEach((el, idx) => {
    const from = (el.from as number[]) ?? [0, 0, 0];
    const to = (el.to as number[]) ?? [4, 4, 4];
    const minX = Math.min(from[0], to[0]) * scale;
    const minY = Math.min(from[1], to[1]) * scale;
    const minZ = Math.min(from[2], to[2]) * scale;
    const sx = Math.max(0.01, Math.abs(to[0] - from[0]) * scale);
    const sy = Math.max(0.01, Math.abs(to[1] - from[1]) * scale);
    const sz = Math.max(0.01, Math.abs(to[2] - from[2]) * scale);

    const facesObj = (el.faces as Record<string, { uv?: number[] }>) ?? {};
    const uvRect = (key: string) => {
      const arr = facesObj[key]?.uv;
      if (Array.isArray(arr) && arr.length >= 4) {
        return {
          u: arr[0],
          v: arr[1],
          w: arr[2] - arr[0],
          h: arr[3] - arr[1],
        };
      }
      return { u: 0, v: 0, w: texW, h: texH };
    };

    const box = buildTexturedBoxGeometry(minX, minY, minZ, sx, sy, sz, texW, texH, {
      front: uvRect('south'),
      back: uvRect('north'),
      left: uvRect('east'),
      right: uvRect('west'),
      top: uvRect('up'),
      bottom: uvRect('down'),
    });

    const elName = String(el.name ?? `cube_${idx}`);
    rawParts.push({
      id: `bb_${idx}_${Math.random().toString(36).slice(2, 6)}`,
      name: elName,
      tag: parsePartTagFromName(elName) ?? inferTagFromBedrockBoneName(elName),
      ...box,
      colorHex: PART_PALETTE[idx % PART_PALETTE.length],
      textureDataUrl: primaryTex?.dataUrl,
      visible: true,
      assignedBoneId: null,
      sourceNodeName: elName,
      transform: defaultPartTransform(),
      bounds: computeBoundsFromPositions(box.positions),
    });
  });

  const normalized = normalizePartsToHumanoidScale(rawParts);
  const { parts, bones } = buildTagRig(normalized, 'independent', false);
  return {
    id: `model_${Date.now()}`,
    name: String(root.name || fileName.replace(/\.[^.]+$/, '')),
    sourceFormat: 'BLOCKBENCH',
    parts,
    bones,
    rigMode: 'independent',
    textureWidth: texW,
    textureHeight: texH,
    primaryTexture: primaryTex,
  };
}

function extractThreeTextureToAsset(tex: THREE.Texture | null | undefined, name: string): TextureAsset | null {
  if (!tex || !tex.image) return null;
  const img = tex.image as { width?: number; height?: number } & CanvasImageSource;
  const w = img.width || 64;
  const h = img.height || 64;
  if (typeof document === 'undefined') return null;
  try {
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.drawImage(img, 0, 0, w, h);
    const data = ctx.getImageData(0, 0, w, h).data;
    const rgba = new Uint8Array(data);
    let hasAlpha = false;
    for (let i = 3; i < rgba.length; i += 4) {
      if (rgba[i] < 255) {
        hasAlpha = true;
        break;
      }
    }
    const pngBytes = encodePngRgba(w, h, rgba);
    return {
      id: `gltf_tex_${Math.random().toString(36).slice(2, 6)}`,
      name,
      width: w,
      height: h,
      rgba,
      dataUrl: pngBytesToDataUrl(pngBytes),
      hasTransparency: hasAlpha,
    };
  } catch {
    return null;
  }
}

/**
 * Parses a binary `.glb` or `.gltf` ArrayBuffer using Three.js GLTFLoader,
 * preserving embedded baseColor textures and part names.
 */
export async function parseGltfBuffer(fileName: string, buffer: ArrayBuffer): Promise<ModelAsset> {
  const loader = new GLTFLoader();
  const gltf = await new Promise<{ scene: THREE.Group }>((resolve, reject) => {
    loader.parse(buffer, '', (res) => resolve(res as { scene: THREE.Group }), reject);
  });

  gltf.scene.updateMatrixWorld(true);
  const rawParts: MeshPart[] = [];
  let idx = 0;
  const texHolder: { asset: TextureAsset | null } = { asset: null };

  gltf.scene.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    const geom = obj.geometry;
    if (!geom) return;
    const posAttr = geom.getAttribute('position');
    if (!posAttr) return;

    const cloned = geom.clone();
    cloned.applyMatrix4(obj.matrixWorld);
    if (!cloned.getAttribute('normal')) cloned.computeVertexNormals();

    const pAttr = cloned.getAttribute('position');
    const nAttr = cloned.getAttribute('normal');
    const uvAttr = cloned.getAttribute('uv');
    const idxAttr = cloned.getIndex();

    const positions: number[] = [];
    const normals: number[] = [];
    const uvs: number[] = [];
    const indices: number[] = [];

    for (let i = 0; i < pAttr.count; i++) {
      positions.push(pAttr.getX(i), pAttr.getY(i), pAttr.getZ(i));
      normals.push(nAttr ? nAttr.getX(i) : 0, nAttr ? nAttr.getY(i) : 1, nAttr ? nAttr.getZ(i) : 0);
      uvs.push(uvAttr ? uvAttr.getX(i) : 0, uvAttr ? uvAttr.getY(i) : 0);
    }
    if (idxAttr) {
      for (let i = 0; i < idxAttr.count; i++) indices.push(idxAttr.getX(i));
    } else {
      for (let i = 0; i < pAttr.count; i++) indices.push(i);
    }
    cloned.dispose();

    const mat = Array.isArray(obj.material) ? obj.material[0] : obj.material;
    const stdMat = mat as THREE.MeshStandardMaterial | undefined;
    const partTex = extractThreeTextureToAsset(stdMat?.map, `${obj.name || 'part'}_tex.png`);
    if (partTex && !texHolder.asset) texHolder.asset = partTex;

    const matHex = stdMat?.color ? `#${stdMat.color.getHexString()}` : PART_PALETTE[idx % PART_PALETTE.length];
    const name = obj.name || `gltf_part_${idx + 1}`;
    rawParts.push({
      id: `glb_${idx}_${Math.random().toString(36).slice(2, 6)}`,
      name,
      tag: parsePartTagFromName(name) ?? inferTagFromBedrockBoneName(name),
      positions,
      normals,
      uvs,
      indices,
      colorHex: matHex,
      textureDataUrl: partTex?.dataUrl ?? texHolder.asset?.dataUrl,
      visible: true,
      assignedBoneId: null,
      sourceNodeName: name,
      transform: defaultPartTransform(),
      bounds: computeBoundsFromPositions(positions),
    });
    idx++;
  });

  if (rawParts.length === 0) {
    throw new Error(`No meshes found in '${fileName}'.`);
  }

  const normalized = normalizePartsToHumanoidScale(rawParts);
  const { parts, bones } = buildTagRig(normalized, 'independent', false);
  return {
    id: `model_${Date.now()}`,
    name: fileName.replace(/\.[^.]+$/, ''),
    sourceFormat: 'GLB',
    parts,
    bones,
    rigMode: 'independent',
    textureWidth: texHolder.asset?.width ?? 64,
    textureHeight: texHolder.asset?.height ?? 64,
    primaryTexture: texHolder.asset,
  };
}

/**
 * Ported from MineSkin-4d ZipArchiveImporter.kt:
 * Imports `.zip`, `.mcpack`, `.mcaddon` (including Skins4D 4D packs, YOUNG_GRU-style packs,
 * Bedrock entity packs, or zipped OBJ/GLB/Blockbench + PNG texture bundles).
 */
export async function parseZipOrMcpack(
  fileName: string,
  buffer: ArrayBuffer,
): Promise<ModelAsset> {
  const outerZip = await JSZip.loadAsync(buffer);
  const entries = new Map<string, JSZip.JSZipObject>();

  const collectEntries = async (z: JSZip, prefix = '') => {
    for (const [relPath, obj] of Object.entries(z.files)) {
      if (obj.dir || relPath.includes('..')) continue;
      const full = prefix ? `${prefix}/${relPath}` : relPath;
      if (relPath.toLowerCase().endsWith('.mcpack')) {
        const innerBuf = await obj.async('arraybuffer');
        const innerZip = await JSZip.loadAsync(innerBuf);
        await collectEntries(innerZip, full.replace(/\.mcpack$/i, ''));
      } else {
        entries.set(full.replace(/\\/g, '/'), obj);
      }
    }
  };
  await collectEntries(outerZip);

  // 1. Index image entries lazily so huge multi-skin packs (e.g. 1000+ skins) decode only the selected skin PNG
  const imageEntries = new Map<string, { path: string; obj: JSZip.JSZipObject }>();
  let firstImgEntry: { path: string; obj: JSZip.JSZipObject } | null = null;
  for (const [path, obj] of entries.entries()) {
    if (!/\.(png|jpg|jpeg|webp)$/i.test(path) || /pack_icon\.png$/i.test(path)) continue;
    const rec = { path, obj };
    imageEntries.set(path.toLowerCase(), rec);
    imageEntries.set((path.split('/').pop() || '').toLowerCase(), rec);
    if (!firstImgEntry) firstImgEntry = rec;
  }

  const decodeEntryAsTexture = async (
    rec: { path: string; obj: JSZip.JSZipObject } | null | undefined,
  ): Promise<TextureAsset | null> => {
    if (!rec) return null;
    const raw = await rec.obj.async('uint8array');
    const lowerPath = rec.path.toLowerCase();
    const mime =
      lowerPath.endsWith('.jpg') || lowerPath.endsWith('.jpeg')
        ? 'image/jpeg'
        : lowerPath.endsWith('.webp')
        ? 'image/webp'
        : 'image/png';
    const decoded = await decodeImageBytesToRgba(raw, mime);
    if (!decoded) return null;
    return {
      id: `zip_tex_${Math.random().toString(36).slice(2, 7)}`,
      name: rec.path.split('/').pop() || 'skin.png',
      width: decoded.width,
      height: decoded.height,
      rgba: decoded.rgba,
      dataUrl: pngBytesToDataUrl(encodePngRgba(decoded.width, decoded.height, decoded.rgba)),
      hasTransparency: decoded.hasTransparency,
    };
  };

  // 2. Check skins.json (4D Skin Pack / Skins4D / Samples pack mapping!)
  let targetGeoId: string | undefined;
  let targetImgRec: { path: string; obj: JSZip.JSZipObject } | null = firstImgEntry;
  const skinsEntry = Array.from(entries.entries()).find(([p]) =>
    p.toLowerCase().endsWith('skins.json'),
  )?.[1];
  if (skinsEntry) {
    try {
      const skinsData = parseLenientJson(await skinsEntry.async('string')) as {
        skins?: Array<{ geometry?: string; texture?: string }>;
      };
      const candidates = skinsData.skins ?? [];
      const matched =
        candidates.find((s) => {
          const k = s.texture?.toLowerCase();
          return k && (imageEntries.has(k) || imageEntries.has(k.split('/').pop() || ''));
        }) ?? candidates[0];
      if (matched?.geometry) targetGeoId = matched.geometry;
      if (matched?.texture) {
        const key = matched.texture.toLowerCase();
        const found = imageEntries.get(key) ?? imageEntries.get(key.split('/').pop() || '');
        if (found) targetImgRec = found;
      }
    } catch {
      // Ignore malformed skins.json
    }
  }
  const linkedTex = await decodeEntryAsTexture(targetImgRec);

  // 3. Look for GLB / glTF
  const glbEntry = Array.from(entries.entries()).find(([p]) => /\.(glb|gltf)$/i.test(p));
  if (glbEntry) {
    return parseGltfBuffer(glbEntry[0].split('/').pop() || fileName, await glbEntry[1].async('arraybuffer'));
  }

  // 4. Look for OBJ (+ MTL + companion texture)
  const objEntry = Array.from(entries.entries()).find(([p]) => /\.obj$/i.test(p));
  if (objEntry) {
    const mtlEntry = Array.from(entries.entries()).find(([p]) => /\.mtl$/i.test(p));
    const mtlText = mtlEntry ? await mtlEntry[1].async('string') : undefined;
    return parseObjText(
      objEntry[0].split('/').pop() || fileName,
      await objEntry[1].async('string'),
      mtlText,
      linkedTex,
    );
  }

  // 5. Look for Blockbench .bbmodel
  const bbEntry = Array.from(entries.entries()).find(([p]) => /\.bbmodel$/i.test(p));
  if (bbEntry) {
    return parseBlockbenchModel(bbEntry[0].split('/').pop() || fileName, await bbEntry[1].async('string'));
  }

  // 6. Look for Bedrock geometry.json or *.geo.json
  const geoEntry =
    Array.from(entries.entries()).find(([p]) => /\.geo\.json$/i.test(p)) ??
    Array.from(entries.entries()).find(([p]) => /(^|\/)geometry\.json$/i.test(p));
  if (geoEntry) {
    const model = parseBedrockGeoJson(
      geoEntry[0].split('/').pop() || fileName,
      await geoEntry[1].async('string'),
      targetGeoId,
      linkedTex,
    );
    const cleanName =
      targetGeoId?.replace(/^geometry\./i, '') ||
      fileName.replace(/\.(zip|mcpack|mcaddon)$/i, '');
    return { ...model, name: cleanName, sourceFormat: 'ARCHIVE' };
  }

  // 7. Standard skin pack with skins.json + skin PNG (build rigged 3D/4D layered humanoid!)
  if (linkedTex) {
    const m = buildModelFromSkinTexture(linkedTex.name, linkedTex);
    return { ...m, name: fileName.replace(/\.(zip|mcpack|mcaddon)$/i, ''), sourceFormat: 'ARCHIVE' };
  }

  throw new Error(`No supported 3D geometry, model, or skin PNG found inside '${fileName}'.`);
}
