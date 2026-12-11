export interface Vec2 {
  u: number;
  v: number;
}

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export interface BoundingBox {
  min: Vec3;
  max: Vec3;
  center: Vec3;
  size: Vec3;
}

/**
 * Explicit MineSkin 4D part categorization codes:
 * - L1: Leg Left
 * - L2: Leg Right
 * - T:  Torso
 * - H:  Head
 * - A1: Arm Left
 * - A2: Arm Right
 */
export type PartTag = 'L1' | 'L2' | 'T' | 'H' | 'A1' | 'A2';

export const ALL_PART_TAGS: readonly PartTag[] = ['H', 'T', 'A1', 'A2', 'L1', 'L2'] as const;

export type BedrockBoneType =
  | 'root'
  | 'body'
  | 'head'
  | 'leftArm'
  | 'rightArm'
  | 'leftLeg'
  | 'rightLeg'
  | 'accessory';

export type RigIndependenceMode = 'independent' | 'bedrock_hierarchy';

export interface PartTransform {
  position: Vec3;
  rotationDeg: Vec3;
  scale: Vec3;
}

export interface MeshPart {
  id: string;
  name: string;
  tag: PartTag | null;
  /** Flat XYZ vertex positions [x0,y0,z0, ...] */
  positions: number[];
  /** Flat XYZ normals [nx0,ny0,nz0, ...] */
  normals: number[];
  /** Flat UV coords [u0,v0, ...] */
  uvs: number[];
  /** Triangle index buffer */
  indices: number[];
  colorHex: string;
  textureDataUrl?: string;
  visible: boolean;
  assignedBoneId: string | null;
  sourceNodeName?: string;
  /** Local transform applied to this part (smoothly interpolated in studio, instant for AI) */
  transform: PartTransform;
  bounds: BoundingBox;
}

export interface Bone {
  id: string;
  name: string;
  tag: PartTag | 'ROOT' | 'ACCESSORY';
  parentId: string | null;
  pivot: Vec3;
  rotationDeg: Vec3;
  positionOffset: Vec3;
  bedrockType: BedrockBoneType;
}

export type AnimationMode =
  | 'MINECRAFT_DEFAULT'
  | 'MINECRAFT_EDITED_DEFAULT'
  | 'CUSTOM';

export type MinecraftDefaultAnimation =
  | 'REST'
  | 'IDLE'
  | 'WALK'
  | 'RUN'
  | 'JUMP'
  | 'ARM_SWING'
  | 'SNEAK'
  | 'FLY_GLIDE';

export type Axis3D = 'X' | 'Y' | 'Z';

export type MotionPreset =
  | 'STATIC'
  | 'FLAP_WINGS'
  | 'SPIN_WHEELS'
  | 'SWORD_SLASH'
  | 'PULSE_SPIKES'
  | 'SWAY_TAIL_CAPE'
  | 'BOB_HOVER';

export interface DefaultAnimOverride {
  /** Tag ('H','T','A1','A2','L1','L2') or boneId */
  targetKey: string;
  enabled: boolean;
  rotationOffsetDeg: Vec3;
  positionOffset: Vec3;
  amplitudeScale: number;
  speedScale: number;
  phaseOffsetDeg: number;
}

export interface EditedDefaultAnimationConfig {
  baseAnim: MinecraftDefaultAnimation;
  globalSpeed: number;
  overrides: Record<string, DefaultAnimOverride>;
}

export interface BoneKeyframe {
  timeSec: number;
  rotationDeg: Vec3;
  positionOffset: Vec3;
}

export interface BoneAnimationTrack {
  /** Bone id or PartTag key */
  boneId: string;
  preset: MotionPreset;
  axis: Axis3D;
  speed: number;
  amplitudeDeg: number;
  phaseOffsetDeg: number;
  keyframes: BoneKeyframe[];
}

export interface CustomAnimationClip {
  id: string;
  name: string;
  lengthSec: number;
  loop: boolean;
  tracks: BoneAnimationTrack[];
}

export type SourceFormat =
  | 'TEMPLATE'
  | 'OBJ'
  | 'GLB'
  | 'BLOCKBENCH'
  | 'BEDROCK_GEO'
  | 'IMAGE'
  | 'ARCHIVE';

export interface TextureAsset {
  id: string;
  name: string;
  width: number;
  height: number;
  rgba: Uint8Array;
  dataUrl: string;
  hasTransparency: boolean;
}

export type ConversionPreset = 'STANDARD_3D' | 'ENHANCED_4D' | 'ADVANCED_8D' | 'CUSTOM';

export interface ConversionProfile {
  preset: ConversionPreset;
  voxelResolutionPerUnit: number; // 4..20 voxels/m
  textureResolution: 64 | 128 | 256;
  colorQuantizeStep: number;
  greedyCubeMerge: boolean;
  preserveSourceCuboids: boolean;
}

export type ExportRoute =
  | 'SKIN_PACK_4D'
  | 'EXPERIMENTAL_PLAYER_RP'
  | 'FULL_ADDON'
  | 'STANDARD_SKIN_PACK'
  | 'SOURCE_ZIP';

export interface ModelAsset {
  id: string;
  name: string;
  sourceFormat: SourceFormat;
  parts: MeshPart[];
  bones: Bone[];
  rigMode: RigIndependenceMode;
  textureWidth?: number;
  textureHeight?: number;
  primaryTexture?: TextureAsset | null;
}

export interface StudioProjectState {
  model: ModelAsset;
  selectedPartId: string | null;
  animationMode: AnimationMode;
  defaultMinecraftAnim: MinecraftDefaultAnimation;
  editedDefaultAnim: EditedDefaultAnimationConfig;
  customAnimation: CustomAnimationClip;
  playbackPlaying: boolean;
  playbackSpeed: number;
  manualTimeSec: number | null;
  glideSmoothness: number; // higher = faster glide, e.g. 6..20
  conversionProfile: ConversionProfile;
  targetBedrockVersion: string;
}

export interface EvaluatedBonePose {
  boneId: string;
  rotationDeg: Vec3;
  positionOffset: Vec3;
}

export type AiProviderKind =
  | 'aistudio'
  | 'gemini'
  | 'claude'
  | 'chatgpt'
  | 'mcp'
  | 'ollama'
  | 'deepseek'
  | 'openrouter'
  | 'groq'
  | 'custom';

export interface AiDetectionResult {
  provider: AiProviderKind;
  label: string;
  protocol: 'gemini-sdk' | 'anthropic-messages' | 'openai-chat' | 'mcp-jsonrpc';
  confidence: 'high' | 'medium' | 'fallback';
  reason: string;
  defaultEndpoint: string;
  defaultModel: string;
  supportsDirectExecution: boolean;
}

export interface AiToolAction {
  type:
    | 'TAG_PART'
    | 'RENAME_PART'
    | 'SET_PART_TRANSFORM'
    | 'SET_BONE_POSE'
    | 'SET_BONE_PIVOT'
    | 'AUTO_SEGMENT'
    | 'SET_RIG_MODE'
    | 'SET_ANIMATION_MODE'
    | 'SET_DEFAULT_ANIM'
    | 'EDIT_DEFAULT_ANIM_OVERRIDE'
    | 'UPSERT_CUSTOM_TRACK'
    | 'SET_PLAYBACK'
    | 'RESET_POSES';
  payload: Record<string, unknown>;
}

export interface AiExecutionLog {
  id: string;
  timestamp: string;
  provider: AiProviderKind;
  prompt: string;
  summary: string;
  actions: AiToolAction[];
  instantSvg: string;
}
