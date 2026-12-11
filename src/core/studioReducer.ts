import { createDefaultEditedAnimConfig } from './animationEngine';
import { createConversionProfile } from './bedrockConverter';
import {
  applyTagToPartName,
  buildTagRig,
  parsePartTagFromName,
  runAutoSegmentAndIndependentRig,
  zeroVec3,
} from './partTags';
import { createHandleRigTestModel } from './starterModels';
import type {
  AiToolAction,
  AnimationMode,
  BoneAnimationTrack,
  MinecraftDefaultAnimation,
  PartTag,
  RigIndependenceMode,
  StudioProjectState,
  Vec3,
} from './types';

export function createInitialStudioState(): StudioProjectState {
  const model = createHandleRigTestModel();
  return {
    model,
    selectedPartId: model.parts[0]?.id ?? null,
    animationMode: 'MINECRAFT_DEFAULT',
    defaultMinecraftAnim: 'WALK',
    editedDefaultAnim: createDefaultEditedAnimConfig(),
    customAnimation: {
      id: 'custom_clip_1',
      name: 'Custom 4D Motion',
      lengthSec: 2.0,
      loop: true,
      tracks: [
        {
          boneId: 'bone_A1',
          preset: 'SWAY_TAIL_CAPE',
          axis: 'X',
          speed: 1.0,
          amplitudeDeg: 32,
          phaseOffsetDeg: 0,
          keyframes: [],
        },
        {
          boneId: 'bone_A2',
          preset: 'SWORD_SLASH',
          axis: 'X',
          speed: 1.2,
          amplitudeDeg: 45,
          phaseOffsetDeg: 0,
          keyframes: [],
        },
      ],
    },
    playbackPlaying: true,
    playbackSpeed: 1.0,
    manualTimeSec: null,
    glideSmoothness: 10,
    conversionProfile: createConversionProfile('ENHANCED_4D'),
    targetBedrockVersion: '1.26.66',
  };
}

function asPartTag(val: unknown): PartTag | null {
  if (typeof val !== 'string') return null;
  const u = val.trim().toUpperCase();
  if (u === 'L1' || u === 'L2' || u === 'T' || u === 'H' || u === 'A1' || u === 'A2') {
    return u;
  }
  return null;
}

function findMatchingPartIndices(state: StudioProjectState, ref: string): number[] {
  const trimmed = ref.trim();
  const tag = asPartTag(trimmed);
  const byId = state.model.parts.findIndex((p) => p.id === trimmed);
  if (byId >= 0) return [byId];

  const lower = trimmed.toLowerCase();
  const byExactName = state.model.parts
    .map((p, idx) => (p.name.toLowerCase() === lower ? idx : -1))
    .filter((i) => i >= 0);
  if (byExactName.length > 0) return byExactName;

  if (tag) {
    const byTag = state.model.parts
      .map((p, idx) => (p.tag === tag ? idx : -1))
      .filter((i) => i >= 0);
    if (byTag.length > 0) return byTag;
  }

  const byFuzzy = state.model.parts
    .map((p, idx) => (p.name.toLowerCase().includes(lower) ? idx : -1))
    .filter((i) => i >= 0);
  return byFuzzy;
}

function mergeVec3(base: Vec3, patch: unknown): Vec3 {
  if (!patch || typeof patch !== 'object') return base;
  const p = patch as Record<string, unknown>;
  return {
    x: typeof p.x === 'number' && Number.isFinite(p.x) ? p.x : base.x,
    y: typeof p.y === 'number' && Number.isFinite(p.y) ? p.y : base.y,
    z: typeof p.z === 'number' && Number.isFinite(p.z) ? p.z : base.z,
  };
}

/**
 * Pure deterministic action applicator for AI & MCP commands.
 * Updates target state immediately (for instant AI visualization), while the 3D Studio
 * smoothly interpolates toward the updated target transforms.
 */
