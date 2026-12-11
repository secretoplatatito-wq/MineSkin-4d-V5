import type {
  AnimationMode,
  Axis3D,
  Bone,
  BoneAnimationTrack,
  BoneKeyframe,
  CustomAnimationClip,
  EditedDefaultAnimationConfig,
  EvaluatedBonePose,
  MinecraftDefaultAnimation,
  PartTag,
  PartTransform,
  Vec3,
} from './types';

function addVec3(a: Vec3, b: Vec3): Vec3 {
  return { x: a.x + b.x, y: a.y + b.y, z: a.z + b.z };
}

function scaleVec3(v: Vec3, s: number): Vec3 {
  return { x: v.x * s, y: v.y * s, z: v.z * s };
}

/**
 * Evaluates standard Minecraft Default animations for a bone/tag at [phaseSeconds].
 */
export function evaluateMinecraftDefaultPose(
  bone: Bone,
  anim: MinecraftDefaultAnimation,
  phaseSeconds: number,
): { rotationDeg: Vec3; positionOffset: Vec3 } {
  const tagOrType = bone.tag !== 'ACCESSORY' && bone.tag !== 'ROOT' ? bone.tag : bone.bedrockType;
  let rot: Vec3 = { x: 0, y: 0, z: 0 };
  let pos: Vec3 = { x: 0, y: 0, z: 0 };

  switch (anim) {
    case 'REST':
      break;

    case 'IDLE': {
      const breathe = Math.sin(phaseSeconds * 1.8);
      if (tagOrType === 'H' || tagOrType === 'head') {
        rot = { x: Math.sin(phaseSeconds * 1.1) * 3, y: Math.sin(phaseSeconds * 0.7) * 5, z: 0 };
      } else if (tagOrType === 'A2' || tagOrType === 'rightArm') {
        rot = { x: breathe * 2, y: 0, z: -3 - breathe * 2.5 };
      } else if (tagOrType === 'A1' || tagOrType === 'leftArm') {
        rot = { x: -breathe * 2, y: 0, z: 3 + breathe * 2.5 };
      }
      break;
    }

    case 'WALK': {
      const swing = Math.sin(phaseSeconds * 5.0) * 34;
      if (tagOrType === 'A2' || tagOrType === 'rightArm') rot = { x: swing, y: 0, z: 0 };
      else if (tagOrType === 'A1' || tagOrType === 'leftArm') rot = { x: -swing, y: 0, z: 0 };
      else if (tagOrType === 'L2' || tagOrType === 'rightLeg') rot = { x: -swing * 0.9, y: 0, z: 0 };
      else if (tagOrType === 'L1' || tagOrType === 'leftLeg') rot = { x: swing * 0.9, y: 0, z: 0 };
      else if (tagOrType === 'H' || tagOrType === 'head') rot = { x: 0, y: Math.sin(phaseSeconds * 2.5) * 6, z: 0 };
      break;
    }

    case 'RUN': {
      const swing = Math.sin(phaseSeconds * 9.5) * 58;
      const bounce = Math.abs(Math.sin(phaseSeconds * 9.5)) * 0.04;
      if (tagOrType === 'T' || tagOrType === 'body') {
        rot = { x: 14, y: 0, z: 0 };
        pos = { x: 0, y: bounce, z: 0 };
      } else if (tagOrType === 'A2' || tagOrType === 'rightArm') rot = { x: swing, y: 0, z: -8 };
      else if (tagOrType === 'A1' || tagOrType === 'leftArm') rot = { x: -swing, y: 0, z: 8 };
      else if (tagOrType === 'L2' || tagOrType === 'rightLeg') rot = { x: -swing * 1.05, y: 0, z: 0 };
      else if (tagOrType === 'L1' || tagOrType === 'leftLeg') rot = { x: swing * 1.05, y: 0, z: 0 };
      else if (tagOrType === 'H' || tagOrType === 'head') rot = { x: -8, y: Math.sin(phaseSeconds * 4.5) * 5, z: 0 };
      break;
    }

    case 'JUMP': {
      const apex = Math.abs(Math.sin(phaseSeconds * 3.8));
      pos = { x: 0, y: apex * 0.22, z: 0 };
      if (tagOrType === 'A2' || tagOrType === 'rightArm') rot = { x: -18 - apex * 95, y: 0, z: -16 };
      else if (tagOrType === 'A1' || tagOrType === 'leftArm') rot = { x: -18 - apex * 95, y: 0, z: 16 };
      else if (tagOrType === 'L2' || tagOrType === 'rightLeg') rot = { x: -12 - apex * 24, y: 0, z: 0 };
      else if (tagOrType === 'L1' || tagOrType === 'leftLeg') rot = { x: 10 + apex * 20, y: 0, z: 0 };
      break;
    }

    case 'ARM_SWING': {
      const swing = Math.sin(phaseSeconds * 4.2) * 48;
      if (tagOrType === 'A2' || tagOrType === 'rightArm') {
        rot = { x: -Math.max(swing, -15) - 25, y: 0, z: -6 };
      } else if (tagOrType === 'A1' || tagOrType === 'leftArm') {
        rot = { x: swing * 0.25, y: 0, z: 4 };
      }
      break;
    }

    case 'SNEAK': {
      if (tagOrType === 'T' || tagOrType === 'body') {
        rot = { x: 24, y: 0, z: 0 };
        pos = { x: 0, y: -0.08, z: 0 };
      } else if (tagOrType === 'H' || tagOrType === 'head') {
        pos = { x: 0, y: -0.08, z: 0.08 };
      } else if (tagOrType === 'A2' || tagOrType === 'rightArm') rot = { x: -12, y: 0, z: -4 };
      else if (tagOrType === 'A1' || tagOrType === 'leftArm') rot = { x: -12, y: 0, z: 4 };
      else if (tagOrType === 'L2' || tagOrType === 'rightLeg') rot = { x: -14, y: 0, z: 0 };
      else if (tagOrType === 'L1' || tagOrType === 'leftLeg') rot = { x: -14, y: 0, z: 0 };
      break;
    }

    case 'FLY_GLIDE': {
      const flap = Math.sin(phaseSeconds * 6.5) * 14;
      if (tagOrType === 'T' || tagOrType === 'body') rot = { x: 22, y: 0, z: 0 };
      else if (tagOrType === 'H' || tagOrType === 'head') rot = { x: -16, y: 0, z: 0 };
      else if (tagOrType === 'A2' || tagOrType === 'rightArm') rot = { x: 18, y: 0, z: -38 - flap };
      else if (tagOrType === 'A1' || tagOrType === 'leftArm') rot = { x: 18, y: 0, z: 38 + flap };
      else if (tagOrType === 'L2' || tagOrType === 'rightLeg') rot = { x: 24, y: 0, z: -4 };
      else if (tagOrType === 'L1' || tagOrType === 'leftLeg') rot = { x: 20, y: 0, z: 4 };
      break;
    }
  }

  return { rotationDeg: rot, positionOffset: pos };
}

