import { useState } from 'react';
import { RotateCcw, Plus, Trash2 } from 'lucide-react';
import { ALL_PART_TAGS, PART_TAG_INFO } from '../core/partTags';
import type {
  AnimationMode,
  Axis3D,
  BoneAnimationTrack,
  MinecraftDefaultAnimation,
  MotionPreset,
  PartTag,
  StudioProjectState,
  Vec3,
} from '../core/types';

interface AnimationPanelProps {
  state: StudioProjectState;
  onUpdateState: (updater: (prev: StudioProjectState) => StudioProjectState) => void;
}

const DEFAULT_ANIMS: Array<{ id: MinecraftDefaultAnimation; label: string }> = [
  { id: 'REST', label: 'Rest Pose' },
  { id: 'IDLE', label: 'Idle Breathe' },
  { id: 'WALK', label: 'Walk' },
  { id: 'RUN', label: 'Run' },
  { id: 'JUMP', label: 'Jump' },
  { id: 'ARM_SWING', label: 'Attack Swing' },
  { id: 'SNEAK', label: 'Sneak' },
  { id: 'FLY_GLIDE', label: 'Fly Glide' },
];

const MOTION_PRESETS: Array<{ id: MotionPreset; label: string }> = [
  { id: 'STATIC', label: 'Keyframes Only' },
  { id: 'FLAP_WINGS', label: 'Flap / Wave' },
  { id: 'SPIN_WHEELS', label: 'Spin 360°' },
  { id: 'SWORD_SLASH', label: 'Slash Arc' },
  { id: 'PULSE_SPIKES', label: 'Pulse Flare' },
  { id: 'SWAY_TAIL_CAPE', label: 'Sway Flow' },
  { id: 'BOB_HOVER', label: 'Hover Bob' },
];