export function applyAiAction(state: StudioProjectState, action: AiToolAction): StudioProjectState {
  const payload = action.payload ?? {};

  switch (action.type) {
    case 'TAG_PART': {
      const target = String(payload.part ?? payload.partId ?? payload.partName ?? '');
      const tag = payload.tag === null ? null : asPartTag(payload.tag);
      const rename = payload.rename !== false;
      const idxs = findMatchingPartIndices(state, target);
      if (idxs.length === 0) return state;

      const updatedParts = state.model.parts.map((p, i) => {
        if (!idxs.includes(i)) return p;
        return {
          ...p,
          tag,
          name: rename ? applyTagToPartName(p.name, tag, Boolean(payload.exactTagName ?? true)) : p.name,
        };
      });
      const { parts, bones } = buildTagRig(updatedParts, state.model.rigMode, false);
      return {
        ...state,
        model: { ...state.model, parts, bones },
      };
    }

    case 'RENAME_PART': {
      const target = String(payload.part ?? payload.partId ?? payload.oldName ?? '');
      const newName = String(payload.newName ?? payload.name ?? '').trim();
      if (!newName) return state;
      const idxs = findMatchingPartIndices(state, target);
      if (idxs.length === 0) return state;

      const parsedTag = parsePartTagFromName(newName);
      const updatedParts = state.model.parts.map((p, i) =>
        idxs.includes(i)
          ? {
              ...p,
              name: newName,
              tag: parsedTag ?? p.tag,
            }
          : p,
      );
      const { parts, bones } = buildTagRig(updatedParts, state.model.rigMode, false);
      return {
        ...state,
        model: { ...state.model, parts, bones },
      };
    }

    case 'SET_PART_TRANSFORM': {
      const target = String(payload.part ?? payload.target ?? payload.tag ?? '');
      const idxs = findMatchingPartIndices(state, target);
      if (idxs.length === 0) return state;

      const nextParts = state.model.parts.map((p, i) => {
        if (!idxs.includes(i)) return p;
        const pos = payload.position ? mergeVec3(p.transform.position, payload.position) : p.transform.position;
        const rot = payload.rotationDeg
          ? mergeVec3(p.transform.rotationDeg, payload.rotationDeg)
          : payload.rotation
          ? mergeVec3(p.transform.rotationDeg, payload.rotation)
          : p.transform.rotationDeg;
        const scale = payload.scale ? mergeVec3(p.transform.scale, payload.scale) : p.transform.scale;
        return {
          ...p,
          transform: { position: pos, rotationDeg: rot, scale },
        };
      });
      return {
        ...state,
        model: { ...state.model, parts: nextParts },
      };
    }

    case 'SET_BONE_POSE': {
      const boneRef = String(payload.bone ?? payload.tag ?? payload.boneId ?? '').trim();
      const tag = asPartTag(boneRef);
      const nextBones = state.model.bones.map((b) => {
        const matches =
          b.id === boneRef ||
          b.name.toLowerCase() === boneRef.toLowerCase() ||
          (tag !== null && b.tag === tag);
        if (!matches) return b;
        return {
          ...b,
          rotationDeg: payload.rotationDeg
            ? mergeVec3(b.rotationDeg, payload.rotationDeg)
            : b.rotationDeg,
          positionOffset: payload.positionOffset
            ? mergeVec3(b.positionOffset, payload.positionOffset)
            : b.positionOffset,
        };
      });
      return {
        ...state,
        model: { ...state.model, bones: nextBones },
      };
    }

    case 'SET_BONE_PIVOT': {
      const boneRef = String(payload.bone ?? payload.tag ?? payload.boneId ?? '').trim();
      const tag = asPartTag(boneRef);
      const nextBones = state.model.bones.map((b) => {
        const matches =
          b.id === boneRef ||
          b.name.toLowerCase() === boneRef.toLowerCase() ||
          (tag !== null && b.tag === tag);
        if (!matches) return b;
        return {
          ...b,
          pivot: mergeVec3(b.pivot, payload.pivot),
        };
      });
      return {
        ...state,
        model: { ...state.model, bones: nextBones },
      };
    }

    case 'AUTO_SEGMENT': {
      const autoTag = payload.autoTag !== false;
      const segmented = runAutoSegmentAndIndependentRig(state.model, autoTag);
      return {
        ...state,
        model: segmented,
        selectedPartId: segmented.parts[0]?.id ?? null,
      };
    }

    case 'SET_RIG_MODE': {
      const mode: RigIndependenceMode =
        payload.mode === 'bedrock_hierarchy' ? 'bedrock_hierarchy' : 'independent';
      const { parts, bones } = buildTagRig(state.model.parts, mode, false);
      return {
        ...state,
        model: { ...state.model, rigMode: mode, parts, bones },
      };
    }

    case 'SET_ANIMATION_MODE': {
      const rawMode = String(payload.mode ?? '').toUpperCase();
      let mode: AnimationMode = state.animationMode;
      if (rawMode.includes('EDITED')) mode = 'MINECRAFT_EDITED_DEFAULT';
      else if (rawMode.includes('CUSTOM')) mode = 'CUSTOM';
      else if (rawMode.includes('DEFAULT') || rawMode.includes('MINECRAFT')) mode = 'MINECRAFT_DEFAULT';
      return { ...state, animationMode: mode };
    }

    case 'SET_DEFAULT_ANIM': {
      const rawAnim = String(payload.animation ?? payload.anim ?? 'WALK').toUpperCase() as MinecraftDefaultAnimation;
      const valid: MinecraftDefaultAnimation[] = [
        'REST',
        'IDLE',
        'WALK',
        'RUN',
        'JUMP',
        'ARM_SWING',
        'SNEAK',
        'FLY_GLIDE',
      ];
      if (!valid.includes(rawAnim)) return state;
      if (state.animationMode === 'MINECRAFT_EDITED_DEFAULT') {
        return {
          ...state,
          editedDefaultAnim: { ...state.editedDefaultAnim, baseAnim: rawAnim },
        };
      }
      return {
        ...state,
        defaultMinecraftAnim: rawAnim,
      };
    }

    case 'EDIT_DEFAULT_ANIM_OVERRIDE': {
      const targetKey = String(payload.target ?? payload.tag ?? 'H').toUpperCase();
      const existing = state.editedDefaultAnim.overrides[targetKey] ?? {
        targetKey,
        enabled: true,
        rotationOffsetDeg: zeroVec3(),
        positionOffset: zeroVec3(),
        amplitudeScale: 1,
        speedScale: 1,
        phaseOffsetDeg: 0,
      };
      const nextOverride = {
        ...existing,
        enabled: typeof payload.enabled === 'boolean' ? payload.enabled : true,
        rotationOffsetDeg: payload.rotationOffsetDeg
          ? mergeVec3(existing.rotationOffsetDeg, payload.rotationOffsetDeg)
          : existing.rotationOffsetDeg,
        positionOffset: payload.positionOffset
          ? mergeVec3(existing.positionOffset, payload.positionOffset)
          : existing.positionOffset,
        amplitudeScale:
          typeof payload.amplitudeScale === 'number'
            ? Math.max(0, Math.min(2.5, payload.amplitudeScale))
            : existing.amplitudeScale,
        speedScale:
          typeof payload.speedScale === 'number'
            ? Math.max(0.2, Math.min(2.5, payload.speedScale))
            : existing.speedScale,
        phaseOffsetDeg:
          typeof payload.phaseOffsetDeg === 'number'
            ? payload.phaseOffsetDeg
            : existing.phaseOffsetDeg,
      };
      return {
        ...state,
        animationMode: 'MINECRAFT_EDITED_DEFAULT',
        editedDefaultAnim: {
          ...state.editedDefaultAnim,
          baseAnim:
            typeof payload.baseAnim === 'string'
              ? (payload.baseAnim.toUpperCase() as MinecraftDefaultAnimation)
              : state.editedDefaultAnim.baseAnim,
          overrides: {
            ...state.editedDefaultAnim.overrides,
            [targetKey]: nextOverride,
          },
        },
      };
    }

    case 'UPSERT_CUSTOM_TRACK': {
      const rawBone = String(payload.bone ?? payload.tag ?? 'bone_A2');
      const tag = asPartTag(rawBone);
      const boneId = tag ? `bone_${tag}` : rawBone;
      const existing = state.customAnimation.tracks.find((t) => t.boneId === boneId);
      const nextTrack: BoneAnimationTrack = {
        boneId,
        preset: (String(payload.preset ?? existing?.preset ?? 'FLAP_WINGS').toUpperCase()) as BoneAnimationTrack['preset'],
        axis: (String(payload.axis ?? existing?.axis ?? 'X').toUpperCase()) as BoneAnimationTrack['axis'],
        speed: typeof payload.speed === 'number' ? payload.speed : (existing?.speed ?? 1.2),
        amplitudeDeg:
          typeof payload.amplitudeDeg === 'number' ? payload.amplitudeDeg : (existing?.amplitudeDeg ?? 36),
        phaseOffsetDeg:
          typeof payload.phaseOffsetDeg === 'number'
            ? payload.phaseOffsetDeg
            : (existing?.phaseOffsetDeg ?? 0),
        keyframes: Array.isArray(payload.keyframes)
          ? (payload.keyframes as BoneAnimationTrack['keyframes'])
          : (existing?.keyframes ?? []),
      };

      const tracks = existing
        ? state.customAnimation.tracks.map((t) => (t.boneId === boneId ? nextTrack : t))
        : [...state.customAnimation.tracks, nextTrack];

      return {
        ...state,
        animationMode: 'CUSTOM',
        customAnimation: {
          ...state.customAnimation,
          tracks,
        },
      };
    }

    case 'SET_PLAYBACK': {
      return {
        ...state,
        playbackPlaying:
          typeof payload.playing === 'boolean' ? payload.playing : state.playbackPlaying,
        playbackSpeed:
          typeof payload.speed === 'number'
            ? Math.max(0.1, Math.min(3.0, payload.speed))
            : state.playbackSpeed,
        manualTimeSec:
          payload.manualTimeSec === null
            ? null
            : typeof payload.manualTimeSec === 'number'
            ? payload.manualTimeSec
            : state.manualTimeSec,
      };
    }

    case 'RESET_POSES': {
      return {
        ...state,
        model: {
          ...state.model,
          parts: state.model.parts.map((p) => ({
            ...p,
            transform: {
              position: zeroVec3(),
              rotationDeg: zeroVec3(),
              scale: { x: 1, y: 1, z: 1 },
            },
          })),
          bones: state.model.bones.map((b) => ({
            ...b,
            rotationDeg: zeroVec3(),
            positionOffset: zeroVec3(),
          })),
        },
      };
    }

    default:
      return state;
  }
}

export function applyAiActions(
  state: StudioProjectState,
  actions: AiToolAction[],
): StudioProjectState {
  let next = state;
  for (const act of actions) {
    next = applyAiAction(next, act);
  }
  return next;
}
