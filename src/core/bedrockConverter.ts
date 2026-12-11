import { computeBoundsFromPositions, computeModelBounds } from './partTags';
import {
  encodePngRgba,
  hexToRgba,
  pngBytesToDataUrl,
  sampleRgbaNearest,
} from './pngCodec';
import type { Bone, ConversionProfile, MeshPart, ModelAsset, TextureAsset } from './types';

export interface BedrockFaceUv {
  uv: [number, number];
  uv_size: [number, number];
}

export interface BedrockCubeSpec {
  origin: [number, number, number];
  size: [number, number, number];
  pivot?: [number, number, number];
  rotation?: [number, number, number];
  uv:
    | [number, number]
    | {
        north: BedrockFaceUv;
        south: BedrockFaceUv;
        east: BedrockFaceUv;
        west: BedrockFaceUv;
        up: BedrockFaceUv;
        down: BedrockFaceUv;
      };
}

export interface BedrockBoneSpec {
  name: string;
  parent?: string;
  pivot: [number, number, number];
  rotation?: [number, number, number];
  cubes: BedrockCubeSpec[];
}

export interface BedrockConversionResult {
  bones: BedrockBoneSpec[];
  textureWidth: number;
  textureHeight: number;
  atlasPng: Uint8Array;
  atlasDataUrl: string;
  totalCubes: number;
  boundsWidth: number;
  boundsHeight: number;
}

export function createConversionProfile(
  preset: ConversionProfile['preset'] = 'ENHANCED_4D',
): ConversionProfile {
  if (preset === 'STANDARD_3D') {
    return {
      preset,
      voxelResolutionPerUnit: 8,
      textureResolution: 128,
      colorQuantizeStep: 20,
      greedyCubeMerge: true,
      preserveSourceCuboids: true,
    };
  }
  if (preset === 'ADVANCED_8D') {
    return {
      preset,
      voxelResolutionPerUnit: 16,
      textureResolution: 256,
      colorQuantizeStep: 12,
      greedyCubeMerge: true,
      preserveSourceCuboids: false,
    };
  }
  return {
    preset: preset === 'CUSTOM' ? 'CUSTOM' : 'ENHANCED_4D',
    voxelResolutionPerUnit: 12,
    textureResolution: 128,
    colorQuantizeStep: 16,
    greedyCubeMerge: true,
    preserveSourceCuboids: true,
  };
}

interface VoxelMergedCuboid {
  minX: number;
  minY: number;
  minZ: number;
  sizeX: number;
  sizeY: number;
  sizeZ: number;
  rgba: [number, number, number, number];
}

function pointNearTriangleSq(
  px: number,
  py: number,
  pz: number,
  ax: number,
  ay: number,
  az: number,
  bx: number,
  by: number,
  bz: number,
  cx: number,
  cy: number,
  cz: number,
): number {
  const abx = bx - ax, aby = by - ay, abz = bz - az;
  const acx = cx - ax, acy = cy - ay, acz = cz - az;
  const apx = px - ax, apy = py - ay, apz = pz - az;

  const d1 = abx * apx + aby * apy + abz * apz;
  const d2 = acx * apx + acy * apy + acz * apz;
  if (d1 <= 0 && d2 <= 0) return apx * apx + apy * apy + apz * apz;

  const bpx = px - bx, bpy = py - by, bpz = pz - bz;
  const d3 = abx * bpx + aby * bpy + abz * bpz;
  const d4 = acx * bpx + acy * bpy + acz * bpz;
  if (d3 >= 0 && d4 <= d3) return bpx * bpx + bpy * bpy + bpz * bpz;

  const vc = d1 * d4 - d3 * d2;
  if (vc <= 0 && d1 >= 0 && d3 <= 0) {
    const v = d1 / (d1 - d3);
    const dx = apx - abx * v, dy = apy - aby * v, dz = apz - abz * v;
    return dx * dx + dy * dy + dz * dz;
  }

  const cpx = px - cx, cpy = py - cy, cpz = pz - cz;
  const d5 = abx * cpx + aby * cpy + abz * cpz;
  const d6 = acx * cpx + acy * cpy + acz * cpz;
  if (d6 >= 0 && d5 <= d6) return cpx * cpx + cpy * cpy + cpz * cpz;

  const vb = d5 * d2 - d1 * d6;
  if (vb <= 0 && d2 >= 0 && d6 <= 0) {
    const w = d2 / (d2 - d6);
    const dx = apx - acx * w, dy = apy - acy * w, dz = apz - acz * w;
    return dx * dx + dy * dy + dz * dz;
  }

  const va = d3 * d6 - d5 * d4;
  if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) {
    const w = (d4 - d3) / (d4 - d3 + (d5 - d6));
    const dx = bpx - (cx - bx) * w, dy = bpy - (cy - by) * w, dz = bpz - (cz - bz) * w;
    return dx * dx + dy * dy + dz * dz;
  }

  const denom = 1 / Math.max(va + vb + vc, 1e-6);
  const v = vb * denom;
  const w = vc * denom;
  const qx = ax + abx * v + acx * w;
  const qy = ay + aby * v + acy * w;
  const qz = az + abz * v + acz * w;
  const dx = px - qx, dy = py - qy, dz = pz - qz;
  return dx * dx + dy * dy + dz * dz;
}

