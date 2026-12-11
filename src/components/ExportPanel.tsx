import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  FileCode2,
  Image as ImageIcon,
  ShieldCheck,
} from 'lucide-react';
import {
  createConversionProfile,
} from '../core/bedrockConverter';
import {
  buildBedrockAnimationJson,
  buildBedrockGeometryBundle,
  buildMcpackBlob,
  getExportFileExtension,
} from '../core/bedrockExporter';
import { assessBedrockCompatibility } from '../core/compatibility';
import type {
  ConversionPreset,
  ExportRoute,
  StudioProjectState,
} from '../core/types';

interface ExportPanelProps {
  state: StudioProjectState;
  onUpdateState: (updater: (prev: StudioProjectState) => StudioProjectState) => void;
}

const ROUTES: Array<{ id: ExportRoute; title: string; subtitle: string }> = [
  {
    id: 'SKIN_PACK_4D',
    title: '4D Skin Pack (.mcpack)',
    subtitle: 'Dressing Room Skins4D format (skins.json + root geometry.json + PNG)',
  },
  {
    id: 'EXPERIMENTAL_PLAYER_RP',
    title: 'Player RP (.mcpack)',
    subtitle: 'player.entity.json override with active 3D/4D bone animations',
  },
  {
    id: 'FULL_ADDON',
    title: 'Full Combo (.mcaddon)',
    subtitle: 'Bundles both 4D Skin Pack & Player Resource Pack together',
  },
  {
    id: 'STANDARD_SKIN_PACK',
    title: 'Classic 64x64 (.mcpack)',
    subtitle: 'Standard geometry.humanoid.custom skin for all servers',
  },
  {
    id: 'SOURCE_ZIP',
    title: 'Source Backup (.zip)',
    subtitle: 'All .geo.json, .animation.json, atlas PNG & 64x64 skin PNG',
  },
];

const PRESETS: Array<{ id: ConversionPreset; label: string }> = [
  { id: 'STANDARD_3D', label: '3D (8/m)' },
  { id: 'ENHANCED_4D', label: '4D (12/m)' },
  { id: 'ADVANCED_8D', label: '8D (16/m)' },
  { id: 'CUSTOM', label: 'Custom' },
];

