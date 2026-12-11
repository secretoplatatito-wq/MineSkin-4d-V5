import { useState } from 'react';
import { Eye, EyeOff, Scissors, Sparkles, Split } from 'lucide-react';
import {
  ALL_PART_TAGS,
  PART_TAG_INFO,
  applyTagToPartName,
  buildTagRig,
  parsePartTagFromName,
  runAutoSegmentAndIndependentRig,
  slicePartByPlane,
  splitConnectedIslands,
} from '../core/partTags';
import type { PartTag, RigIndependenceMode, StudioProjectState, Vec3 } from '../core/types';

interface PartsRigPanelProps {
  state: StudioProjectState;
  onUpdateState: (updater: (prev: StudioProjectState) => StudioProjectState) => void;
}

export function PartsRigPanel({ state, onUpdateState }: PartsRigPanelProps) {
  const [renameToTagCode, setRenameToTagCode] = useState(true);
  const [editingPartId, setEditingPartId] = useState<string | null>(null);
  const [nameDraft, setNameDraft] = useState('');
  const [sliceAxis, setSliceAxis] = useState<'x' | 'y' | 'z'>('y');

  const selectedPart =
    state.model.parts.find((p) => p.id === state.selectedPartId) ?? state.model.parts[0] ?? null;

  const setRigMode = (mode: RigIndependenceMode) => {
    onUpdateState((prev) => {
      const { parts, bones } = buildTagRig(prev.model.parts, mode, false);
      return {
        ...prev,
        model: { ...prev.model, rigMode: mode, parts, bones },
      };
    });
  };

  const handleAssignTag = (partId: string, tag: PartTag | null) => {
    onUpdateState((prev) => {
      const updated = prev.model.parts.map((p) => {
        if (p.id !== partId) return p;
        return {
          ...p,
          tag,
          name: renameToTagCode ? applyTagToPartName(p.name, tag, true) : p.name,
        };
      });
      const { parts, bones } = buildTagRig(updated, prev.model.rigMode, false);
      return {
        ...prev,
        model: { ...prev.model, parts, bones },
      };
    });
  };

  const commitRename = (partId: string) => {
    const clean = nameDraft.trim();
    if (!clean) {
      setEditingPartId(null);
      return;
    }
    onUpdateState((prev) => {
      const parsed = parsePartTagFromName(clean);
      const updated = prev.model.parts.map((p) =>
        p.id === partId ? { ...p, name: clean, tag: parsed ?? p.tag } : p,
      );
      const { parts, bones } = buildTagRig(updated, prev.model.rigMode, false);
      return {
        ...prev,
        model: { ...prev.model, parts, bones },
      };
    });
    setEditingPartId(null);
  };

  const handleAutoSegmentModel = () => {
    onUpdateState((prev) => {
      const nextModel = runAutoSegmentAndIndependentRig(prev.model, true);
      return {
        ...prev,
        model: nextModel,
        selectedPartId: nextModel.parts[0]?.id ?? null,
      };
    });
  };

  const handleSplitSelectedIslands = () => {
    if (!selectedPart) return;
    onUpdateState((prev) => {
      const idx = prev.model.parts.findIndex((p) => p.id === selectedPart.id);
      if (idx < 0) return prev;
      const islands = splitConnectedIslands(prev.model.parts[idx]);
      if (islands.length <= 1) return prev;
      const merged = [
        ...prev.model.parts.slice(0, idx),
        ...islands,
        ...prev.model.parts.slice(idx + 1),
      ];
      const { parts, bones } = buildTagRig(merged, prev.model.rigMode, false);
      return {
        ...prev,
        model: { ...prev.model, parts, bones },
        selectedPartId: islands[0].id,
      };
    });
  };

  const handleSliceSelectedCenter = () => {
    if (!selectedPart) return;
    const offset =
      sliceAxis === 'x'
        ? selectedPart.bounds.center.x
        : sliceAxis === 'y'
        ? selectedPart.bounds.center.y
        : selectedPart.bounds.center.z;

    onUpdateState((prev) => {
      const idx = prev.model.parts.findIndex((p) => p.id === selectedPart.id);
      if (idx < 0) return prev;
      const [a, b] = slicePartByPlane(prev.model.parts[idx], sliceAxis, offset);
      if (!a || !b) return prev;
      const nextParts = [
        ...prev.model.parts.slice(0, idx),
        a,
        b,
        ...prev.model.parts.slice(idx + 1),
      ];
      const { parts, bones } = buildTagRig(nextParts, prev.model.rigMode, false);
      return {
        ...prev,
        model: { ...prev.model, parts, bones },
        selectedPartId: a.id,
      };
    });
  };

  const updateSelectedTransform = (
    field: 'position' | 'rotationDeg',
    axis: keyof Vec3,
    value: number,
  ) => {
    if (!selectedPart) return;
    onUpdateState((prev) => ({
      ...prev,
      model: {
        ...prev.model,
        parts: prev.model.parts.map((p) =>
          p.id === selectedPart.id
            ? {
                ...p,
                transform: {
                  ...p.transform,
                  [field]: { ...p.transform[field], [axis]: value },
                },
              }
            : p,
        ),
      },
    }));
  };

  // Count how many parts share each tag (proving multi-part categories like 2x H work cleanly)
  const tagCounts: Record<PartTag, number> = {
    H: 0,
    T: 0,
    A1: 0,
    A2: 0,
    L1: 0,
    L2: 0,
  };
  for (const p of state.model.parts) {
    if (p.tag) tagCounts[p.tag]++;
  }

  return (
    <div className="space-y-4">
      {/* Independent Rig & Auto-Segment Controls */}
      <div className="rounded-lg border border-[#2D324A] bg-[#12141F] p-3 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-sm font-semibold text-[#F1F3FA]">Part Independence & Auto-Segment</h3>
          <span className="text-xs text-[#A4ACC4] font-mono-tabular">
            {state.model.parts.length} parts
          </span>
        </div>

        <div className="grid grid-cols-2 gap-1.5 bg-[#0E1019] p-1 rounded-md border border-[#1F2335]">
          <button
            type="button"
            onClick={() => setRigMode('independent')}
            className={`px-2.5 py-1.5 rounded text-xs font-medium transition-colors whitespace-nowrap ${
              state.model.rigMode === 'independent'
                ? 'bg-[#2D1E54] text-[#F1F3FA]'
                : 'text-[#A4ACC4] hover:text-white'
            }`}
          >
            Independent Limbs
          </button>
          <button
            type="button"
            onClick={() => setRigMode('bedrock_hierarchy')}
            className={`px-2.5 py-1.5 rounded text-xs font-medium transition-colors whitespace-nowrap ${
              state.model.rigMode === 'bedrock_hierarchy'
                ? 'bg-[#2D1E54] text-[#F1F3FA]'
                : 'text-[#A4ACC4] hover:text-white'
            }`}
          >
            Bedrock Hierarchy
          </button>
        </div>

        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={handleAutoSegmentModel}
            className="flex items-center justify-center gap-1.5 px-3 py-2 rounded-md bg-[#9D6CFF] text-[#0B0C12] text-xs font-semibold hover:bg-[#B28BFF] whitespace-nowrap"
          >
            <Sparkles className="w-3.5 h-3.5" />
            Auto-Segment All
          </button>
          <button
            type="button"
            onClick={handleSplitSelectedIslands}
            disabled={!selectedPart}
            className="flex items-center justify-center gap-1.5 px-3 py-2 rounded-md border border-[#2D324A] bg-[#1A1D2D] text-[#F1F3FA] text-xs font-medium hover:bg-[#23273B] disabled:opacity-40 whitespace-nowrap"
          >
            <Split className="w-3.5 h-3.5" />
            Split Islands
          </button>
        </div>

        <div className="flex items-center gap-2 pt-1 border-t border-[#1F2335]">
          <span className="text-xs text-[#A4ACC4] whitespace-nowrap">Plane Slice:</span>
          {(['x', 'y', 'z'] as const).map((ax) => (
            <button
              key={ax}
              type="button"
              onClick={() => setSliceAxis(ax)}
              className={`px-2 py-1 text-xs font-mono-tabular rounded ${
                sliceAxis === ax
                  ? 'bg-[#10344A] text-[#38BDF8]'
                  : 'bg-[#0E1019] text-[#A4ACC4] hover:text-white'
              }`}
            >
              {ax.toUpperCase()}
            </button>
          ))}
          <button
            type="button"
            onClick={handleSliceSelectedCenter}
            disabled={!selectedPart}
            className="ml-auto flex items-center gap-1 px-2.5 py-1 rounded border border-[#2D324A] bg-[#1A1D2D] text-xs text-[#F1F3FA] hover:bg-[#23273B] disabled:opacity-40 whitespace-nowrap"
          >
            <Scissors className="w-3 h-3" />
            Cut Center
          </button>
        </div>
      </div>

      {/* Part-Tag Category Legend (L1, L2, T, H, A1, A2) */}
      <div className="rounded-lg border border-[#2D324A] bg-[#12141F] p-3 space-y-2">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-sm font-semibold text-[#F1F3FA]">Part-Tag Categories</h3>
          <label className="flex items-center gap-1.5 text-xs text-[#A4ACC4] cursor-pointer">
            <input
              type="checkbox"
              checked={renameToTagCode}
              onChange={(e) => setRenameToTagCode(e.target.checked)}
              className="accent-[#9D6CFF]"
            />
            Rename to code on click
          </label>
        </div>
        <div className="grid grid-cols-2 gap-2 text-xs">
          {ALL_PART_TAGS.map((tag) => {
            const meta = PART_TAG_INFO[tag];
            return (
              <div
                key={tag}
                className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded bg-[#0E1019] border border-[#1F2335]"
              >
                <span
                  className="font-mono-tabular font-semibold whitespace-nowrap"
                  style={{ color: meta.colorHex }}
                >
                  {tag} · {meta.label}
                </span>
                <span className="font-mono-tabular text-[#A4ACC4] whitespace-nowrap">
                  {tagCounts[tag]}
                </span>
              </div>
            );
          })}
        </div>
      </div>

      {/* Parts Outliner with Instant Tagging & Rename */}
      <div className="space-y-2">
        <h3 className="text-xs font-semibold text-[#A4ACC4]">Mesh Parts (Multi-Part Tagging Supported)</h3>
        <div className="space-y-1.5 max-h-[260px] overflow-y-auto pr-1">
          {state.model.parts.map((part) => {
            const isSel = part.id === selectedPart?.id;
            const isEditing = editingPartId === part.id;
            const tagColor = part.tag ? PART_TAG_INFO[part.tag].colorHex : '#A4ACC4';

            return (
              <div
                key={part.id}
                onClick={() => onUpdateState((prev) => ({ ...prev, selectedPartId: part.id }))}
                className={`rounded-lg border p-2.5 cursor-pointer transition-colors ${
                  isSel
                    ? 'border-[#9D6CFF] bg-[#2D1E54]/35'
                    : 'border-[#1F2335] bg-[#12141F] hover:border-[#2D324A]'
                }`}
              >
                <div className="flex items-center gap-2">
                  <span
                    className="w-2.5 h-2.5 rounded-sm shrink-0"
                    style={{ backgroundColor: tagColor }}
                  />
                  {isEditing ? (
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        commitRename(part.id);
                      }}
                      className="flex-1 flex items-center gap-1"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <input
                        type="text"
                        value={nameDraft}
                        onChange={(e) => setNameDraft(e.target.value)}
                        onBlur={() => commitRename(part.id)}
                        autoFocus
                        aria-label={`Rename ${part.name}`}
                        className="w-full px-2 py-0.5 text-xs font-mono-tabular rounded bg-[#0B0C12] border border-[#9D6CFF] text-white outline-none"
                      />
                    </form>
                  ) : (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setEditingPartId(part.id);
                        setNameDraft(part.name);
                      }}
                      className="flex-1 text-left text-xs font-medium text-[#F1F3FA] truncate hover:underline"
                      title="Click to rename (e.g. L1, L2, T, H, A1, A2)"
                    >
                      {part.name}
                    </button>
                  )}

                  <span className="text-[11px] font-mono-tabular text-[#A4ACC4] whitespace-nowrap">
                    {part.tag ? `${part.tag} (${PART_TAG_INFO[part.tag].label})` : 'Untagged'}
                  </span>

                  <button
                    type="button"
                    aria-label={part.visible ? `Hide ${part.name}` : `Show ${part.name}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      onUpdateState((prev) => ({
                        ...prev,
                        model: {
                          ...prev.model,
                          parts: prev.model.parts.map((p) =>
                            p.id === part.id ? { ...p, visible: !p.visible } : p,
                          ),
                        },
                      }));
                    }}
                    className="p-1 rounded text-[#A4ACC4] hover:text-white hover:bg-[#1A1D2D]"
                  >
                    {part.visible ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
                  </button>
                </div>

                {/* Quick L1/L2/T/H/A1/A2 Tag Selector Buttons */}
                <div
                  className="mt-2 flex flex-wrap items-center gap-1"
                  onClick={(e) => e.stopPropagation()}
                >
                  {ALL_PART_TAGS.map((tag) => {
                    const active = part.tag === tag;
                    const meta = PART_TAG_INFO[tag];
                    return (
                      <button
                        key={tag}
                        type="button"
                        onClick={() => handleAssignTag(part.id, tag)}
                        aria-label={`Categorize ${part.name} as ${tag}`}
                        className={`px-2 py-0.5 rounded text-[11px] font-mono-tabular font-semibold transition-colors ${
                          active
                            ? 'text-[#0B0C12]'
                            : 'bg-[#0E1019] text-[#A4ACC4] border border-[#1F2335] hover:text-white'
                        }`}
                        style={active ? { backgroundColor: meta.colorHex } : undefined}
                      >
                        {tag}
                      </button>
                    );
                  })}
                  {part.tag && (
                    <button
                      type="button"
                      onClick={() => handleAssignTag(part.id, null)}
                      className="px-1.5 py-0.5 rounded text-[11px] text-[#A4ACC4] hover:text-white"
                    >
                      Clear
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Selected Part Transform Controls (smoothly glides in Studio) */}
      {selectedPart && (
        <div className="rounded-lg border border-[#2D324A] bg-[#12141F] p-3 space-y-2.5">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-semibold text-[#F1F3FA]">
              Transform · {selectedPart.name}
            </h3>
            <button
              type="button"
              onClick={() =>
                onUpdateState((prev) => ({
                  ...prev,
                  model: {
                    ...prev.model,
                    parts: prev.model.parts.map((p) =>
                      p.id === selectedPart.id
                        ? {
                            ...p,
                            transform: {
                              position: { x: 0, y: 0, z: 0 },
                              rotationDeg: { x: 0, y: 0, z: 0 },
                              scale: { x: 1, y: 1, z: 1 },
                            },
                          }
                        : p,
                    ),
                  },
                }))
              }
              className="text-xs text-[#38BDF8] hover:underline"
            >
              Reset Part
            </button>
          </div>

          {(['x', 'y', 'z'] as const).map((axis) => (
            <div key={`rot_${axis}`} className="flex items-center gap-2 text-xs">
              <span className="w-14 font-mono-tabular text-[#A4ACC4]">
                Rot {axis.toUpperCase()}
              </span>
              <input
                type="range"
                min={-180}
                max={180}
                step={1}
                value={selectedPart.transform.rotationDeg[axis]}
                onChange={(e) =>
                  updateSelectedTransform('rotationDeg', axis, Number(e.target.value))
                }
                className="flex-1 accent-[#9D6CFF]"
              />
              <span className="w-11 text-right font-mono-tabular text-[#F1F3FA]">
                {Math.round(selectedPart.transform.rotationDeg[axis])}°
              </span>
            </div>
          ))}

          {(['x', 'y', 'z'] as const).map((axis) => (
            <div key={`pos_${axis}`} className="flex items-center gap-2 text-xs">
              <span className="w-14 font-mono-tabular text-[#A4ACC4]">
                Pos {axis.toUpperCase()}
              </span>
              <input
                type="range"
                min={-1}
                max={1}
                step={0.02}
                value={selectedPart.transform.position[axis]}
                onChange={(e) =>
                  updateSelectedTransform('position', axis, Number(e.target.value))
                }
                className="flex-1 accent-[#38BDF8]"
              />
              <span className="w-11 text-right font-mono-tabular text-[#F1F3FA]">
                {selectedPart.transform.position[axis].toFixed(2)}
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
