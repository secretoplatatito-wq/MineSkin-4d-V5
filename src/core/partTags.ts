import { ALL_PART_TAGS } from './types';
import type {
  BedrockBoneType,
  Bone,
  BoundingBox,
  MeshPart,
  ModelAsset,
  PartTag,
  PartTransform,
  RigIndependenceMode,
  Vec3,
} from './types';

export { ALL_PART_TAGS };

export interface PartTagMetadata {
  tag: PartTag;
  label: string;
  shortLabel: string;
  bedrockName: string;
  bedrockType: BedrockBoneType;
  colorHex: string;
}

export const PART_TAG_INFO: Record<PartTag, PartTagMetadata> = {
  H: {
    tag: 'H',
    label: 'Head',
    shortLabel: 'H · Head',
    bedrockName: 'head',
    bedrockType: 'head',
    colorHex: '#38BDF8',
  },
  T: {
    tag: 'T',
    label: 'Torso',
    shortLabel: 'T · Torso',
    bedrockName: 'body',
    bedrockType: 'body',
    colorHex: '#9D6CFF',
  },
  A1: {
    tag: 'A1',
    label: 'Arm Left',
    shortLabel: 'A1 · Arm L',
    bedrockName: 'leftArm',
    bedrockType: 'leftArm',
    colorHex: '#E056FD',
  },
  A2: {
    tag: 'A2',
    label: 'Arm Right',
    shortLabel: 'A2 · Arm R',
    bedrockName: 'rightArm',
    bedrockType: 'rightArm',
    colorHex: '#A3E635',
  },
  L1: {
    tag: 'L1',
    label: 'Leg Left',
    shortLabel: 'L1 · Leg L',
    bedrockName: 'leftLeg',
    bedrockType: 'leftLeg',
    colorHex: '#34D399',
  },
  L2: {
    tag: 'L2',
    label: 'Leg Right',
    shortLabel: 'L2 · Leg R',
    bedrockName: 'rightLeg',
    bedrockType: 'rightLeg',
    colorHex: '#FBBF24',
  },
};

export const PART_PALETTE = [
  '#38BDF8',
  '#9D6CFF',
  '#A3E635',
  '#E056FD',
  '#FBBF24',
  '#34D399',
];

export function zeroVec3(): Vec3 {
  return { x: 0, y: 0, z: 0 };
}

export function defaultPartTransform(): PartTransform {
  return {
    position: { x: 0, y: 0, z: 0 },
    rotationDeg: { x: 0, y: 0, z: 0 },
    scale: { x: 1, y: 1, z: 1 },
  };
}

export function computeBoundsFromPositions(positions: number[]): BoundingBox {
  if (positions.length < 3) {
    return {
      min: { x: 0, y: 0, z: 0 },
      max: { x: 0, y: 0, z: 0 },
      center: { x: 0, y: 0, z: 0 },
      size: { x: 0, y: 0, z: 0 },
    };
  }
  let minX = Infinity;
  let minY = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let maxZ = -Infinity;
  for (let i = 0; i < positions.length; i += 3) {
    const x = positions[i];
    const y = positions[i + 1];
    const z = positions[i + 2];
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (z < minZ) minZ = z;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
    if (z > maxZ) maxZ = z;
  }
  return {
    min: { x: minX, y: minY, z: minZ },
    max: { x: maxX, y: maxY, z: maxZ },
    center: {
      x: (minX + maxX) * 0.5,
      y: (minY + maxY) * 0.5,
      z: (minZ + maxZ) * 0.5,
    },
    size: {
      x: maxX - minX,
      y: maxY - minY,
      z: maxZ - minZ,
    },
  };
}

export function computeModelBounds(parts: MeshPart[]): BoundingBox {
  const all: number[] = [];
  for (const p of parts) {
    if (!p.visible) continue;
    for (let i = 0; i < p.positions.length; i++) {
      all.push(p.positions[i]);
    }
  }
  return computeBoundsFromPositions(all);
}

