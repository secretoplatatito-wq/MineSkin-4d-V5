import type { ExportRoute } from './types';

export type CompatSeverity = 'documented' | 'experimental' | 'known_issue' | 'unknown';

export interface BedrockCompatRecord {
  normalizedVersion: string;
  displayVersion: string;
  releaseDate: string;
  skinPack4dStatus: CompatSeverity;
  experimentalRpStatus: CompatSeverity;
  notes: string;
  sourceTitle: string;
}

/**
 * Ported directly from MineSkin-4d's CompatibilityEngine.kt:
 * Normalizes "1.26.66" -> "26.66", "1.26.70" -> "26.70", "1.21.50" -> "1.21.50".
 */
export function normalizeBedrockVersion(rawInput: string): string {
  const trimmed = rawInput.trim();
  if (!trimmed) return '26.66';
  const match = trimmed.match(/(\d+)\.(\d+)(?:\.(\d+))?/);
  if (!match) return trimmed.toLowerCase();
  const major = Number(match[1]);
  const minor = Number(match[2]);
  const patch = match[3] !== undefined ? Number(match[3]) : null;

  if (major === 1 && minor >= 26 && patch !== null) {
    return `${minor}.${patch}`;
  }
  return patch !== null ? `${major}.${minor}.${patch}` : `${major}.${minor}`;
}

export const BEDROCK_COMPAT_RECORDS: BedrockCompatRecord[] = [
  {
    normalizedVersion: '26.66',
    displayVersion: '26.66 (1.26.66 Hotfix)',
    releaseDate: '2026-12-07',
    skinPack4dStatus: 'documented',
    experimentalRpStatus: 'known_issue',
    notes:
      'On Bedrock 26.66 (1.26.66), Dressing Room 4D Skin Packs require root geometry.json + matching skins.json ID + "Only Allow Trusted Skins" OFF (or Skins4D / 4D loader). Experimental Player Resource Packs override minecraft:player with animations + 3D geometry locally; MCPE-244786 advisory applies on unpatched builds.',
    sourceTitle: 'Mojang Issue Tracker MCPE-244786 & Skins4D Packaging Spec',
  },
  {
    normalizedVersion: '26.70',
    displayVersion: '26.70 (1.26.70 Deep Freeze)',
    releaseDate: '2026-12-08',
    skinPack4dStatus: 'documented',
    experimentalRpStatus: 'experimental',
    notes:
      'Includes Deep Freeze fixes. Custom 4D geometry packs work best via 4D Skin Pack (with Only Allow Trusted Skins disabled) or Experimental Player Resource Pack.',
    sourceTitle: 'Minecraft Bedrock 26.70 Release Notes',
  },
  {
    normalizedVersion: '1.21.50',
    displayVersion: '1.21.50 (1.21.x Baseline)',
    releaseDate: '2024-12-03',
    skinPack4dStatus: 'documented',
    experimentalRpStatus: 'experimental',
    notes:
      'Baseline Bedrock schema supporting format_version 1.12.0 geometry, skins.json, and player.entity.json client_entity overrides.',
    sourceTitle: 'Microsoft Learn Skin Pack & Geometry Reference',
  },
];

export interface CompatibilityAssessment {
  normalizedVersion: string;
  route: ExportRoute;
  status: CompatSeverity;
  warnings: string[];
  tips: string[];
  matchedRecord: BedrockCompatRecord | null;
}

export function assessBedrockCompatibility(
  rawVersion: string,
  route: ExportRoute,
): CompatibilityAssessment {
  const norm = normalizeBedrockVersion(rawVersion);
  const record = BEDROCK_COMPAT_RECORDS.find((r) => r.normalizedVersion === norm) ?? null;

  const warnings: string[] = [];
  const tips: string[] = [];

  if (route === 'SKIN_PACK_4D') {
    tips.push(
      'In Minecraft Settings -> General/Profile, turn OFF "Only Allow Trusted Skins" before equipping the 4D skin.',
    );
    tips.push(
      'Includes root geometry.json, skins.json (enable_attachables: true), baked PNG texture, and Dressing Room localization.',
    );
    if (norm === '26.66') {
      warnings.push(
        'Bedrock 1.26.66 restricts vanilla Dressing Room animations on un-signed skin packs; for custom bone animations in-game, also test the Experimental Player RP or Full .mcaddon route.',
      );
    }
  } else if (route === 'EXPERIMENTAL_PLAYER_RP') {
    tips.push(
      'Activate in Settings -> Global Resources (or World -> Resource Packs) to see full 3D/4D geometry + working animations with override_previous_animation.',
    );
    if (record) warnings.push(record.notes);
  } else if (route === 'FULL_ADDON') {
    tips.push(
      'Bundles both the 4D Skin Pack (Dressing Room) AND the Experimental Player Resource Pack (live animations + custom player geometry) in one .mcaddon file.',
    );
  } else if (route === 'STANDARD_SKIN_PACK') {
    tips.push(
      'Standard 64x64 Dressing Room pack using geometry.humanoid.custom — works cleanly on all Bedrock 1.21–1.26.70 servers without trusted-skin changes.',
    );
    warnings.push(
      'Standard skin packs flatten 3D accessories into the 64x64 humanoid canvas; use 4D Skin Pack or Experimental Player RP for true 3D/4D geometry.',
    );
  } else {
    tips.push('Exports complete restorable backup .zip with .geo.json, .animation.json, and PNGs.');
  }

  const status: CompatSeverity = record
    ? route === 'EXPERIMENTAL_PLAYER_RP'
      ? record.experimentalRpStatus
      : record.skinPack4dStatus
    : 'unknown';

  return {
    normalizedVersion: norm,
    route,
    status,
    warnings,
    tips,
    matchedRecord: record,
  };
}