/**
 * Evaluates "Edited Default Minecraft Animation" — starts from the chosen Minecraft Default animation
 * and applies per-tag/bone customization (amplitude scale, speed scale, phase shift, rotation & position offsets).
 */
export function evaluateEditedDefaultPose(
  bone: Bone,
  config: EditedDefaultAnimationConfig,
  phaseSeconds: number,
): { rotationDeg: Vec3; positionOffset: Vec3 } {
  const override =
    (bone.tag !== 'ACCESSORY' && bone.tag !== 'ROOT' ? config.overrides[bone.tag] : undefined) ??
    config.overrides[bone.id];

  const speed = config.globalSpeed * (override && override.enabled ? override.speedScale : 1);
  const phaseShift = override && override.enabled ? (override.phaseOffsetDeg / 360) * 1.2 : 0;
  const base = evaluateMinecraftDefaultPose(bone, config.baseAnim, phaseSeconds * speed + phaseShift);

  if (!override || !override.enabled) {
    return base;
  }

  return {
    rotationDeg: addVec3(scaleVec3(base.rotationDeg, override.amplitudeScale), override.rotationOffsetDeg),
    positionOffset: addVec3(scaleVec3(base.positionOffset, override.amplitudeScale), override.positionOffset),
  };
}

function axisVec(axis: Axis3D, deg: number): Vec3 {
  if (axis === 'X') return { x: deg, y: 0, z: 0 };
  if (axis === 'Y') return { x: 0, y: deg, z: 0 };
  return { x: 0, y: 0, z: deg };
}

