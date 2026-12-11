import {
  boxUvFaceRects,
  buildTexturedBoxGeometry,
} from './modelImporters';
import {
  buildTagRig,
  computeBoundsFromPositions,
  defaultPartTransform,
  PART_PALETTE,
} from './partTags';
import { encodePngRgba, hexToRgba, pngBytesToDataUrl } from './pngCodec';
import type { MeshPart, ModelAsset, PartTag, TextureAsset } from './types';

function createBoxGeometryData(
  minX: number,
  minY: number,
  minZ: number,
  sizeX: number,
  sizeY: number,
  sizeZ: number,
): { positions: number[]; normals: number[]; uvs: number[]; indices: number[] } {
  return buildTexturedBoxGeometry(minX, minY, minZ, sizeX, sizeY, sizeZ, 64, 64, {
    front: { u: 8, v: 8, w: 8, h: 8 },
    back: { u: 24, v: 8, w: 8, h: 8 },
    right: { u: 0, v: 8, w: 8, h: 8 },
    left: { u: 16, v: 8, w: 8, h: 8 },
    top: { u: 8, v: 0, w: 8, h: 8 },
    bottom: { u: 16, v: 0, w: 8, h: 8 },
  });
}

function buildStarterPixelSkinTexture(
  id: string,
  name: string,
  palette: {
    skin: string;
    hair: string;
    eyes: string;
    visor: string;
    torso: string;
    torsoTrim: string;
    arms: string;
    legs: string;
    boots: string;
  },
): TextureAsset {
  const rgba = new Uint8Array(64 * 64 * 4);
  const paintRect = (rx: number, ry: number, rw: number, rh: number, hex: string, shade = 1) => {
    const [r, g, b] = hexToRgba(hex);
    for (let y = ry; y < ry + rh; y++) {
      for (let x = rx; x < rx + rw; x++) {
        if (x < 0 || x >= 64 || y < 0 || y >= 64) continue;
        const checker = ((x + y) & 1) === 0 ? 1.0 : 0.94;
        const idx = (y * 64 + x) * 4;
        rgba[idx] = Math.min(255, Math.round(r * shade * checker));
        rgba[idx + 1] = Math.min(255, Math.round(g * shade * checker));
        rgba[idx + 2] = Math.min(255, Math.round(b * shade * checker));
        rgba[idx + 3] = 255;
      }
    }
  };

  // Head box (0,0 .. 32,16)
  paintRect(0, 0, 32, 16, palette.hair, 0.95);
  paintRect(8, 8, 8, 8, palette.skin, 1.0); // front face
  paintRect(8, 8, 8, 2, palette.hair, 1.02); // bangs
  paintRect(0, 8, 8, 3, palette.hair, 0.92);
  paintRect(16, 8, 8, 3, palette.hair, 0.92);
  paintRect(9, 11, 2, 2, '#0B0C12', 1.0);
  paintRect(13, 11, 2, 2, '#0B0C12', 1.0);
  paintRect(10, 11, 1, 1, palette.eyes, 1.0);
  paintRect(14, 11, 1, 1, palette.eyes, 1.0);
  paintRect(11, 14, 2, 1, '#583A32', 1.0);

  // Accessory / Visor / Crest region (32,0 .. 64,16)
  paintRect(32, 0, 32, 16, palette.visor, 1.0);
  paintRect(40, 8, 8, 8, palette.visor, 1.08);

  // Torso (16,16 .. 40,32)
  paintRect(16, 16, 24, 16, palette.torso, 0.92);
  paintRect(20, 20, 8, 12, palette.torso, 1.0);
  paintRect(21, 21, 6, 4, palette.torsoTrim, 1.06); // chest plate emblem
  paintRect(20, 29, 8, 2, '#1F2335', 1.0); // belt

  // Right Arm (40,16 .. 56,32) & Left Arm (32,48 .. 48,64)
  paintRect(40, 16, 16, 16, palette.arms, 0.96);
  paintRect(44, 28, 4, 4, palette.skin, 1.0);
  paintRect(32, 48, 16, 16, palette.arms, 0.96);
  paintRect(36, 60, 4, 4, palette.skin, 1.0);

  // Right Leg (0,16 .. 16,32) & Left Leg (16,48 .. 32,64)
  paintRect(0, 16, 16, 16, palette.legs, 0.96);
  paintRect(0, 28, 16, 4, palette.boots, 1.0);
  paintRect(16, 48, 16, 16, palette.legs, 0.96);
  paintRect(16, 60, 16, 4, palette.boots, 1.0);

  const pngBytes = encodePngRgba(64, 64, rgba);
  return {
    id,
    name,
    width: 64,
    height: 64,
    rgba,
    dataUrl: pngBytesToDataUrl(pngBytes),
    hasTransparency: true,
  };
}