/**
 * Ported from MineSkin-4d BedrockConverter.kt:
 * Converts high-poly / non-cuboid meshes into true multi-cuboid 3D Bedrock cubes via
 * 3D voxelization + 3D greedy cuboid merging, while preserving texture detail!
 */
function voxelizeAndMergeParts(
  parts: MeshPart[],
  profile: ConversionProfile,
  sourceTex: TextureAsset | null,
): VoxelMergedCuboid[] {
  const allPos: number[] = [];
  for (const p of parts) {
    for (let i = 0; i < p.positions.length; i++) allPos.push(p.positions[i]);
  }
  const b = computeBoundsFromPositions(allPos);
  const pxScale = 16;
  const res = Math.max(4, Math.min(20, profile.voxelResolutionPerUnit));
  const stepM = 1 / res;
  const voxelPx = stepM * pxScale;
  const qStep = Math.max(4, Math.min(64, profile.colorQuantizeStep));
  const qHalf = Math.floor(qStep / 2);

  const nx = Math.max(1, Math.min(28, Math.ceil(b.size.x / stepM)));
  const ny = Math.max(1, Math.min(36, Math.ceil(b.size.y / stepM)));
  const nz = Math.max(1, Math.min(28, Math.ceil(b.size.z / stepM)));

  const grid = new Int32Array(nx * ny * nz);
  const palette: Array<[number, number, number, number]> = [];
  const paletteIndexMap = new Map<string, number>();

  const registerRgba = (r: number, g: number, bl: number, a: number): number => {
    const qr = Math.min(255, Math.floor(r / qStep) * qStep + qHalf);
    const qg = Math.min(255, Math.floor(g / qStep) * qStep + qHalf);
    const qb = Math.min(255, Math.floor(bl / qStep) * qStep + qHalf);
    const key = `${qr},${qg},${qb}`;
    let slot = paletteIndexMap.get(key);
    if (slot === undefined) {
      slot = palette.length + 1;
      palette.push([qr, qg, qb, a]);
      paletteIndexMap.set(key, slot);
    }
    return slot;
  };

  const threshSq = stepM * 0.85 * (stepM * 0.85);
  const idxAt = (x: number, y: number, z: number) => (y * nz + z) * nx + x;

  for (const part of parts) {
    const fallback = hexToRgba(part.colorHex);
    const triCount = Math.floor(part.indices.length / 3);
    for (let t = 0; t < triCount; t++) {
      const i0 = part.indices[t * 3];
      const i1 = part.indices[t * 3 + 1];
      const i2 = part.indices[t * 3 + 2];

      const ax = part.positions[i0 * 3] + part.transform.position.x;
      const ay = part.positions[i0 * 3 + 1] + part.transform.position.y;
      const az = part.positions[i0 * 3 + 2] + part.transform.position.z;
      const bx = part.positions[i1 * 3] + part.transform.position.x;
      const by = part.positions[i1 * 3 + 1] + part.transform.position.y;
      const bz = part.positions[i1 * 3 + 2] + part.transform.position.z;
      const cx = part.positions[i2 * 3] + part.transform.position.x;
      const cy = part.positions[i2 * 3 + 1] + part.transform.position.y;
      const cz = part.positions[i2 * 3 + 2] + part.transform.position.z;

      let rgba = fallback;
      if (sourceTex) {
        const u = ((part.uvs[i0 * 2] ?? 0) + (part.uvs[i1 * 2] ?? 0) + (part.uvs[i2 * 2] ?? 0)) / 3;
        const v = ((part.uvs[i0 * 2 + 1] ?? 0) + (part.uvs[i1 * 2 + 1] ?? 0) + (part.uvs[i2 * 2 + 1] ?? 0)) / 3;
        const sampled = sampleRgbaNearest(sourceTex.rgba, sourceTex.width, sourceTex.height, u, v);
        if (sampled[3] > 20) rgba = sampled;
      }
      const slot = registerRgba(rgba[0], rgba[1], rgba[2], rgba[3]);

      const xMin = Math.max(0, Math.min(nx - 1, Math.floor((Math.min(ax, bx, cx) - b.min.x) / stepM)));
      const xMax = Math.max(0, Math.min(nx - 1, Math.floor((Math.max(ax, bx, cx) - b.min.x) / stepM)));
      const yMin = Math.max(0, Math.min(ny - 1, Math.floor((Math.min(ay, by, cy) - b.min.y) / stepM)));
      const yMax = Math.max(0, Math.min(ny - 1, Math.floor((Math.max(ay, by, cy) - b.min.y) / stepM)));
      const zMin = Math.max(0, Math.min(nz - 1, Math.floor((Math.min(az, bz, cz) - b.min.z) / stepM)));
      const zMax = Math.max(0, Math.min(nz - 1, Math.floor((Math.max(az, bz, cz) - b.min.z) / stepM)));

      for (let vy = yMin; vy <= yMax; vy++) {
        const py = b.min.y + (vy + 0.5) * stepM;
        for (let vz = zMin; vz <= zMax; vz++) {
          const pz = b.min.z + (vz + 0.5) * stepM;
          for (let vx = xMin; vx <= xMax; vx++) {
            const px = b.min.x + (vx + 0.5) * stepM;
            if (pointNearTriangleSq(px, py, pz, ax, ay, az, bx, by, bz, cx, cy, cz) <= threshSq) {
              grid[idxAt(vx, vy, vz)] = slot;
            }
          }
        }
      }
    }
  }

  // Greedy 3D cuboid merge along X -> Z -> Y
  const visited = new Uint8Array(grid.length);
  const cuboids: VoxelMergedCuboid[] = [];
  for (let y = 0; y < ny; y++) {
    for (let z = 0; z < nz; z++) {
      for (let x = 0; x < nx; x++) {
        const i = idxAt(x, y, z);
        const col = grid[i];
        if (col === 0 || visited[i]) continue;

        let wx = 1;
        if (profile.greedyCubeMerge) {
          while (x + wx < nx && !visited[idxAt(x + wx, y, z)] && grid[idxAt(x + wx, y, z)] === col) {
            wx++;
          }
        }

        let wz = 1;
        if (profile.greedyCubeMerge) {
          zLoop: while (z + wz < nz) {
            for (let dx = 0; dx < wx; dx++) {
              const ci = idxAt(x + dx, y, z + wz);
              if (visited[ci] || grid[ci] !== col) break zLoop;
            }
            wz++;
          }
        }

        let wy = 1;
        if (profile.greedyCubeMerge) {
          yLoop: while (y + wy < ny) {
            for (let dz = 0; dz < wz; dz++) {
              for (let dx = 0; dx < wx; dx++) {
                const ci = idxAt(x + dx, y + wy, z + dz);
                if (visited[ci] || grid[ci] !== col) break yLoop;
              }
            }
            wy++;
          }
        }

        for (let dy = 0; dy < wy; dy++) {
          for (let dz = 0; dz < wz; dz++) {
            for (let dx = 0; dx < wx; dx++) {
              visited[idxAt(x + dx, y + dy, z + dz)] = 1;
            }
          }
        }

        cuboids.push({
          minX: Number((b.min.x * pxScale + x * voxelPx).toFixed(3)),
          minY: Number((b.min.y * pxScale + y * voxelPx).toFixed(3)),
          minZ: Number((-(b.min.z * pxScale + (z + wz) * voxelPx)).toFixed(3)),
          sizeX: Number((wx * voxelPx).toFixed(3)),
          sizeY: Number((wy * voxelPx).toFixed(3)),
          sizeZ: Number((wz * voxelPx).toFixed(3)),
          rgba: palette[col - 1] ?? [157, 108, 255, 255],
        });
      }
    }
  }

  return cuboids;
}

