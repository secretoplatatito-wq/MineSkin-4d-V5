import JSZip from 'jszip';
import { evaluateAllBonesForMode } from './animationEngine';
import {
  bakeStandard64x64SkinPng,
  convertModelToBedrock,
  type BedrockConversionResult,
} from './bedrockConverter';
import type { ExportRoute, StudioProjectState } from './types';

function makeSlug(name: string): string {
  return (
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_|_$/g, '') || 'mineskin_4d'
  );
}

function deterministicUuid(seed: string): string {
  let h1 = 0xdeadbeef ^ seed.length;
  let h2 = 0x41c6ce57 ^ seed.length;
  for (let i = 0; i < seed.length; i++) {
    const ch = seed.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  const hex = (n: number, len: number) => (n >>> 0).toString(16).padStart(len, '0').slice(0, len);
  const a = hex(h1, 8);
  const b = hex(h2, 4);
  const c = `4${hex(h1 >>> 4, 3)}`;
  const d = `8${hex(h2 >>> 4, 3)}`;
  const e = `${hex(h1 ^ h2, 8)}${hex((h1 + h2) >>> 1, 4)}`;
  return `${a}-${b}-${c}-${d}-${e}`;
}

export interface GeneratedGeometryBundle {
  json: string;
  identifier: string;
  conversion: BedrockConversionResult;
}

export function buildBedrockGeometryBundle(
  state: StudioProjectState,
  identifier = 'geometry.mineskin.custom_player',
): GeneratedGeometryBundle {
  const conversion = convertModelToBedrock(state.model, state.conversionProfile);

  const payload = {
    format_version: '1.12.0',
    'minecraft:geometry': [
      {
        description: {
          identifier,
          texture_width: conversion.textureWidth,
          texture_height: conversion.textureHeight,
          visible_bounds_width: conversion.boundsWidth,
          visible_bounds_height: conversion.boundsHeight,
          visible_bounds_offset: [0, 1.25, 0],
        },
        bones: conversion.bones,
      },
    ],
  };

  return {
    json: JSON.stringify(payload, null, 2),
    identifier,
    conversion,
  };
}

/**
 * Generates full 3D/4D Bedrock geometry JSON (multi-cuboid voxelized or preserved skin cuboids).
 */
export function buildBedrockGeometryJson(
  state: StudioProjectState,
  identifier = 'geometry.mineskin.custom_player',
): string {
  return buildBedrockGeometryBundle(state, identifier).json;
}

export function getBedrockAnimationKey(state: StudioProjectState): string {
  if (state.animationMode === 'MINECRAFT_EDITED_DEFAULT') {
    return `animation.player.mineskin_edited_${state.editedDefaultAnim.baseAnim.toLowerCase()}`;
  }
  if (state.animationMode === 'CUSTOM') {
    return 'animation.player.mineskin_custom';
  }
  return `animation.player.mineskin_${state.defaultMinecraftAnim.toLowerCase()}`;
}

/**
 * Generates Bedrock 1.8.0 animation JSON covering whichever of the 3 modes is active
 * (Minecraft Default, Edited Default Minecraft Animation, or Custom Animation),
 * with `override_previous_animation: true` and Bedrock Z-flipped bone rotation signs.
 */
export function buildBedrockAnimationJson(state: StudioProjectState): string {
  const duration =
    state.animationMode === 'CUSTOM' ? Math.max(0.5, state.customAnimation.lengthSec) : 2.0;
  const steps = 16;
  const bonesRecord: Record<
    string,
    {
      rotation: Record<string, [number, number, number]>;
      position?: Record<string, [number, number, number]>;
    }
  > = {};

  for (const bone of state.model.bones) {
    if (bone.tag === 'ROOT') continue;
    const rotTimeline: Record<string, [number, number, number]> = {};
    const posTimeline: Record<string, [number, number, number]> = {};
    let hasPos = false;

    for (let i = 0; i <= steps; i++) {
      const t = Number(((i / steps) * duration).toFixed(3));
      const poses = evaluateAllBonesForMode(
        state.model.bones,
        state.animationMode,
        state.defaultMinecraftAnim,
        state.editedDefaultAnim,
        state.customAnimation,
        t,
      );
      const p = poses[bone.id];
      if (p) {
        // Mirror Z-axis handedness from Studio (+Z front) to Bedrock (-Z front)
        rotTimeline[String(t)] = [
          Number((-p.rotationDeg.x).toFixed(2)),
          Number((-p.rotationDeg.y).toFixed(2)),
          Number(p.rotationDeg.z.toFixed(2)),
        ];
        if (
          Math.abs(p.positionOffset.x) > 0.002 ||
          Math.abs(p.positionOffset.y) > 0.002 ||
          Math.abs(p.positionOffset.z) > 0.002
        ) {
          hasPos = true;
        }
        posTimeline[String(t)] = [
          Number((p.positionOffset.x * 16).toFixed(2)),
          Number((p.positionOffset.y * 16).toFixed(2)),
          Number((-p.positionOffset.z * 16).toFixed(2)),
        ];
      }
    }

    bonesRecord[bone.name] = {
      rotation: rotTimeline,
      ...(hasPos ? { position: posTimeline } : {}),
    };
  }

  const animKey = getBedrockAnimationKey(state);

  return JSON.stringify(
    {
      format_version: '1.8.0',
      animations: {
        [animKey]: {
          loop: true,
          override_previous_animation: true,
          animation_length: duration,
          bones: bonesRecord,
        },
      },
    },
    null,
    2,
  );
}

/**
 * Builds an official Skins4D / 4D Dressing Room Skin Pack (.mcpack with skins.json, root geometry.json, PNG, animations.json).
 */
export async function buildSkinPack4dBlob(state: StudioProjectState): Promise<Blob> {
  const zip = new JSZip();
  const slug = makeSlug(state.model.name);
  const geoId = `geometry.humanoid.custom_${slug}`;
  const geoBundle = buildBedrockGeometryBundle(state, geoId);
  const animJson = buildBedrockAnimationJson(state);

  const manifest = {
    format_version: 1,
    header: {
      name: 'pack.name',
      version: [1, 0, 0],
      uuid: deterministicUuid(`4d_header_${slug}`),
    },
    modules: [
      {
        version: [1, 0, 0],
        type: 'skin_pack',
        uuid: deterministicUuid(`4d_module_${slug}`),
      },
    ],
  };

  const skinsJson = {
    serialize_name: slug,
    localization_name: slug,
    skins: [
      {
        localization_name: `${slug}_01`,
        geometry: geoId,
        texture: `${slug}.png`,
        type: 'free',
        enable_attachables: true,
      },
    ],
  };

  const lang = [
    `skinpack.${slug}=${state.model.name} (4D)`,
    `skin.${slug}.${slug}_01=${state.model.name}`,
    `pack.name=${state.model.name} 4D Skin Pack`,
    '',
  ].join('\n');

  zip.file('manifest.json', JSON.stringify(manifest, null, 2));
  zip.file('skins.json', JSON.stringify(skinsJson, null, 2));
  zip.file('geometry.json', geoBundle.json);
  zip.file('animations.json', animJson);
  zip.file(`${slug}.png`, geoBundle.conversion.atlasPng);
  zip.file('texts/en_US.lang', lang);

  return zip.generateAsync({ type: 'blob' });
}

/**
 * Builds an Experimental Player Resource Pack (.mcpack) overriding `minecraft:player` via `entity/player.entity.json`
 * so custom 3D/4D geometry AND active animations play reliably inside Minecraft Bedrock 1.21–1.26.66+!
 */
export async function buildExperimentalPlayerRpBlob(state: StudioProjectState): Promise<Blob> {
  const zip = new JSZip();
  const slug = makeSlug(state.model.name);
  const geoId = 'geometry.mineskin.custom_player';
  const geoBundle = buildBedrockGeometryBundle(state, geoId);
  const animJson = buildBedrockAnimationJson(state);
  const animKey = getBedrockAnimationKey(state);

  const manifest = {
    format_version: 2,
    header: {
      name: 'pack.name',
      description: 'pack.description',
      uuid: deterministicUuid(`rp_header_${slug}`),
      version: [1, 0, 0],
      min_engine_version: [1, 21, 0],
    },
    modules: [
      {
        type: 'resources',
        uuid: deterministicUuid(`rp_module_${slug}`),
        version: [1, 0, 0],
      },
    ],
  };

  const playerEntityJson = {
    format_version: '1.10.0',
    'minecraft:client_entity': {
      description: {
        identifier: 'minecraft:player',
        materials: {
          default: 'entity_alphatest',
          cape: 'entity_alphatest',
          animated: 'player_animated',
        },
        textures: {
          default: 'textures/entity/mineskin_custom',
        },
        geometry: {
          default: geoId,
        },
        animations: {
          mineskin_motion: animKey,
        },
        scripts: {
          animate: ['mineskin_motion'],
        },
        render_controllers: ['controller.render.player.third_person'],
      },
    },
  };

  const lang = [
    `pack.name=[4D Player RP] ${state.model.name}`,
    `pack.description=MineSkin 4D 3D/4D player geometry & ${state.animationMode} animation (${geoBundle.conversion.totalCubes} cubes) for Bedrock ${state.targetBedrockVersion}.`,
    '',
  ].join('\n');

  const readme = [
    `MINESKIN 4D — PLAYER RESOURCE PACK (Target Bedrock ${state.targetBedrockVersion})`,
    '1. Import this .mcpack into Minecraft Bedrock Edition.',
    '2. Enable in Settings -> Global Resources (or World -> Resource Packs).',
    `3. Active animation exported: ${animKey} (override_previous_animation: true).`,
    `4. Cubes: ${geoBundle.conversion.totalCubes} | Texture: ${geoBundle.conversion.textureWidth}x${geoBundle.conversion.textureHeight}.`,
    '',
  ].join('\n');

  zip.file('manifest.json', JSON.stringify(manifest, null, 2));
  zip.file('models/entity/player.geo.json', geoBundle.json);
  zip.file('entity/player.entity.json', JSON.stringify(playerEntityJson, null, 2));
  zip.file('animations/player.mineskin.animation.json', animJson);
  zip.file('textures/entity/mineskin_custom.png', geoBundle.conversion.atlasPng);
  zip.file('texts/en_US.lang', lang);
  zip.file('MINESKIN_README.txt', readme);

  return zip.generateAsync({ type: 'blob' });
}

/**
 * Builds a classic 64x64 Dressing Room Skin Pack (.mcpack).
 */
export async function buildStandardSkinPackBlob(state: StudioProjectState): Promise<Blob> {
  const zip = new JSZip();
  const slug = makeSlug(state.model.name);
  const skinPng = bakeStandard64x64SkinPng(state.model);
  const skinFileName = `${slug}_skin.png`;

  const manifest = {
    format_version: 1,
    header: {
      name: 'pack.name',
      version: [1, 0, 0],
      uuid: deterministicUuid(`std_header_${slug}`),
    },
    modules: [
      {
        version: [1, 0, 0],
        type: 'skin_pack',
        uuid: deterministicUuid(`std_module_${slug}`),
      },
    ],
  };

  const skinsJson = {
    serialize_name: slug,
    localization_name: slug,
    skins: [
      {
        localization_name: `${slug}_01`,
        geometry: 'geometry.humanoid.custom',
        texture: skinFileName,
        type: 'free',
      },
    ],
  };

  const lang = [
    `skinpack.${slug}=${state.model.name}`,
    `skin.${slug}.${slug}_01=${state.model.name}`,
    `pack.name=${state.model.name} (64x64 Skin Pack)`,
    '',
  ].join('\n');

  zip.file('manifest.json', JSON.stringify(manifest, null, 2));
  zip.file('skins.json', JSON.stringify(skinsJson, null, 2));
  zip.file(skinFileName, skinPng);
  zip.file('texts/en_US.lang', lang);

  return zip.generateAsync({ type: 'blob' });
}

export async function buildFullAddonBlob(state: StudioProjectState): Promise<Blob> {
  const zip = new JSZip();
  const slug = makeSlug(state.model.name);
  const skin4dBlob = await buildSkinPack4dBlob(state);
  const playerRpBlob = await buildExperimentalPlayerRpBlob(state);

  zip.file(`${slug}_4d_skin.mcpack`, await skin4dBlob.arrayBuffer());
  zip.file(`${slug}_player_rp.mcpack`, await playerRpBlob.arrayBuffer());
  zip.file(
    'README_INSTALL.txt',
    [
      `MineSkin 4D Combo Addon (${state.model.name}) — Bedrock ${state.targetBedrockVersion}`,
      `- ${slug}_4d_skin.mcpack: Dressing Room 4D Skin Pack (skins.json + root geometry.json + baked PNG).`,
      `  Turn OFF "Only Allow Trusted Skins" in Minecraft Settings -> General/Profile if hidden.`,
      `- ${slug}_player_rp.mcpack: Experimental Player Resource Pack (Global/World Resources) for full custom bone animations.`,
      '',
    ].join('\n'),
  );
  return zip.generateAsync({ type: 'blob' });
}

export async function buildSourceBundleZipBlob(state: StudioProjectState): Promise<Blob> {
  const zip = new JSZip();
  const slug = makeSlug(state.model.name);
  const geoBundle = buildBedrockGeometryBundle(state);
  const animJson = buildBedrockAnimationJson(state);
  const skin64Png = bakeStandard64x64SkinPng(state.model);

  zip.file(`${slug}.geo.json`, geoBundle.json);
  zip.file(`${slug}.animation.json`, animJson);
  zip.file(`${slug}_atlas.png`, geoBundle.conversion.atlasPng);
  zip.file(`${slug}_skin64.png`, skin64Png);
  zip.file(
    'project.json',
    JSON.stringify(
      {
        name: state.model.name,
        targetBedrockVersion: state.targetBedrockVersion,
        rigMode: state.model.rigMode,
        animationMode: state.animationMode,
        conversionProfile: state.conversionProfile,
        parts: state.model.parts.map((p) => ({ id: p.id, name: p.name, tag: p.tag, visible: p.visible })),
      },
      null,
      2,
    ),
  );
  return zip.generateAsync({ type: 'blob' });
}

export function getExportFileExtension(route: ExportRoute): string {
  if (route === 'FULL_ADDON') return '.mcaddon';
  if (route === 'SOURCE_ZIP') return '.zip';
  return '.mcpack';
}

/**
 * Builds the downloadable `.mcpack` / `.mcaddon` / `.zip` Blob for the chosen Bedrock route.
 * Defaults to `SKIN_PACK_4D` (includes `skins.json`, root `geometry.json`, baked PNG, and `animations.json`).
 */
export async function buildMcpackBlob(
  state: StudioProjectState,
  route: ExportRoute = 'SKIN_PACK_4D',
): Promise<Blob> {
  switch (route) {
    case 'EXPERIMENTAL_PLAYER_RP':
      return buildExperimentalPlayerRpBlob(state);
    case 'FULL_ADDON':
      return buildFullAddonBlob(state);
    case 'STANDARD_SKIN_PACK':
      return buildStandardSkinPackBlob(state);
    case 'SOURCE_ZIP':
      return buildSourceBundleZipBlob(state);
    case 'SKIN_PACK_4D':
    default:
      return buildSkinPack4dBlob(state);
  }
}