export function AnimationPanel({ state, onUpdateState }: AnimationPanelProps) {
  const [editedTag, setEditedTag] = useState<PartTag>('A1');
  const [customTag, setCustomTag] = useState<PartTag>('A2');
  const [keyTime, setKeyTime] = useState(0.5);

  const setAnimationMode = (mode: AnimationMode) => {
    onUpdateState((prev) => ({ ...prev, animationMode: mode }));
  };

  const activeOverride = state.editedDefaultAnim.overrides[editedTag] ?? {
    targetKey: editedTag,
    enabled: true,
    rotationOffsetDeg: { x: 0, y: 0, z: 0 },
    positionOffset: { x: 0, y: 0, z: 0 },
    amplitudeScale: 1,
    speedScale: 1,
    phaseOffsetDeg: 0,
  };

  const updateOverride = (
    patch: Partial<typeof activeOverride>,
    rotPatch?: Partial<Vec3>,
    posPatch?: Partial<Vec3>,
  ) => {
    onUpdateState((prev) => {
      const cur = prev.editedDefaultAnim.overrides[editedTag] ?? activeOverride;
      return {
        ...prev,
        animationMode: 'MINECRAFT_EDITED_DEFAULT',
        editedDefaultAnim: {
          ...prev.editedDefaultAnim,
          overrides: {
            ...prev.editedDefaultAnim.overrides,
            [editedTag]: {
              ...cur,
              ...patch,
              rotationOffsetDeg: rotPatch
                ? { ...cur.rotationOffsetDeg, ...rotPatch }
                : cur.rotationOffsetDeg,
              positionOffset: posPatch
                ? { ...cur.positionOffset, ...posPatch }
                : cur.positionOffset,
            },
          },
        },
      };
    });
  };

  const resetTagOverride = () => {
    updateOverride(
      { enabled: true, amplitudeScale: 1, speedScale: 1, phaseOffsetDeg: 0 },
      { x: 0, y: 0, z: 0 },
      { x: 0, y: 0, z: 0 },
    );
  };

  const customBoneId = `bone_${customTag}`;
  const currentCustomTrack: BoneAnimationTrack = state.customAnimation.tracks.find(
    (t) => t.boneId === customBoneId || t.boneId === customTag,
  ) ?? {
    boneId: customBoneId,
    preset: 'STATIC',
    axis: 'X',
    speed: 1.0,
    amplitudeDeg: 35,
    phaseOffsetDeg: 0,
    keyframes: [],
  };

  const upsertCustomTrack = (patch: Partial<BoneAnimationTrack>) => {
    onUpdateState((prev) => {
      const idx = prev.customAnimation.tracks.findIndex(
        (t) => t.boneId === customBoneId || t.boneId === customTag,
      );
      const nextTrack: BoneAnimationTrack = {
        ...currentCustomTrack,
        ...patch,
        boneId: customBoneId,
      };
      const tracks =
        idx >= 0
          ? prev.customAnimation.tracks.map((t, i) => (i === idx ? nextTrack : t))
          : [...prev.customAnimation.tracks, nextTrack];
      return {
        ...prev,
        animationMode: 'CUSTOM',
        customAnimation: { ...prev.customAnimation, tracks },
      };
    });
  };

  const addKeyframeAtTime = (rotDeg: Vec3) => {
    const clean = [
      ...currentCustomTrack.keyframes.filter((k) => Math.abs(k.timeSec - keyTime) > 0.05),
      {
        timeSec: Number(keyTime.toFixed(2)),
        rotationDeg: rotDeg,
        positionOffset: { x: 0, y: 0, z: 0 },
      },
    ].sort((a, b) => a.timeSec - b.timeSec);
    upsertCustomTrack({ keyframes: clean });
  };

  return (
    <div className="space-y-4">
      {/* 3 Animation Modes Switcher */}
      <div className="rounded-lg border border-[#2D324A] bg-[#12141F] p-3 space-y-3">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-semibold text-[#F1F3FA]">Animation Mode (3 Modes)</h3>
          <span className="text-xs text-[#A4ACC4] font-mono-tabular">
            {state.playbackSpeed.toFixed(1)}x
          </span>
        </div>

        <div className="grid grid-cols-1 gap-1.5 bg-[#0E1019] p-1 rounded-md border border-[#1F2335]">
          <button
            type="button"
            onClick={() => setAnimationMode('MINECRAFT_DEFAULT')}
            className={`px-3 py-2 rounded text-left text-xs font-semibold transition-colors ${
              state.animationMode === 'MINECRAFT_DEFAULT'
                ? 'bg-[#2D1E54] text-white'
                : 'text-[#A4ACC4] hover:text-white'
            }`}
          >
            1. Minecraft Animation (Default)
          </button>
          <button
            type="button"
            onClick={() => setAnimationMode('MINECRAFT_EDITED_DEFAULT')}
            className={`px-3 py-2 rounded text-left text-xs font-semibold transition-colors ${
              state.animationMode === 'MINECRAFT_EDITED_DEFAULT'
                ? 'bg-[#10344A] text-[#38BDF8]'
                : 'text-[#A4ACC4] hover:text-white'
            }`}
          >
            2. Edited Default Minecraft Animation
          </button>
          <button
            type="button"
            onClick={() => setAnimationMode('CUSTOM')}
            className={`px-3 py-2 rounded text-left text-xs font-semibold transition-colors ${
              state.animationMode === 'CUSTOM'
                ? 'bg-[#1D3311] text-[#A3E635]'
                : 'text-[#A4ACC4] hover:text-white'
            }`}
          >
            3. Custom Animation
          </button>
        </div>

        {/* Speed & Timeline Scrubber */}
        <div className="space-y-2 pt-1 border-t border-[#1F2335]">
          <div className="flex items-center gap-2 text-xs">
            <span className="w-20 text-[#A4ACC4]">Speed</span>
            <input
              type="range"
              min={0.2}
              max={2.5}
              step={0.1}
              value={state.playbackSpeed}
              onChange={(e) =>
                onUpdateState((prev) => ({
                  ...prev,
                  playbackSpeed: Number(e.target.value),
                }))
              }
              className="flex-1 accent-[#9D6CFF]"
            />
            <span className="w-10 text-right font-mono-tabular">
              {state.playbackSpeed.toFixed(1)}x
            </span>
          </div>

          <div className="flex items-center gap-2 text-xs">
            <span className="w-20 text-[#A4ACC4]">Scrub</span>
            <input
              type="range"
              min={0}
              max={state.customAnimation.lengthSec}
              step={0.05}
              value={state.manualTimeSec ?? 0}
              onChange={(e) => {
                const t = Number(e.target.value);
                setKeyTime(t);
                onUpdateState((prev) => ({
                  ...prev,
                  playbackPlaying: false,
                  manualTimeSec: t,
                }));
              }}
              className="flex-1 accent-[#38BDF8]"
            />
            {state.manualTimeSec !== null ? (
              <button
                type="button"
                onClick={() =>
                  onUpdateState((prev) => ({
                    ...prev,
                    manualTimeSec: null,
                    playbackPlaying: true,
                  }))
                }
                className="text-xs text-[#38BDF8] hover:underline whitespace-nowrap"
              >
                Live
              </button>
            ) : (
              <span className="w-10 text-right font-mono-tabular text-[#A4ACC4]">Loop</span>
            )}
          </div>
        </div>
      </div>

      {/* MODE 1: MINECRAFT ANIMATION */}
      {state.animationMode === 'MINECRAFT_DEFAULT' && (
        <div className="rounded-lg border border-[#2D324A] bg-[#12141F] p-3 space-y-2.5">
          <h3 className="text-xs font-semibold text-[#F1F3FA]">
            Standard Minecraft Presets
          </h3>
          <div className="grid grid-cols-2 gap-1.5">
            {DEFAULT_ANIMS.map((a) => (
              <button
                key={a.id}
                type="button"
                onClick={() =>
                  onUpdateState((prev) => ({ ...prev, defaultMinecraftAnim: a.id }))
                }
                className={`px-2.5 py-2 rounded text-xs font-medium text-left transition-colors ${
                  state.defaultMinecraftAnim === a.id
                    ? 'bg-[#9D6CFF] text-[#0B0C12] font-semibold'
                    : 'bg-[#0E1019] text-[#A4ACC4] border border-[#1F2335] hover:text-white'
                }`}
              >
                {a.label}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* MODE 2: EDITED DEFAULT MINECRAFT ANIMATION */}
      {state.animationMode === 'MINECRAFT_EDITED_DEFAULT' && (
        <div className="rounded-lg border border-[#38BDF8]/40 bg-[#12141F] p-3 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-xs font-semibold text-[#38BDF8]">
              Customize Default Minecraft Animation
            </h3>
            <button
              type="button"
              onClick={resetTagOverride}
              className="flex items-center gap-1 text-xs text-[#A4ACC4] hover:text-white"
            >
              <RotateCcw className="w-3 h-3" />
              Reset {editedTag}
            </button>
          </div>

          <div className="space-y-1.5">
            <label className="text-xs text-[#A4ACC4]">Base Minecraft Motion</label>
            <div className="grid grid-cols-4 gap-1">
              {DEFAULT_ANIMS.map((a) => (
                <button
                  key={a.id}
                  type="button"
                  onClick={() =>
                    onUpdateState((prev) => ({
                      ...prev,
                      editedDefaultAnim: { ...prev.editedDefaultAnim, baseAnim: a.id },
                    }))
                  }
                  className={`px-2 py-1.5 rounded text-[11px] font-medium truncate ${
                    state.editedDefaultAnim.baseAnim === a.id
                      ? 'bg-[#38BDF8] text-[#0B0C12] font-semibold'
                      : 'bg-[#0E1019] text-[#A4ACC4] border border-[#1F2335] hover:text-white'
                  }`}
                >
                  {a.label.split(' ')[0]}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-1.5">
            <label className="text-xs text-[#A4ACC4]">Target Part / Tag Override</label>
            <div className="grid grid-cols-6 gap-1">
              {ALL_PART_TAGS.map((tag) => (
                <button
                  key={tag}
                  type="button"
                  onClick={() => setEditedTag(tag)}
                  className={`py-1.5 rounded text-xs font-mono-tabular font-semibold ${
                    editedTag === tag
                      ? 'text-[#0B0C12]'
                      : 'bg-[#0E1019] text-[#A4ACC4] border border-[#1F2335] hover:text-white'
                  }`}
                  style={
                    editedTag === tag
                      ? { backgroundColor: PART_TAG_INFO[tag].colorHex }
                      : undefined
                  }
                >
                  {tag}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-2 pt-1 border-t border-[#1F2335] text-xs">
            <div className="flex items-center gap-2">
              <span className="w-24 text-[#A4ACC4]">Swing Scale</span>
              <input
                type="range"
                min={0}
                max={2.5}
                step={0.05}
                value={activeOverride.amplitudeScale}
                onChange={(e) =>
                  updateOverride({ amplitudeScale: Number(e.target.value) })
                }
                className="flex-1 accent-[#38BDF8]"
              />
              <span className="w-12 text-right font-mono-tabular">
                {Math.round(activeOverride.amplitudeScale * 100)}%
              </span>
            </div>

            <div className="flex items-center gap-2">
              <span className="w-24 text-[#A4ACC4]">Limb Speed</span>
              <input
                type="range"
                min={0.2}
                max={2.5}
                step={0.05}
                value={activeOverride.speedScale}
                onChange={(e) => updateOverride({ speedScale: Number(e.target.value) })}
                className="flex-1 accent-[#38BDF8]"
              />
              <span className="w-12 text-right font-mono-tabular">
                {activeOverride.speedScale.toFixed(2)}x
              </span>
            </div>

            <div className="flex items-center gap-2">
              <span className="w-24 text-[#A4ACC4]">Phase Offset</span>
              <input
                type="range"
                min={-180}
                max={180}
                step={5}
                value={activeOverride.phaseOffsetDeg}
                onChange={(e) =>
                  updateOverride({ phaseOffsetDeg: Number(e.target.value) })
                }
                className="flex-1 accent-[#38BDF8]"
              />
              <span className="w-12 text-right font-mono-tabular">
                {Math.round(activeOverride.phaseOffsetDeg)}°
              </span>
            </div>

            {(['x', 'y', 'z'] as const).map((axis) => (
              <div key={`ed_rot_${axis}`} className="flex items-center gap-2">
                <span className="w-24 text-[#A4ACC4]">
                  Offset Rot {axis.toUpperCase()}
                </span>
                <input
                  type="range"
                  min={-180}
                  max={180}
                  step={1}
                  value={activeOverride.rotationOffsetDeg[axis]}
                  onChange={(e) =>
                    updateOverride({}, { [axis]: Number(e.target.value) })
                  }
                  className="flex-1 accent-[#9D6CFF]"
                />
                <span className="w-12 text-right font-mono-tabular">
                  {Math.round(activeOverride.rotationOffsetDeg[axis])}°
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* MODE 3: CUSTOM ANIMATION */}
      {state.animationMode === 'CUSTOM' && (
        <div className="rounded-lg border border-[#A3E635]/40 bg-[#12141F] p-3 space-y-3">
          <h3 className="text-xs font-semibold text-[#A3E635]">
            Custom 4D Track & Keyframe Builder
          </h3>

          <div className="grid grid-cols-6 gap-1">
            {ALL_PART_TAGS.map((tag) => (
              <button
                key={tag}
                type="button"
                onClick={() => setCustomTag(tag)}
                className={`py-1.5 rounded text-xs font-mono-tabular font-semibold ${
                  customTag === tag
                    ? 'text-[#0B0C12]'
                    : 'bg-[#0E1019] text-[#A4ACC4] border border-[#1F2335] hover:text-white'
                }`}
                style={
                  customTag === tag
                    ? { backgroundColor: PART_TAG_INFO[tag].colorHex }
                    : undefined
                }
              >
                {tag}
              </button>
            ))}
          </div>

          <div className="grid grid-cols-2 gap-1.5">
            {MOTION_PRESETS.map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => upsertCustomTrack({ preset: p.id })}
                className={`px-2 py-1.5 rounded text-xs font-medium text-left ${
                  currentCustomTrack.preset === p.id
                    ? 'bg-[#A3E635] text-[#0B0C12] font-semibold'
                    : 'bg-[#0E1019] text-[#A4ACC4] border border-[#1F2335] hover:text-white'
                }`}
              >
                {p.label}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-1.5 text-xs">
            <span className="text-[#A4ACC4]">Axis:</span>
            {(['X', 'Y', 'Z'] as Axis3D[]).map((ax) => (
              <button
                key={ax}
                type="button"
                onClick={() => upsertCustomTrack({ axis: ax })}
                className={`px-2.5 py-1 rounded font-mono-tabular ${
                  currentCustomTrack.axis === ax
                    ? 'bg-[#2D1E54] text-white'
                    : 'bg-[#0E1019] text-[#A4ACC4]'
                }`}
              >
                {ax}
              </button>
            ))}
          </div>

          <div className="space-y-2 text-xs">
            <div className="flex items-center gap-2">
              <span className="w-20 text-[#A4ACC4]">Amplitude</span>
              <input
                type="range"
                min={0}
                max={180}
                step={1}
                value={currentCustomTrack.amplitudeDeg}
                onChange={(e) =>
                  upsertCustomTrack({ amplitudeDeg: Number(e.target.value) })
                }
                className="flex-1 accent-[#A3E635]"
              />
              <span className="w-10 text-right font-mono-tabular">
                {Math.round(currentCustomTrack.amplitudeDeg)}°
              </span>
            </div>

            <div className="flex items-center gap-2">
              <span className="w-20 text-[#A4ACC4]">Track Speed</span>
              <input
                type="range"
                min={0.2}
                max={3.0}
                step={0.1}
                value={currentCustomTrack.speed}
                onChange={(e) =>
                  upsertCustomTrack({ speed: Number(e.target.value) })
                }
                className="flex-1 accent-[#A3E635]"
              />
              <span className="w-10 text-right font-mono-tabular">
                {currentCustomTrack.speed.toFixed(1)}x
              </span>
            </div>
          </div>

          <div className="pt-2 border-t border-[#1F2335] space-y-2">
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="text-[#A4ACC4] font-mono-tabular">
                Keyframes @ {keyTime.toFixed(2)}s ({currentCustomTrack.keyframes.length})
              </span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() =>
                    addKeyframeAtTime({
                      x: currentCustomTrack.amplitudeDeg,
                      y: 0,
                      z: 0,
                    })
                  }
                  className="flex items-center gap-1 px-2 py-1 rounded bg-[#1A1D2D] border border-[#2D324A] text-white hover:bg-[#23273B]"
                >
                  <Plus className="w-3 h-3" />
                  Add Key
                </button>
                {currentCustomTrack.keyframes.length > 0 && (
                  <button
                    type="button"
                    onClick={() => upsertCustomTrack({ keyframes: [] })}
                    aria-label="Clear keyframes"
                    className="p-1 rounded text-[#FB7185] hover:bg-[#44141F]"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