function extractPerFaceUvFromPart(
  part: MeshPart,
  texW: number,
  texH: number,
): BedrockCubeSpec['uv'] | null {
  // buildTexturedBoxGeometry emits 6 faces * 4 vertices = 24 vertices (48 uv floats):
  // Face order: 0=front(+Z -> north), 1=back(-Z -> south), 2=right(-X -> west), 3=left(+X -> east), 4=top(+Y -> up), 5=bottom(-Y -> down)
  if (part.uvs.length < 48 || part.indices.length !== 36) return null;
  const readFace = (faceIdx: number): BedrockFaceUv => {
    const o = faceIdx * 8;
    const u0 = part.uvs[o] * texW;
    const v0 = part.uvs[o + 1] * texH;
    const u1 = part.uvs[o + 4] * texW;
    const v1 = part.uvs[o + 5] * texH;
    return {
      uv: [Number(Math.min(u0, u1).toFixed(2)), Number(Math.min(v0, v1).toFixed(2))],
      uv_size: [
        Number(Math.max(0.5, Math.abs(u1 - u0)).toFixed(2)),
        Number(Math.max(0.5, Math.abs(v1 - v0)).toFixed(2)),
      ],
    };
  };
  return {
    north: readFace(0),
    south: readFace(1),
    west: readFace(2),
    east: readFace(3),
    up: readFace(4),
    down: readFace(5),
  };
}