export function ExportPanel({ state, onUpdateState }: ExportPanelProps) {
  const [route, setRoute] = useState<ExportRoute>('SKIN_PACK_4D');
  const [exporting, setExporting] = useState(false);
  const [previewTab, setPreviewTab] = useState<'geo' | 'anim'>('geo');

  const geoBundle = useMemo(() => buildBedrockGeometryBundle(state), [state]);
  const animJson = useMemo(() => buildBedrockAnimationJson(state), [state]);
  const compat = useMemo(
    () => assessBedrockCompatibility(state.targetBedrockVersion, route),
    [state.targetBedrockVersion, route],
  );

  const untaggedParts = state.model.parts.filter((p) => p.visible && !p.tag);

  const triggerDownload = (blob: Blob, filename: string) => {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  const slug =
    state.model.name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_|_$/g, '') || 'mineskin_4d';

  const handleDownloadPack = async () => {
    setExporting(true);
    try {
      const blob = await buildMcpackBlob(state, route);
      const ext = getExportFileExtension(route);
      triggerDownload(blob, `${slug}_${route.toLowerCase()}${ext}`);
    } finally {
      setExporting(false);
    }
  };

  const handleDownloadGeo = () => {
    const blob = new Blob([geoBundle.json], { type: 'application/json' });
    triggerDownload(blob, `${slug}.geo.json`);
  };

  const handleDownloadAnim = () => {
    const blob = new Blob([animJson], { type: 'application/json' });
    triggerDownload(blob, `${slug}.animation.json`);
  };

  const handleDownloadPng = () => {
    const bytes = new Uint8Array(geoBundle.conversion.atlasPng);
    const blob = new Blob([bytes], { type: 'image/png' });
    triggerDownload(blob, `${slug}_texture.png`);
  };

  return (
    <div className="space-y-3.5">
      {/* Route Selector */}
      <div className="rounded-lg border border-[#2D324A] bg-[#12141F] p-3 space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-sm font-semibold text-[#F1F3FA]">
            Export Route & Pack Format
          </h3>
          <span className="text-[11px] font-mono-tabular text-[#38BDF8]">
            {geoBundle.conversion.totalCubes} cubes
          </span>
        </div>

        <div className="space-y-1.5">
          {ROUTES.map((r) => (
            <button
              key={r.id}
              type="button"
              onClick={() => setRoute(r.id)}
              className={`w-full text-left rounded-md px-2.5 py-2 border transition-colors ${
                route === r.id
                  ? 'border-[#9D6CFF] bg-[#2D1E54]/60 text-white'
                  : 'border-[#1F2335] bg-[#0E1019] text-[#A4ACC4] hover:text-white'
              }`}
            >
              <div className="text-xs font-semibold">{r.title}</div>
              <div className="text-[11px] text-[#A4ACC4] leading-snug mt-0.5">
                {r.subtitle}
              </div>
            </button>
          ))}
        </div>
      </div>

      {/* 3D/4D/8D Conversion Profile & Live Texture Preview */}
      <div className="rounded-lg border border-[#2D324A] bg-[#12141F] p-3 space-y-2.5">
        <div className="flex items-center justify-between">
          <h3 className="text-xs font-semibold text-[#F1F3FA]">
            3D/4D Voxel & Texture Baker
          </h3>
          <span className="text-[11px] font-mono-tabular text-[#A4ACC4]">
            {geoBundle.conversion.textureWidth}×{geoBundle.conversion.textureHeight}
          </span>
        </div>

        <div className="grid grid-cols-4 gap-1">
          {PRESETS.map((p) => (
            <button
              key={p.id}
              type="button"
              onClick={() =>
                onUpdateState((prev) => ({
                  ...prev,
                  conversionProfile: createConversionProfile(p.id),
                }))
              }
              className={`py-1.5 px-1 rounded text-[11px] font-semibold transition-colors ${
                state.conversionProfile.preset === p.id
                  ? 'bg-[#38BDF8] text-[#0B0C12]'
                  : 'bg-[#0E1019] text-[#A4ACC4] border border-[#1F2335] hover:text-white'
              }`}
            >
              {p.label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2 text-xs">
          <span className="w-24 text-[#A4ACC4]">Voxel Density</span>
          <input
            type="range"
            min={4}
            max={20}
            step={1}
            value={state.conversionProfile.voxelResolutionPerUnit}
            onChange={(e) => {
              const v = Number(e.target.value);
              onUpdateState((prev) => ({
                ...prev,
                conversionProfile: {
                  ...prev.conversionProfile,
                  preset: 'CUSTOM',
                  voxelResolutionPerUnit: v,
                },
              }));
            }}
            className="flex-1 accent-[#9D6CFF]"
          />
          <span className="w-12 text-right font-mono-tabular">
            {state.conversionProfile.voxelResolutionPerUnit}/m
          </span>
        </div>

        <label className="flex items-center justify-between text-xs text-[#A4ACC4] cursor-pointer">
          <span>Voxelize even simple boxes (true 8D blocks)</span>
          <input
            type="checkbox"
            checked={!state.conversionProfile.preserveSourceCuboids}
            onChange={(e) =>
              onUpdateState((prev) => ({
                ...prev,
                conversionProfile: {
                  ...prev.conversionProfile,
                  preset: 'CUSTOM',
                  preserveSourceCuboids: !e.target.checked,
                },
              }))
            }
            className="accent-[#38BDF8]"
          />
        </label>

        {/* Baked Texture / Skin Preview */}
        <div className="flex items-center gap-3 rounded-md border border-[#1F2335] bg-[#0B0C12] p-2">
          <img
            src={geoBundle.conversion.atlasDataUrl}
            alt="Baked Bedrock skin atlas"
            style={{ imageRendering: 'pixelated' }}
            className="w-14 h-14 rounded border border-[#2D324A] bg-[#12141F] shrink-0 object-contain"
          />
          <div className="flex-1 min-w-0 space-y-1">
            <div className="text-xs font-semibold text-[#F1F3FA] truncate">
              Baked Skin / Atlas Texture
            </div>
            <div className="text-[11px] text-[#A4ACC4]">
              {geoBundle.conversion.bones.filter((b) => b.cubes.length > 0).length} rigged bone(s) ·{' '}
              {geoBundle.conversion.totalCubes} 3D cuboid(s)
            </div>
            <button
              type="button"
              onClick={handleDownloadPng}
              className="inline-flex items-center gap-1 text-[11px] text-[#38BDF8] hover:underline"
            >
              <ImageIcon className="w-3 h-3" />
              Save PNG
            </button>
          </div>
        </div>
      </div>

      {/* Minecraft Bedrock Version Compatibility (1.26.66 / 26.66+) */}
      <div className="rounded-lg border border-[#2D324A] bg-[#12141F] p-3 space-y-2">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <ShieldCheck className="w-4 h-4 text-[#38BDF8]" />
            <h3 className="text-xs font-semibold text-[#F1F3FA]">
              Bedrock Version Check
            </h3>
          </div>
          <span className="text-[11px] font-mono-tabular px-1.5 py-0.5 rounded bg-[#10344A] text-[#38BDF8]">
            v{compat.normalizedVersion}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <input
            type="text"
            aria-label="Target Minecraft Bedrock version"
            value={state.targetBedrockVersion}
            onChange={(e) =>
              onUpdateState((prev) => ({
                ...prev,
                targetBedrockVersion: e.target.value,
              }))
            }
            placeholder="1.26.66"
            className="flex-1 min-w-[90px] rounded bg-[#0B0C12] border border-[#2D324A] px-2.5 py-1.5 text-xs font-mono-tabular text-[#F1F3FA]"
          />
          {(['1.26.66', '1.26.70', '1.21.50'] as const).map((ver) => (
            <button
              key={ver}
              type="button"
              onClick={() =>
                onUpdateState((prev) => ({ ...prev, targetBedrockVersion: ver }))
              }
              className={`px-2 py-1.5 rounded text-[11px] font-mono-tabular ${
                state.targetBedrockVersion === ver
                  ? 'bg-[#2D1E54] text-white'
                  : 'bg-[#0E1019] text-[#A4ACC4] border border-[#1F2335] hover:text-white'
              }`}
            >
              {ver}
            </button>
          ))}
        </div>

        {compat.tips.map((tip, i) => (
          <div
            key={`tip_${i}`}
            className="text-[11px] text-[#A4ACC4] bg-[#0E1019] border border-[#1F2335] rounded p-2 leading-relaxed"
          >
            {tip}
          </div>
        ))}
        {compat.warnings.map((w, i) => (
          <div
            key={`warn_${i}`}
            className="text-[11px] text-[#FBBF24] bg-[#3E2B08]/35 border border-[#FBBF24]/30 rounded p-2 leading-relaxed"
          >
            {w}
          </div>
        ))}
      </div>

      {/* Validation + Primary Export Buttons */}
      <div className="rounded-lg border border-[#2D324A] bg-[#12141F] p-3 space-y-2.5">
        {untaggedParts.length === 0 ? (
          <div className="flex items-start gap-2 rounded-md border border-[#A3E635]/30 bg-[#1D3311]/40 p-2.5 text-xs text-[#A3E635]">
            <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
            <span>
              All {state.model.parts.length} visible parts mapped to L1/L2/T/H/A1/A2 bones.
            </span>
          </div>
        ) : (
          <div className="flex items-start gap-2 rounded-md border border-[#FBBF24]/30 bg-[#3E2B08]/40 p-2.5 text-xs text-[#FBBF24]">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>
              {untaggedParts.length} untagged part(s) ({untaggedParts.map((p) => p.name).join(', ')}). Tag them in Rig so they animate in Minecraft.
            </span>
          </div>
        )}

        <button
          type="button"
          onClick={() => void handleDownloadPack()}
          disabled={exporting}
          className="w-full flex items-center justify-center gap-2 px-4 py-2.5 rounded-md bg-[#9D6CFF] text-[#0B0C12] text-xs font-semibold hover:bg-[#B28BFF] disabled:opacity-50"
        >
          <Download className="w-4 h-4" />
          {exporting
            ? 'Packaging...'
            : `Export ${ROUTES.find((r) => r.id === route)?.title ?? '.mcpack'}`}
        </button>

        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={handleDownloadGeo}
            className="flex items-center justify-center gap-1.5 px-3 py-2 rounded-md border border-[#2D324A] bg-[#1A1D2D] text-xs text-[#F1F3FA] hover:bg-[#23273B]"
          >
            <FileCode2 className="w-3.5 h-3.5 text-[#38BDF8]" />
            .geo.json
          </button>
          <button
            type="button"
            onClick={handleDownloadAnim}
            className="flex items-center justify-center gap-1.5 px-3 py-2 rounded-md border border-[#2D324A] bg-[#1A1D2D] text-xs text-[#F1F3FA] hover:bg-[#23273B]"
          >
            <FileCode2 className="w-3.5 h-3.5 text-[#A3E635]" />
            .animation.json
          </button>
        </div>
      </div>

      {/* JSON Inspector Preview */}
      <div className="rounded-lg border border-[#2D324A] bg-[#12141F] p-3 space-y-2">
        <div className="flex items-center justify-between text-xs">
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setPreviewTab('geo')}
              className={`px-2 py-1 rounded font-semibold ${
                previewTab === 'geo'
                  ? 'bg-[#2D1E54] text-white'
                  : 'text-[#A4ACC4] hover:text-white'
              }`}
            >
              Geometry
            </button>
            <button
              type="button"
              onClick={() => setPreviewTab('anim')}
              className={`px-2 py-1 rounded font-semibold ${
                previewTab === 'anim'
                  ? 'bg-[#2D1E54] text-white'
                  : 'text-[#A4ACC4] hover:text-white'
              }`}
            >
              Animation
            </button>
          </div>
          <span className="font-mono-tabular text-[#A4ACC4]">
            {previewTab === 'geo' ? 'format 1.12.0' : 'format 1.8.0'}
          </span>
        </div>
        <pre className="max-h-48 overflow-auto rounded bg-[#0B0C12] border border-[#1F2335] p-2.5 text-[11px] font-mono-tabular text-[#A4ACC4]">
          {previewTab === 'geo' ? geoBundle.json : animJson}
        </pre>
      </div>
    </div>
  );
}