function interpolateKeyframes(
  keyframes: BoneKeyframe[],
  t: number,
): { rotationDeg: Vec3; positionOffset: Vec3 } {
  if (keyframes.length === 0) {
    return { rotationDeg: { x: 0, y: 0, z: 0 }, positionOffset: { x: 0, y: 0, z: 0 } };
  }
  const sorted = [...keyframes].sort((a, b) => a.timeSec - b.timeSec);
  if (sorted.length === 1 || t <= sorted[0].timeSec) {
    return { rotationDeg: sorted[0].rotationDeg, positionOffset: sorted[0].positionOffset };
  }
  const last = sorted[sorted.length - 1];
  if (t >= last.timeSec) {
    return { rotationDeg: last.rotationDeg, positionOffset: last.positionOffset };
  }
  for (let i = 0; i < sorted.length - 1; i++) {
    const a = sorted[i];
    const b = sorted[i + 1];
    if (t >= a.timeSec && t <= b.timeSec) {
      const span = Math.max(b.timeSec - a.timeSec, 1e-4);
      const alpha = Math.max(0, Math.min(1, (t - a.timeSec) / span));
      return {
        rotationDeg: {
          x: a.rotationDeg.x + (b.rotationDeg.x - a.rotationDeg.x) * alpha,
          y: a.rotationDeg.y + (b.rotationDeg.y - a.rotationDeg.y) * alpha,
          z: a.rotationDeg.z + (b.rotationDeg.z - a.rotationDeg.z) * alpha,
        },
        positionOffset: {
          x: a.positionOffset.x + (b.positionOffset.x - a.positionOffset.x) * alpha,
          y: a.positionOffset.y + (b.positionOffset.y - a.positionOffset.y) * alpha,
          z: a.positionOffset.z + (b.positionOffset.z - a.positionOffset.z) * alpha,
        },
      };
    }
  }
  return { rotationDeg: last.rotationDeg, positionOffset: last.positionOffset };
}

function evaluateTrackAt(
  track: BoneAnimationTrack,
  clipTime: number,
  totalSeconds: number,
): { rotationDeg: Vec3; positionOffset: Vec3 } {
  const kf = interpolateKeyframes(track.keyframes, clipTime);
  const t = totalSeconds * track.speed + track.phaseOffsetDeg / 360;
  const wave = Math.sin(t * Math.PI * 2);

  let procRot: Vec3 = { x: 0, y: 0, z: 0 };
  let procPos: Vec3 = { x: 0, y: 0, z: 0 };

  switch (track.preset) {
    case 'STATIC':
      break;
    case 'FLAP_WINGS':
      procRot = axisVec(track.axis, wave * track.amplitudeDeg);
      break;
    case 'SPIN_WHEELS':
      procRot = axisVec(track.axis, (t * 180) % 360);
      break;
    case 'SWORD_SLASH':
      procRot = {
        x: -Math.abs(wave) * track.amplitudeDeg,
        y: Math.cos(t * Math.PI * 2) * (track.amplitudeDeg * 0.25),
        z: wave * 10,
      };
      break;
    case 'PULSE_SPIKES': {
      const pulse = Math.sin(t * Math.PI * 2) * 0.5 + 0.5;
      procPos = { x: 0, y: pulse * 0.04, z: pulse * 0.04 };
      procRot = axisVec(track.axis, pulse * track.amplitudeDeg);
      break;
    }
    case 'SWAY_TAIL_CAPE':
      procRot = {
        x: Math.abs(wave) * (track.amplitudeDeg * 0.5) + 8,
        y: wave * (track.amplitudeDeg * 0.45),
        z: 0,
      };
      break;
    case 'BOB_HOVER':
      procPos = { x: 0, y: wave * 0.06, z: 0 };
      procRot = axisVec(track.axis, wave * (track.amplitudeDeg * 0.35));
      break;
  }

  return {
    rotationDeg: addVec3(kf.rotationDeg, procRot),
    positionOffset: addVec3(kf.positionOffset, procPos),
  };
}

/**
 * Evaluates all bone poses for any of the 3 Animation Modes:
 * - MINECRAFT_DEFAULT
 * - MINECRAFT_EDITED_DEFAULT
 * - CUSTOM
 */