function makeTexturedBoxPart(
  id: string,
  name: string,
  tag: PartTag | null,
  min: [number, number, number],
  size: [number, number, number],
  boxU: number,
  boxV: number,
  bw: number,
  bh: number,
  bd: number,
  colorHex: string,
  textureDataUrl: string,
): MeshPart {
  const rects = boxUvFaceRects(boxU, boxV, bw, bh, bd);
  const geo = buildTexturedBoxGeometry(min[0], min[1], min[2], size[0], size[1], size[2], 64, 64, rects);
  return {
    id,
    name,
    tag,
    ...geo,
    colorHex,
    textureDataUrl,
    visible: true,
    assignedBoneId: null,
    transform: defaultPartTransform(),
    bounds: computeBoundsFromPositions(geo.positions),
  };
}

/**
 * Built-in test model specifically featuring an untagged OBJ-style part named
 * `handle3_handle3mtl` alongside multi-part head components so creators can
 * immediately test L1/L2/T/H/A1/A2 tagging, multi-part categorization, and independent motion.
 */
export function createHandleRigTestModel(): ModelAsset {
  const px = 1 / 16;
  const skinTex = buildStarterPixelSkinTexture('starter_handle_skin', 'handle_rig_skin.png', {
    skin: '#F1C29B',
    hair: '#22283A',
    eyes: '#38BDF8',
    visor: '#38BDF8',
    torso: '#6D44C4',
    torsoTrim: '#38BDF8',
    arms: '#A3E635',
    legs: '#26455E',
    boots: '#1B2230',
  });

  const rawParts: MeshPart[] = [
    makeTexturedBoxPart('part_head_core', 'H_head_core', 'H', [-4 * px, 24 * px, -4 * px], [8 * px, 8 * px, 8 * px], 0, 0, 8, 8, 8, '#38BDF8', skinTex.dataUrl),
    makeTexturedBoxPart('part_head_visor', 'H_visor_plate', 'H', [-4.3 * px, 27.5 * px, 3.6 * px], [8.6 * px, 2.4 * px, 1.4 * px], 32, 0, 8, 2, 2, '#7DD3FC', skinTex.dataUrl),
    makeTexturedBoxPart('part_torso', 'T', 'T', [-4 * px, 12 * px, -2 * px], [8 * px, 12 * px, 4 * px], 16, 16, 8, 12, 4, '#9D6CFF', skinTex.dataUrl),
    makeTexturedBoxPart('part_arm_l', 'A1', 'A1', [4.2 * px, 12 * px, -2 * px], [4 * px, 12 * px, 4 * px], 32, 48, 4, 12, 4, '#E056FD', skinTex.dataUrl),
    makeTexturedBoxPart('part_arm_r', 'A2', 'A2', [-8.2 * px, 12 * px, -2 * px], [4 * px, 12 * px, 4 * px], 40, 16, 4, 12, 4, '#A3E635', skinTex.dataUrl),
    // Deliberately starts as "handle3_handle3mtl" untagged so user or AI can tag/rename it -> L1!
    makeTexturedBoxPart('part_handle3', 'handle3_handle3mtl', null, [0.1 * px, 0, -2 * px], [4 * px, 12 * px, 4 * px], 16, 48, 4, 12, 4, '#34D399', skinTex.dataUrl),
    makeTexturedBoxPart('part_leg_r', 'L2', 'L2', [-4.1 * px, 0, -2 * px], [4 * px, 12 * px, 4 * px], 0, 16, 4, 12, 4, '#FBBF24', skinTex.dataUrl),
  ];

  const { parts, bones } = buildTagRig(rawParts, 'independent', false);
  return {
    id: 'starter_handle_rig',
    name: 'Rig & Tag Sandbox (handle3_handle3mtl)',
    sourceFormat: 'TEMPLATE',
    parts,
    bones,
    rigMode: 'independent',
    textureWidth: 64,
    textureHeight: 64,
    primaryTexture: skinTex,
  };
}

/**
 * MineSkin 4D flagship Iron Sentinel starter model with multi-part H/T/A1/A2/L1/L2 armor.
 */