/**
 * Parses explicit user-specified part tags from a part name:
 * L1 (Leg Left), L2 (Leg Right), T (Torso), H (Head), A1 (Arm Left), A2 (Arm Right).
 *
 * Examples that match:
 * - "L1", "l1", "L1_boot", "L1-shin", "[L1] leg", "leg_L1"
 * - "L2", "L2_foot", "[L2]"
 * - "T", "T_chest", "[T]", "torso_T"
 * - "H", "H_helmet", "H_2", "[H] visor", "helmet_H"
 * - "A1", "A1_sleeve", "[A1]"
 * - "A2", "A2_hand", "[A2]"
 *
 * Notice "handle3_handle3mtl" does NOT falsely match H or T or SWORD!
 */
export function parsePartTagFromName(rawName: string): PartTag | null {
  const trimmed = rawName.trim();
  if (!trimmed) return null;

  // 1. Exact tag match (e.g., "L1", "H", "t")
  const upper = trimmed.toUpperCase();
  if (upper === 'L1' || upper === 'L2' || upper === 'T' || upper === 'H' || upper === 'A1' || upper === 'A2') {
    return upper;
  }

  // 2. Bracketed tag e.g. "[L1] handle3" or "(H) visor"
  const bracketMatch = upper.match(/(?:^|[\s_\-])[\[(](L1|L2|A1|A2|T|H)[\])](?:$|[\s_\-])/);
  if (bracketMatch) {
    return bracketMatch[1] as PartTag;
  }

  // 3. Tokenized match on separators (_ - space . :)
  const tokens = upper.split(/[\s_\-.:/]+/).filter(Boolean);
  // Check two-char codes first (L1, L2, A1, A2) anywhere in tokens, or numeric suffix like H2, T1
  for (const tok of tokens) {
    if (tok === 'L1' || tok === 'L2' || tok === 'A1' || tok === 'A2') {
      return tok;
    }
    if (/^L1\d*$/.test(tok)) return 'L1';
    if (/^L2\d*$/.test(tok)) return 'L2';
    if (/^A1\d*$/.test(tok)) return 'A1';
    if (/^A2\d*$/.test(tok)) return 'A2';
  }

  // Single-letter codes H and T only match when isolated as an exact token (like "H", "H_visor", "H_2", "visor_H")
  // Never match arbitrary words starting with h/t like "handle3" or "torso" unless explicitly tagged.
  for (const tok of tokens) {
    if (tok === 'H' || /^H\d+$/.test(tok)) return 'H';
    if (tok === 'T' || /^T\d+$/.test(tok)) return 'T';
  }

  return null;
}

/**
 * Formats a part's name when the user sets or changes its tag.
 * If renameToTagOnly is true (e.g. converting "handle3_handle3mtl" -> "L1"),
 * sets name to the tag (or "H_2" style if preferred), otherwise prefixes/updates the tag cleanly.
 */
export function applyTagToPartName(
  currentName: string,
  tag: PartTag | null,
  renameToExactTag = true,
): string {
  const cleaned = currentName
    .replace(/^\[(L1|L2|A1|A2|T|H)\]\s*/i, '')
    .replace(/^(L1|L2|A1|A2|T|H)[\s_\-]+/i, '')
    .trim();

  if (!tag) {
    return cleaned || currentName;
  }
  if (renameToExactTag) {
    return tag;
  }
  return cleaned ? `${tag}_${cleaned}` : tag;
}

/**
 * Computes ergonomic joint pivot for a bounding box given its tag.
 */
export function computeSmartPivotForBounds(bounds: BoundingBox, tag: PartTag | null): Vec3 {
  switch (tag) {
    case 'H':
      return { x: bounds.center.x, y: bounds.min.y, z: bounds.center.z };
    case 'A1':
    case 'A2':
      return { x: bounds.center.x, y: bounds.max.y - bounds.size.y * 0.14, z: bounds.center.z };
    case 'L1':
    case 'L2':
      return { x: bounds.center.x, y: bounds.max.y - bounds.size.y * 0.08, z: bounds.center.z };
    case 'T':
    default:
      return { x: bounds.center.x, y: bounds.center.y, z: bounds.center.z };
  }
}