/**
 * Converts a rigged MineSkin 4D ModelAsset into complete Bedrock 3D/4D geometry + baked RGBA PNG texture.
 * - Preserves source skin texture if parts carry mapped box/face UVs,
 *   OR runs 3D voxelization + greedy cuboid merging + atlas baking for sculpted/GLB/OBJ 3D meshes!
 */
export function convertModelToBedrock(
  model: ModelAsset,
  profile: ConversionProfile,
): BedrockConversionResult {
  const pxScale = 16;
  const bounds = computeModelBounds(model.parts);
  const sourceTex = model.primaryTexture ?? null;

  const allBoxes = model.parts.every((p) => p.indices.length === 36);
  const hasMappedTexUvs = model.parts.some((p) => p.uvs.length >= 48 && p.uvs.some((v) => v > 0.01 && v < 0.99));
  const preserveSimpleBoxesWithTex =
    profile.preserveSourceCuboids &&
    allBoxes &&
    sourceTex !== null &&
    (model.sourceFormat === 'IMAGE' ||
      model.sourceFormat === 'TEMPLATE' ||
      model.sourceFormat === 'BEDROCK_GEO' ||
      model.sourceFormat === 'ARCHIVE' ||
      hasMappedTexUvs);

  const boneIdSet = new Set(model.bones.map((b) => b.id));
  const fallbackBoneId =
    model.bones.find((b) => b.id === 'bone_T' || b.bedrockType === 'body')?.id ??
    model.bones[0]?.id ??
    'bone_root';

  const getBoundParts = (boneId: string): MeshPart[] =>
    model.parts.filter((p) => {
      if (!p.visible) return false;
      const targetId =
        p.assignedBoneId && boneIdSet.has(p.assignedBoneId)
          ? p.assignedBoneId
          : fallbackBoneId;
      return targetId === boneId;
    });

  if (preserveSimpleBoxesWithTex && sourceTex) {
    const bonesOut: BedrockBoneSpec[] = model.bones.map((bone) => {
      const boundParts = getBoundParts(bone.id);
      const cubes: BedrockCubeSpec[] = boundParts.map((part) => {
        const b = part.bounds;
        const sx = Math.max(0.2, Number((b.size.x * part.transform.scale.x * pxScale).toFixed(2)));
        const sy = Math.max(0.2, Number((b.size.y * part.transform.scale.y * pxScale).toFixed(2)));
        const sz = Math.max(0.2, Number((b.size.z * part.transform.scale.z * pxScale).toFixed(2)));
        const ox = Number(((b.min.x + part.transform.position.x) * pxScale).toFixed(2));
        const oy = Number(((b.min.y + part.transform.position.y) * pxScale).toFixed(2));
        const oz = Number((-(b.max.z + part.transform.position.z) * pxScale).toFixed(2));

        const perFace = extractPerFaceUvFromPart(part, sourceTex.width, sourceTex.height);
        const hasRot =
          Math.abs(part.transform.rotationDeg.x) > 0.05 ||
          Math.abs(part.transform.rotationDeg.y) > 0.05 ||
          Math.abs(part.transform.rotationDeg.z) > 0.05;

        return {
          origin: [ox, oy, oz],
          size: [sx, sy, sz],
          ...(hasRot
            ? {
                pivot: [
                  Number(((b.center.x + part.transform.position.x) * pxScale).toFixed(2)),
                  Number(((b.center.y + part.transform.position.y) * pxScale).toFixed(2)),
                  Number((-(b.center.z + part.transform.position.z) * pxScale).toFixed(2)),
                ],
                rotation: [
                  Number((-part.transform.rotationDeg.x).toFixed(2)),
                  Number((-part.transform.rotationDeg.y).toFixed(2)),
                  Number(part.transform.rotationDeg.z.toFixed(2)),
                ],
              }
            : {}),
          uv: perFace ?? [0, 0],
        };
      });

      const parentBone = bone.parentId
        ? model.bones.find((b) => b.id === bone.parentId)?.name
        : undefined;

      return {
        name: bone.name,
        ...(parentBone ? { parent: parentBone } : {}),
        pivot: [
          Number((bone.pivot.x * pxScale).toFixed(2)),
          Number((bone.pivot.y * pxScale).toFixed(2)),
          Number((-bone.pivot.z * pxScale).toFixed(2)),
        ],
        cubes,
      };
    });

    const pngBytes = encodePngRgba(sourceTex.width, sourceTex.height, sourceTex.rgba);
    return {
      bones: bonesOut,
      textureWidth: sourceTex.width,
      textureHeight: sourceTex.height,
      atlasPng: pngBytes,
      atlasDataUrl: pngBytesToDataUrl(pngBytes),
      totalCubes: bonesOut.reduce((s, b) => s + b.cubes.length, 0),
      boundsWidth: Number(Math.max(2, bounds.size.x * 1.5).toFixed(2)),
      boundsHeight: Number(Math.max(2.5, bounds.size.y * 1.4).toFixed(2)),
    };
  }

  // Full 3D-to-Bedrock Voxelization + Greedy Merge + Atlas PNG baking!
  const texSize = profile.textureResolution;
  const atlasRgba = new Uint8Array(texSize * texSize * 4);
  for (let i = 0; i < texSize * texSize; i++) {
    atlasRgba[i * 4] = 26;
    atlasRgba[i * 4 + 1] = 29;
    atlasRgba[i * 4 + 2] = 45;
    atlasRgba[i * 4 + 3] = 255;
  }

  const tilePx = 8;
  const cols = Math.max(1, Math.floor(texSize / tilePx));
  const colorTileCache = new Map<string, [number, number]>();
  let nextTileIdx = 0;

  const allocColorTile = (rgba: [number, number, number, number]): [number, number] => {
    const key = `${rgba[0]},${rgba[1]},${rgba[2]}`;
    const existing = colorTileCache.get(key);
    if (existing) return existing;
    const idx = nextTileIdx % (cols * cols);
    nextTileIdx++;
    const tx = (idx % cols) * tilePx;
    const ty = Math.floor(idx / cols) * tilePx;
    for (let yy = 0; yy < tilePx; yy++) {
      for (let xx = 0; xx < tilePx; xx++) {
        const p = ((ty + yy) * texSize + (tx + xx)) * 4;
        atlasRgba[p] = rgba[0];
        atlasRgba[p + 1] = rgba[1];
        atlasRgba[p + 2] = rgba[2];
        atlasRgba[p + 3] = 255;
      }
    }
    const coord: [number, number] = [tx, ty];
    colorTileCache.set(key, coord);
    return coord;
  };

  const bonesOut: BedrockBoneSpec[] = model.bones.map((bone: Bone) => {
    const boundParts = getBoundParts(bone.id);
    const parentBone = bone.parentId
      ? model.bones.find((b) => b.id === bone.parentId)?.name
      : undefined;

    if (boundParts.length === 0) {
      return {
        name: bone.name,
        ...(parentBone ? { parent: parentBone } : {}),
        pivot: [
          Number((bone.pivot.x * pxScale).toFixed(2)),
          Number((bone.pivot.y * pxScale).toFixed(2)),
          Number((-bone.pivot.z * pxScale).toFixed(2)),
        ],
        cubes: [],
      };
    }

    const useExactBoxes =
      profile.preserveSourceCuboids &&
      boundParts.every((p) => p.indices.length <= 72);

    const cubes: BedrockCubeSpec[] = [];

    if (useExactBoxes) {
      for (const part of boundParts) {
        const b = part.bounds;
        const sx = Math.max(0.4, Number((b.size.x * part.transform.scale.x * pxScale).toFixed(2)));
        const sy = Math.max(0.4, Number((b.size.y * part.transform.scale.y * pxScale).toFixed(2)));
        const sz = Math.max(0.4, Number((b.size.z * part.transform.scale.z * pxScale).toFixed(2)));
        const ox = Number(((b.min.x + part.transform.position.x) * pxScale).toFixed(2));
        const oy = Number(((b.min.y + part.transform.position.y) * pxScale).toFixed(2));
        const oz = Number((-(b.max.z + part.transform.position.z) * pxScale).toFixed(2));

        let rgba = hexToRgba(part.colorHex);
        if (sourceTex && part.uvs.length >= 2) {
          rgba = sampleRgbaNearest(sourceTex.rgba, sourceTex.width, sourceTex.height, part.uvs[0], part.uvs[1]);
          if (rgba[3] < 20) rgba = hexToRgba(part.colorHex);
        }
        const [tx, ty] = allocColorTile(rgba);
        const fUv: BedrockFaceUv = { uv: [tx + 1, ty + 1], uv_size: [tilePx - 2, tilePx - 2] };

        const hasRot =
          Math.abs(part.transform.rotationDeg.x) > 0.05 ||
          Math.abs(part.transform.rotationDeg.y) > 0.05 ||
          Math.abs(part.transform.rotationDeg.z) > 0.05;

        cubes.push({
          origin: [ox, oy, oz],
          size: [sx, sy, sz],
          ...(hasRot
            ? {
                pivot: [
                  Number(((b.center.x + part.transform.position.x) * pxScale).toFixed(2)),
                  Number(((b.center.y + part.transform.position.y) * pxScale).toFixed(2)),
                  Number((-(b.center.z + part.transform.position.z) * pxScale).toFixed(2)),
                ],
                rotation: [
                  Number((-part.transform.rotationDeg.x).toFixed(2)),
                  Number((-part.transform.rotationDeg.y).toFixed(2)),
                  Number(part.transform.rotationDeg.z.toFixed(2)),
                ],
              }
            : {}),
          uv: {
            north: fUv,
            south: fUv,
            east: fUv,
            west: fUv,
            up: fUv,
            down: fUv,
          },
        });
      }
    } else {
      const mergedCuboids = voxelizeAndMergeParts(boundParts, profile, sourceTex);
      for (const mc of mergedCuboids) {
        const [tx, ty] = allocColorTile(mc.rgba);
        const fUv: BedrockFaceUv = { uv: [tx + 1, ty + 1], uv_size: [tilePx - 2, tilePx - 2] };
        cubes.push({
          origin: [mc.minX, mc.minY, mc.minZ],
          size: [mc.sizeX, mc.sizeY, mc.sizeZ],
          uv: {
            north: fUv,
            south: fUv,
            east: fUv,
            west: fUv,
            up: fUv,
            down: fUv,
          },
        });
      }
    }

    return {
      name: bone.name,
      ...(parentBone ? { parent: parentBone } : {}),
      pivot: [
        Number((bone.pivot.x * pxScale).toFixed(2)),
        Number((bone.pivot.y * pxScale).toFixed(2)),
        Number((-bone.pivot.z * pxScale).toFixed(2)),
      ],
      cubes,
    };
  });

  const atlasPng = encodePngRgba(texSize, texSize, atlasRgba);
  return {
    bones: bonesOut,
    textureWidth: texSize,
    textureHeight: texSize,
    atlasPng,
    atlasDataUrl: pngBytesToDataUrl(atlasPng),
    totalCubes: bonesOut.reduce((s, b) => s + b.cubes.length, 0),
    boundsWidth: Number(Math.max(2, bounds.size.x * 1.5).toFixed(2)),
    boundsHeight: Number(Math.max(2.5, bounds.size.y * 1.4).toFixed(2)),
  };
}