export function createIronSentinelModel(): ModelAsset {
  const px = 1 / 16;
  const skinTex = buildStarterPixelSkinTexture('starter_sentinel_skin', 'iron_sentinel_skin.png', {
    skin: '#334155',
    hair: '#475569',
    eyes: '#38BDF8',
    visor: '#FBBF24',
    torso: '#475569',
    torsoTrim: '#38BDF8',
    arms: '#64748B',
    legs: '#334155',
    boots: '#FBBF24',
  });

  const rawParts: MeshPart[] = [
    makeTexturedBoxPart('sentinel_head', 'H_helmet', 'H', [-4 * px, 24 * px, -4 * px], [8 * px, 8 * px, 8 * px], 0, 0, 8, 8, 8, '#38BDF8', skinTex.dataUrl),
    makeTexturedBoxPart('sentinel_crest', 'H_crest', 'H', [-1 * px, 32 * px, -3.5 * px], [2 * px, 2.8 * px, 7 * px], 32, 0, 2, 3, 7, '#7DD3FC', skinTex.dataUrl),
    makeTexturedBoxPart('sentinel_torso', 'T_chestplate', 'T', [-4.5 * px, 12 * px, -2.5 * px], [9 * px, 12 * px, 5 * px], 16, 16, 8, 12, 4, '#9D6CFF', skinTex.dataUrl),
    makeTexturedBoxPart('sentinel_larm', 'A1_gauntlet', 'A1', [4.5 * px, 12 * px, -2 * px], [4 * px, 12 * px, 4 * px], 32, 48, 4, 12, 4, '#E056FD', skinTex.dataUrl),
    makeTexturedBoxPart('sentinel_rarm', 'A2_gauntlet', 'A2', [-8.5 * px, 12 * px, -2 * px], [4 * px, 12 * px, 4 * px], 40, 16, 4, 12, 4, '#A3E635', skinTex.dataUrl),
    makeTexturedBoxPart('sentinel_lleg', 'L1_greave', 'L1', [0.1 * px, 0, -2 * px], [4 * px, 12 * px, 4 * px], 16, 48, 4, 12, 4, '#34D399', skinTex.dataUrl),
    makeTexturedBoxPart('sentinel_rleg', 'L2_greave', 'L2', [-4.1 * px, 0, -2 * px], [4 * px, 12 * px, 4 * px], 0, 16, 4, 12, 4, '#FBBF24', skinTex.dataUrl),
  ];

  const { parts, bones } = buildTagRig(rawParts, 'independent', false);
  return {
    id: 'starter_iron_sentinel',
    name: 'Iron Sentinel (4D Armor)',
    sourceFormat: 'TEMPLATE',
    parts,
    bones,
    rigMode: 'independent',
    textureWidth: 64,
    textureHeight: 64,
    primaryTexture: skinTex,
  };
}

/**
 * Single merged mesh containing 6 disconnected anatomical islands for testing
 * Auto-Segment Islands (producing independent parts instead of linked/parented parts).
 */
export function createSingleMeshMascotModel(): ModelAsset {
  const px = 1 / 16;
  const boxes: Array<{ min: [number, number, number]; size: [number, number, number] }> = [
    { min: [-4 * px, 12 * px, -2 * px], size: [8 * px, 12 * px, 4 * px] },  // torso
    { min: [-4 * px, 24.4 * px, -4 * px], size: [8 * px, 8 * px, 8 * px] }, // head
    { min: [4.4 * px, 12 * px, -2 * px], size: [4 * px, 12 * px, 4 * px] }, // left arm
    { min: [-8.4 * px, 12 * px, -2 * px], size: [4 * px, 12 * px, 4 * px] }, // right arm
    { min: [0.2 * px, 0, -2 * px], size: [4 * px, 11.8 * px, 4 * px] },     // left leg
    { min: [-4.2 * px, 0, -2 * px], size: [4 * px, 11.8 * px, 4 * px] },    // right leg
  ];

  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (const b of boxes) {
    const g = createBoxGeometryData(b.min[0], b.min[1], b.min[2], b.size[0], b.size[1], b.size[2]);
    const vOffset = positions.length / 3;
    positions.push(...g.positions);
    normals.push(...g.normals);
    uvs.push(...g.uvs);
    for (const idx of g.indices) {
      indices.push(idx + vOffset);
    }
  }

  const unified: MeshPart = {
    id: 'part_unified_mascot',
    name: 'CombinedMascotMesh',
    tag: null,
    positions,
    normals,
    uvs,
    indices,
    colorHex: PART_PALETTE[1],
    visible: true,
    assignedBoneId: null,
    transform: defaultPartTransform(),
    bounds: computeBoundsFromPositions(positions),
  };

  const { bones } = buildTagRig([unified], 'independent', false);
  return {
    id: 'starter_single_mesh',
    name: 'Single-Mesh Mascot (Needs Auto-Segment)',
    sourceFormat: 'TEMPLATE',
    parts: [unified],
    bones,
    rigMode: 'independent',
  };
}