/**
 * Rebuilds a clean, non-broken skeleton and binds every part strictly by its tag (or spatial heuristic if desired).
 *
 * Key fixes over the legacy MeshSegmenter/RigEngine:
 * 1. "handle3_handle3mtl" is NEVER hijacked as a sword parented to rightArm.
 * 2. Multiple parts can share the SAME tag (e.g. 2 parts tagged 'H' both bind cleanly to bone 'head' H).
 * 3. In 'independent' mode (default), H, T, A1, A2, L1, L2 are all parented directly to 'bone_root',
 *    so moving or rotating Torso (T) or any limb NEVER drags or breaks other limbs!
 */
export function buildTagRig(
  parts: MeshPart[],
  mode: RigIndependenceMode = 'independent',
  autoTagUntagged = false,
): { parts: MeshPart[]; bones: Bone[] } {
  const modelBounds = computeModelBounds(parts);
  const h = Math.max(modelBounds.size.y, 1.0);
  const minY = modelBounds.min.y;
  const cx = modelBounds.center.x;
  const cz = modelBounds.center.z;

  // First ensure part tags are parsed from names (and optionally auto-suggested)
  const resolvedParts = parts.map((p) => {
    const fromName = parsePartTagFromName(p.name);
    let tag: PartTag | null = p.tag ?? fromName;
    if (!tag && autoTagUntagged) {
      tag = suggestPartTag(p, modelBounds);
    }
    return { ...p, tag };
  });

  // Compute group bounds per tag from all parts sharing that tag (supports 2+ parts with tag H, L1, etc.)
  const pivotForTag = (tag: PartTag, fallbackPivot: Vec3): Vec3 => {
    const tagged = resolvedParts.filter((p) => p.tag === tag);
    if (tagged.length === 0) return fallbackPivot;
    const combinedPositions: number[] = [];
    for (const p of tagged) {
      for (let i = 0; i < p.positions.length; i++) combinedPositions.push(p.positions[i]);
    }
    const b = computeBoundsFromPositions(combinedPositions);
    return computeSmartPivotForBounds(b, tag);
  };

  const upperParent = mode === 'independent' ? 'bone_root' : 'bone_T';

  const bones: Bone[] = [
    {
      id: 'bone_root',
      name: 'root',
      tag: 'ROOT',
      parentId: null,
      pivot: { x: cx, y: minY, z: cz },
      rotationDeg: zeroVec3(),
      positionOffset: zeroVec3(),
      bedrockType: 'root',
    },
    {
      id: 'bone_T',
      name: 'body',
      tag: 'T',
      parentId: 'bone_root',
      pivot: pivotForTag('T', { x: cx, y: minY + h * 0.48, z: cz }),
      rotationDeg: zeroVec3(),
      positionOffset: zeroVec3(),
      bedrockType: 'body',
    },
    {
      id: 'bone_H',
      name: 'head',
      tag: 'H',
      parentId: upperParent,
      pivot: pivotForTag('H', { x: cx, y: minY + h * 0.78, z: cz }),
      rotationDeg: zeroVec3(),
      positionOffset: zeroVec3(),
      bedrockType: 'head',
    },
    {
      id: 'bone_A1',
      name: 'leftArm',
      tag: 'A1',
      parentId: upperParent,
      pivot: pivotForTag('A1', { x: cx + Math.max(modelBounds.size.x * 0.34, 0.28), y: minY + h * 0.74, z: cz }),
      rotationDeg: zeroVec3(),
      positionOffset: zeroVec3(),
      bedrockType: 'leftArm',
    },
    {
      id: 'bone_A2',
      name: 'rightArm',
      tag: 'A2',
      parentId: upperParent,
      pivot: pivotForTag('A2', { x: cx - Math.max(modelBounds.size.x * 0.34, 0.28), y: minY + h * 0.74, z: cz }),
      rotationDeg: zeroVec3(),
      positionOffset: zeroVec3(),
      bedrockType: 'rightArm',
    },
    {
      id: 'bone_L1',
      name: 'leftLeg',
      tag: 'L1',
      parentId: 'bone_root',
      pivot: pivotForTag('L1', { x: cx + Math.max(modelBounds.size.x * 0.14, 0.12), y: minY + h * 0.42, z: cz }),
      rotationDeg: zeroVec3(),
      positionOffset: zeroVec3(),
      bedrockType: 'leftLeg',
    },
    {
      id: 'bone_L2',
      name: 'rightLeg',
      tag: 'L2',
      parentId: 'bone_root',
      pivot: pivotForTag('L2', { x: cx - Math.max(modelBounds.size.x * 0.14, 0.12), y: minY + h * 0.42, z: cz }),
      rotationDeg: zeroVec3(),
      positionOffset: zeroVec3(),
      bedrockType: 'rightLeg',
    },
  ];

  const boneIdByTag: Record<PartTag, string> = {
    H: 'bone_H',
    T: 'bone_T',
    A1: 'bone_A1',
    A2: 'bone_A2',
    L1: 'bone_L1',
    L2: 'bone_L2',
  };

  const boundParts = resolvedParts.map((part) => ({
    ...part,
    assignedBoneId: part.tag ? boneIdByTag[part.tag] : null,
    colorHex: part.tag ? PART_TAG_INFO[part.tag].colorHex : part.colorHex,
  }));

  return { parts: boundParts, bones };
}