/**
 * Bakes an authentic 64x64 Minecraft Classic Skin PNG from the rigged H/T/A1/A2/L1/L2 parts
 * (or preserves the user's loaded 64x64 skin sheet cleanly).
 */
export function bakeStandard64x64SkinPng(model: ModelAsset): Uint8Array {
  if (
    model.primaryTexture &&
    model.primaryTexture.width === 64 &&
    model.primaryTexture.height === 64
  ) {
    return encodePngRgba(64, 64, model.primaryTexture.rgba);
  }

  const rgba = new Uint8Array(64 * 64 * 4);
  const paintRect = (rx: number, ry: number, rw: number, rh: number, hex: string, shade = 1) => {
    const [r, g, b] = hexToRgba(hex);
    for (let y = ry; y < ry + rh; y++) {
      for (let x = rx; x < rx + rw; x++) {
        if (x < 0 || x >= 64 || y < 0 || y >= 64) continue;
        const idx = (y * 64 + x) * 4;
        rgba[idx] = Math.min(255, Math.round(r * shade));
        rgba[idx + 1] = Math.min(255, Math.round(g * shade));
        rgba[idx + 2] = Math.min(255, Math.round(b * shade));
        rgba[idx + 3] = 255;
      }
    }
  };

  const tagColor = (tag: string, fallback: string) =>
    model.parts.find((p) => p.visible && p.tag === tag)?.colorHex ?? fallback;

  // Head box (0,0..32,16), Face eyes at (8,8..16,16)
  const headHex = tagColor('H', '#38BDF8');
  paintRect(0, 0, 32, 16, headHex, 0.92);
  paintRect(8, 8, 8, 8, headHex, 1.0);
  // Crisp Minecraft eyes on head front
  paintRect(9, 11, 2, 2, '#0B0C12', 1.0);
  paintRect(13, 11, 2, 2, '#0B0C12', 1.0);
  paintRect(10, 11, 1, 1, '#FFFFFF', 1.0);
  paintRect(14, 11, 1, 1, '#FFFFFF', 1.0);

  // Body (16,16..40,32)
  paintRect(16, 16, 24, 16, tagColor('T', '#9D6CFF'), 0.95);
  paintRect(20, 20, 8, 12, tagColor('T', '#9D6CFF'), 1.05);

  // Right Arm (40,16..56,32) & Left Arm (32,48..48,64)
  paintRect(40, 16, 16, 16, tagColor('A2', '#A3E635'), 0.96);
  paintRect(32, 48, 16, 16, tagColor('A1', '#E056FD'), 0.96);

  // Right Leg (0,16..16,32) & Left Leg (16,48..32,64)
  paintRect(0, 16, 16, 16, tagColor('L2', '#FBBF24'), 0.92);
  paintRect(16, 48, 16, 16, tagColor('L1', '#34D399'), 0.92);

  return encodePngRgba(64, 64, rgba);
}