export function evaluateAllBonesForMode(
  bones: Bone[],
  mode: AnimationMode,
  defaultAnim: MinecraftDefaultAnimation,
  editedConfig: EditedDefaultAnimationConfig,
  customClip: CustomAnimationClip,
  phaseSeconds: number,
): Record<string, EvaluatedBonePose> {
  const result: Record<string, EvaluatedBonePose> = {};
  const len = Math.max(customClip.lengthSec, 0.25);
  const tClip = customClip.loop
    ? ((phaseSeconds % len) + len) % len
    : Math.max(0, Math.min(len, phaseSeconds));

  for (const bone of bones) {
    let animRot: Vec3 = { x: 0, y: 0, z: 0 };
    let animPos: Vec3 = { x: 0, y: 0, z: 0 };

    if (mode === 'MINECRAFT_DEFAULT') {
      const ev = evaluateMinecraftDefaultPose(bone, defaultAnim, phaseSeconds);
      animRot = ev.rotationDeg;
      animPos = ev.positionOffset;
    } else if (mode === 'MINECRAFT_EDITED_DEFAULT') {
      const ev = evaluateEditedDefaultPose(bone, editedConfig, phaseSeconds);
      animRot = ev.rotationDeg;
      animPos = ev.positionOffset;
    } else {
      const track =
        customClip.tracks.find((tr) => tr.boneId === bone.id) ??
        (bone.tag !== 'ACCESSORY' && bone.tag !== 'ROOT'
          ? customClip.tracks.find((tr) => tr.boneId === bone.tag)
          : undefined);
      if (track) {
        const ev = evaluateTrackAt(track, tClip, phaseSeconds);
        animRot = ev.rotationDeg;
        animPos = ev.positionOffset;
      }
    }

    result[bone.id] = {
      boneId: bone.id,
      rotationDeg: addVec3(bone.rotationDeg, animRot),
      positionOffset: addVec3(bone.positionOffset, animPos),
    };
  }

  return result;
}

/**
 * Frame-rate-independent exponential damping helper for smooth Studio gliding
 * when AI or the user changes target part/bone transforms.
 */
export function dampNumber(current: number, target: number, lambda: number, dtSec: number): number {
  const alpha = 1 - Math.exp(-Math.max(0.5, lambda) * Math.max(0, Math.min(dtSec, 0.25)));
  return current + (target - current) * alpha;
}

export function dampVec3(current: Vec3, target: Vec3, lambda: number, dtSec: number): Vec3 {
  return {
    x: dampNumber(current.x, target.x, lambda, dtSec),
    y: dampNumber(current.y, target.y, lambda, dtSec),
    z: dampNumber(current.z, target.z, lambda, dtSec),
  };
}

export function dampPartTransform(
  current: PartTransform,
  target: PartTransform,
  lambda: number,
  dtSec: number,
): { next: PartTransform; settled: boolean } {
  const next: PartTransform = {
    position: dampVec3(current.position, target.position, lambda, dtSec),
    rotationDeg: dampVec3(current.rotationDeg, target.rotationDeg, lambda, dtSec),
    scale: dampVec3(current.scale, target.scale, lambda, dtSec),
  };
  const eps = 0.02;
  const posEps = 0.0005;
  const settled =
    Math.abs(next.position.x - target.position.x) < posEps &&
    Math.abs(next.position.y - target.position.y) < posEps &&
    Math.abs(next.position.z - target.position.z) < posEps &&
    Math.abs(next.rotationDeg.x - target.rotationDeg.x) < eps &&
    Math.abs(next.rotationDeg.y - target.rotationDeg.y) < eps &&
    Math.abs(next.rotationDeg.z - target.rotationDeg.z) < eps &&
    Math.abs(next.scale.x - target.scale.x) < posEps &&
    Math.abs(next.scale.y - target.scale.y) < posEps &&
    Math.abs(next.scale.z - target.scale.z) < posEps;

  return { next: settled ? target : next, settled };
}

export function createDefaultEditedAnimConfig(): EditedDefaultAnimationConfig {
  const tags: PartTag[] = ['H', 'T', 'A1', 'A2', 'L1', 'L2'];
  const overrides: Record<string, EditedDefaultAnimationConfig['overrides'][string]> = {};
  for (const t of tags) {
    overrides[t] = {
      targetKey: t,
      enabled: true,
      rotationOffsetDeg: { x: 0, y: 0, z: 0 },
      positionOffset: { x: 0, y: 0, z: 0 },
      amplitudeScale: 1,
      speedScale: 1,
      phaseOffsetDeg: 0,
    };
  }
  return {
    baseAnim: 'WALK',
    globalSpeed: 1,
    overrides,
  };
}