/**
 * Spatial + clean name heuristic for L1/L2/T/H/A1/A2.
 * Notice: NEVER maps "handle*" to SWORD / rightArm!
 */
export function suggestPartTag(part: MeshPart, modelBounds: BoundingBox): PartTag | null {
  const fromExplicit = parsePartTagFromName(part.name);
  if (fromExplicit) return fromExplicit;

  const lower = part.name.toLowerCase();
  if (/head|helmet|visor|hair|face|hat|skull/.test(lower)) return 'H';
  if (/torso|chest|body|jacket|vest/.test(lower)) return 'T';
  if (/(left.*arm|arm.*left|l_arm|leftarm|larm)/.test(lower)) return 'A1';
  if (/(right.*arm|arm.*right|r_arm|rightarm|rarm)/.test(lower)) return 'A2';
  if (/(left.*leg|leg.*left|l_leg|leftleg|lleg|left.*boot|left.*foot)/.test(lower)) return 'L1';
  if (/(right.*leg|leg.*right|r_leg|rightleg|rleg|right.*boot|right.*foot)/.test(lower)) return 'L2';

  const totalH = Math.max(modelBounds.size.y, 0.01);
  const halfW = Math.max(modelBounds.size.x * 0.5, 0.01);
  const relY = (part.bounds.center.y - modelBounds.min.y) / totalH;
  const relX = (part.bounds.center.x - modelBounds.center.x) / halfW;

  if (relY > 0.75 && Math.abs(relX) < 0.42) return 'H';
  if (relY < 0.44 && relX >= 0.04) return 'L1';
  if (relY < 0.44 && relX <= -0.04) return 'L2';
  if (relY >= 0.40 && relY <= 0.82 && relX > 0.44) return 'A1';
  if (relY >= 0.40 && relY <= 0.82 && relX < -0.44) return 'A2';
  if (relY >= 0.42 && relY <= 0.78 && Math.abs(relX) <= 0.44) return 'T';

  return null;
}

/**
 * Splits a MeshPart into independent disconnected mesh islands using quantized vertex welding.
 * CRITICAL FIX: Split islands receive `assignedBoneId: null` so they are independent instead of
 * staying fused/parented to the source part's bone!
 */
export function splitConnectedIslands(part: MeshPart): MeshPart[] {
  const triCount = Math.floor(part.indices.length / 3);
  if (triCount <= 1) return [part];

  const quantKey = (vi: number): string => {
    const x = Math.round(part.positions[vi * 3] * 1000);
    const y = Math.round(part.positions[vi * 3 + 1] * 1000);
    const z = Math.round(part.positions[vi * 3 + 2] * 1000);
    return `${x},${y},${z}`;
  };

  const vertToTris = new Map<string, number[]>();
  for (let t = 0; t < triCount; t++) {
    for (let k = 0; k < 3; k++) {
      const vi = part.indices[t * 3 + k];
      const key = quantKey(vi);
      let list = vertToTris.get(key);
      if (!list) {
        list = [];
        vertToTris.set(key, list);
      }
      list.push(t);
    }
  }

  const adj: number[][] = Array.from({ length: triCount }, () => []);
  for (const tris of vertToTris.values()) {
    if (tris.length <= 1) continue;
    for (let i = 0; i < tris.length; i++) {
      const a = tris[i];
      for (let j = i + 1; j < tris.length; j++) {
        const b = tris[j];
        adj[a].push(b);
        adj[b].push(a);
      }
    }
  }

  const visited = new Uint8Array(triCount);
  const components: number[][] = [];
  for (let t = 0; t < triCount; t++) {
    if (visited[t]) continue;
    const comp: number[] = [];
    const queue: number[] = [t];
    visited[t] = 1;
    let head = 0;
    while (head < queue.length) {
      const cur = queue[head++];
      comp.push(cur);
      for (const nb of adj[cur]) {
        if (!visited[nb]) {
          visited[nb] = 1;
          queue.push(nb);
        }
      }
    }
    components.push(comp);
  }

  if (components.length <= 1) return [part];

  return components.map((triList, idx) => {
    const remap = new Map<number, number>();
    const positions: number[] = [];
    const normals: number[] = [];
    const uvs: number[] = [];
    const indices: number[] = [];

    for (const tIdx of triList) {
      for (let k = 0; k < 3; k++) {
        const oldVi = part.indices[tIdx * 3 + k];
        let newVi = remap.get(oldVi);
        if (newVi === undefined) {
          newVi = positions.length / 3;
          remap.set(oldVi, newVi);
          positions.push(
            part.positions[oldVi * 3],
            part.positions[oldVi * 3 + 1],
            part.positions[oldVi * 3 + 2],
          );
          normals.push(
            part.normals[oldVi * 3] ?? 0,
            part.normals[oldVi * 3 + 1] ?? 1,
            part.normals[oldVi * 3 + 2] ?? 0,
          );
          uvs.push(part.uvs[oldVi * 2] ?? 0, part.uvs[oldVi * 2 + 1] ?? 0);
        }
        indices.push(newVi);
      }
    }

    return {
      id: `${part.id}_island_${idx + 1}_${Math.random().toString(36).slice(2, 6)}`,
      name: `${part.name}_island_${idx + 1}`,
      tag: null, // Independent: clear inherited tag so user or auto-tagger assigns cleanly
      positions,
      normals,
      uvs,
      indices,
      colorHex: PART_PALETTE[idx % PART_PALETTE.length],
      textureDataUrl: part.textureDataUrl,
      visible: part.visible,
      assignedBoneId: null, // Independent: NOT parented to source bone!
      sourceNodeName: part.sourceNodeName,
      transform: defaultPartTransform(),
      bounds: computeBoundsFromPositions(positions),
    };
  });
}

/**
 * Slices a MeshPart cleanly along an X, Y, or Z plane into two independent MeshParts.
 */
export function slicePartByPlane(
  part: MeshPart,
  axis: 'x' | 'y' | 'z',
  offset: number,
): [MeshPart | null, MeshPart | null] {
  const triCount = Math.floor(part.indices.length / 3);
  const frontPos: number[] = [];
  const frontNorm: number[] = [];
  const frontUv: number[] = [];
  const frontIdx: number[] = [];

  const backPos: number[] = [];
  const backNorm: number[] = [];
  const backUv: number[] = [];
  const backIdx: number[] = [];

  const getCoord = (vi: number): number => {
    if (axis === 'x') return part.positions[vi * 3];
    if (axis === 'y') return part.positions[vi * 3 + 1];
    return part.positions[vi * 3 + 2];
  };

  interface VData {
    x: number;
    y: number;
    z: number;
    nx: number;
    ny: number;
    nz: number;
    u: number;
    v: number;
  }

  const readV = (vi: number): VData => ({
    x: part.positions[vi * 3],
    y: part.positions[vi * 3 + 1],
    z: part.positions[vi * 3 + 2],
    nx: part.normals[vi * 3] ?? 0,
    ny: part.normals[vi * 3 + 1] ?? 1,
    nz: part.normals[vi * 3 + 2] ?? 0,
    u: part.uvs[vi * 2] ?? 0,
    v: part.uvs[vi * 2 + 1] ?? 0,
  });

  const lerpV = (a: VData, b: VData, t: number): VData => ({
    x: a.x + (b.x - a.x) * t,
    y: a.y + (b.y - a.y) * t,
    z: a.z + (b.z - a.z) * t,
    nx: a.nx + (b.nx - a.nx) * t,
    ny: a.ny + (b.ny - a.ny) * t,
    nz: a.nz + (b.nz - a.nz) * t,
    u: a.u + (b.u - a.u) * t,
    v: a.v + (b.v - a.v) * t,
  });

  const emitTri = (
    pos: number[],
    norm: number[],
    uv: number[],
    idx: number[],
    a: VData,
    b: VData,
    c: VData,
  ) => {
    const base = pos.length / 3;
    for (const v of [a, b, c]) {
      pos.push(v.x, v.y, v.z);
      norm.push(v.nx, v.ny, v.nz);
      uv.push(v.u, v.v);
    }
    idx.push(base, base + 1, base + 2);
  };

  for (let t = 0; t < triCount; t++) {
    const i0 = part.indices[t * 3];
    const i1 = part.indices[t * 3 + 1];
    const i2 = part.indices[t * 3 + 2];
    const vs = [readV(i0), readV(i1), readV(i2)];
    const ds = [getCoord(i0) - offset, getCoord(i1) - offset, getCoord(i2) - offset];

    const front: VData[] = [];
    const back: VData[] = [];

    for (let i = 0; i < 3; i++) {
      const j = (i + 1) % 3;
      const vi = vs[i];
      const vj = vs[j];
      const di = ds[i];
      const dj = ds[j];

      if (di >= -1e-5) front.push(vi);
      if (di <= 1e-5) back.push(vi);
      if ((di > 1e-5 && dj < -1e-5) || (di < -1e-5 && dj > 1e-5)) {
        const alpha = Math.max(0, Math.min(1, di / (di - dj)));
        const mid = lerpV(vi, vj, alpha);
        front.push(mid);
        back.push(mid);
      }
    }

    if (front.length >= 3) {
      for (let k = 1; k < front.length - 1; k++) {
        emitTri(frontPos, frontNorm, frontUv, frontIdx, front[0], front[k], front[k + 1]);
      }
    }
    if (back.length >= 3) {
      for (let k = 1; k < back.length - 1; k++) {
        emitTri(backPos, backNorm, backUv, backIdx, back[0], back[k], back[k + 1]);
      }
    }
  }

  const frontPart: MeshPart | null =
    frontIdx.length >= 3
      ? {
          id: `${part.id}_cutA_${Math.random().toString(36).slice(2, 6)}`,
          name: `${part.name}_a`,
          tag: null,
          positions: frontPos,
          normals: frontNorm,
          uvs: frontUv,
          indices: frontIdx,
          colorHex: PART_PALETTE[0],
          textureDataUrl: part.textureDataUrl,
          visible: true,
          assignedBoneId: null,
          transform: defaultPartTransform(),
          bounds: computeBoundsFromPositions(frontPos),
        }
      : null;

  const backPart: MeshPart | null =
    backIdx.length >= 3
      ? {
          id: `${part.id}_cutB_${Math.random().toString(36).slice(2, 6)}`,
          name: `${part.name}_b`,
          tag: null,
          positions: backPos,
          normals: backNorm,
          uvs: backUv,
          indices: backIdx,
          colorHex: PART_PALETTE[4],
          textureDataUrl: part.textureDataUrl,
          visible: true,
          assignedBoneId: null,
          transform: defaultPartTransform(),
          bounds: computeBoundsFromPositions(backPos),
        }
      : null;

  return [frontPart, backPart];
}

/**
 * Auto-segments all unsegmented multi-island parts in a model, keeps parts independent,
 * and tags them cleanly using explicit L1/L2/T/H/A1/A2 rules + spatial layout.
 */
export function runAutoSegmentAndIndependentRig(
  model: ModelAsset,
  autoTagNewIslands = true,
): ModelAsset {
  const newParts: MeshPart[] = [];
  for (const part of model.parts) {
    const islands = splitConnectedIslands(part);
    if (islands.length === 1) {
      newParts.push(part);
    } else {
      newParts.push(...islands);
    }
  }
  const { parts, bones } = buildTagRig(newParts, model.rigMode, autoTagNewIslands);
  return {
    ...model,
    parts,
    bones,
  };
}
