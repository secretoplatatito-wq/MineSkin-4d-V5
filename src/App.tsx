import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Bot,
  Clapperboard,
  Layers,
  PackageCheck,
  Redo2,
  Undo2,
  Upload,
} from 'lucide-react';
import { StudioViewport } from './components/StudioViewport';
import { PartsRigPanel } from './components/PartsRigPanel';
import { AnimationPanel } from './components/AnimationPanel';
import { AiControlPanel } from './components/AiControlPanel';
import { ExportPanel } from './components/ExportPanel';
import {
  createHandleRigTestModel,
  createIronSentinelModel,
  createSingleMeshMascotModel,
} from './core/starterModels';
import {
  buildModelFromSkinTexture,
  parseBedrockGeoJson,
  parseBlockbenchModel,
  parseGltfBuffer,
  parseObjText,
  parseZipOrMcpack,
} from './core/modelImporters';
import {
  decodeImageBytesToRgba,
  encodePngRgba,
  pngBytesToDataUrl,
} from './core/pngCodec';
import { applyAiActions, createInitialStudioState } from './core/studioReducer';
import { buildMcpackBlob } from './core/bedrockExporter';
import type {
  AiExecutionLog,
  AiProviderKind,
  AiToolAction,
  ModelAsset,
  StudioProjectState,
  TextureAsset,
} from './core/types';

type StudioTab = 'parts' | 'animations' | 'ai' | 'export';

function playSoftClickChime() {
  try {
    const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctx) return;
    const ctx = new Ctx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(520, ctx.currentTime);
    osc.frequency.exponentialRampToValueAtTime(760, ctx.currentTime + 0.05);
    gain.gain.setValueAtTime(0.025, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.06);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.07);
    window.setTimeout(() => void ctx.close().catch(() => undefined), 120);
  } catch {
    // Ignore audio context restriction
  }
}

export default function App() {
  const [state, setState] = useState<StudioProjectState>(() => createInitialStudioState());
  const [undoStack, setUndoStack] = useState<StudioProjectState[]>([]);
  const [redoStack, setRedoStack] = useState<StudioProjectState[]>([]);
  const [activeTab, setActiveTab] = useState<StudioTab>('parts');
  const [aiLogs, setAiLogs] = useState<AiExecutionLog[]>([]);
  const [importError, setImportError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const commitState = useCallback(
    (updater: (prev: StudioProjectState) => StudioProjectState, recordHistory = true) => {
      setState((prev) => {
        const next = updater(prev);
        if (next === prev) return prev;
        if (recordHistory) {
          setUndoStack((u) => [...u.slice(-24), prev]);
          setRedoStack([]);
        }
        return next;
      });
    },
    [],
  );

  const handleUndo = useCallback(() => {
    setUndoStack((u) => {
      if (u.length === 0) return u;
      const previous = u[u.length - 1];
      setState((cur) => {
        setRedoStack((r) => [...r.slice(-24), cur]);
        return previous;
      });
      playSoftClickChime();
      return u.slice(0, -1);
    });
  }, []);

  const handleRedo = useCallback(() => {
    setRedoStack((r) => {
      if (r.length === 0) return r;
      const next = r[r.length - 1];
      setState((cur) => {
        setUndoStack((u) => [...u.slice(-24), cur]);
        return next;
      });
      playSoftClickChime();
      return r.slice(0, -1);
    });
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey)) return;
      const key = e.key.toLowerCase();
      if (key === 'z' && !e.shiftKey) {
        e.preventDefault();
        handleUndo();
      } else if (key === 'y' || (key === 'z' && e.shiftKey)) {
        e.preventDefault();
        handleRedo();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleUndo, handleRedo]);

  // Sync lightweight rig & animation metadata to Express backend so external MCP / API clients see live parts without 413 payload bloat
  useEffect(() => {
    const timer = window.setTimeout(() => {
      const lightweightState = {
        ...state,
        model: {
          ...state.model,
          primaryTexture: null,
          parts: state.model.parts.map((p) => ({
            ...p,
            positions: [],
            normals: [],
            uvs: [],
            indices: [],
            textureDataUrl: undefined,
          })),
        },
      };
      void fetch('/api/studio/state', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(lightweightState),
      }).catch(() => undefined);
    }, 180);
    return () => window.clearTimeout(timer);
  }, [state]);

  // Listen to SSE events from external MCP / REST callers so AI actions smoothly glide in the live 3D Studio
  useEffect(() => {
    const es = new EventSource('/api/studio/events');
    es.addEventListener('ai_actions', (evt) => {
      try {
        const data = JSON.parse((evt as MessageEvent).data) as {
          provider?: AiProviderKind;
          summary?: string;
          actions?: AiToolAction[];
          instantSvg?: string;
        };
        const actions = data.actions ?? [];
        if (actions.length > 0) {
          commitState((prev) => applyAiActions(prev, actions));
        }
        setAiLogs((prev) => [
          {
            id: `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
            timestamp: new Date().toLocaleTimeString(),
            provider: data.provider ?? 'mcp',
            prompt: 'Remote MCP / API',
            summary: data.summary ?? 'Executed remote AI action',
            actions,
            instantSvg: data.instantSvg ?? '',
          },
          ...prev.slice(0, 19),
        ]);
      } catch {
        // Ignore malformed SSE payload
      }
    });
    return () => es.close();
  }, [commitState]);

  const loadTemplate = (templateId: 'handle' | 'sentinel' | 'mascot') => {
    setImportError(null);
    let model: ModelAsset;
    if (templateId === 'sentinel') model = createIronSentinelModel();
    else if (templateId === 'mascot') model = createSingleMeshMascotModel();
    else model = createHandleRigTestModel();

    playSoftClickChime();
    commitState((prev) => ({
      ...prev,
      model,
      selectedPartId: model.parts[0]?.id ?? null,
    }));
  };

  const readImageFileAsTexture = async (imgFile: File): Promise<TextureAsset | null> => {
    const bytes = new Uint8Array(await imgFile.arrayBuffer());
    const decoded = await decodeImageBytesToRgba(bytes, imgFile.type || 'image/png');
    if (!decoded) return null;
    const pngBytes = encodePngRgba(decoded.width, decoded.height, decoded.rgba);
    return {
      id: `img_tex_${Date.now()}`,
      name: imgFile.name,
      width: decoded.width,
      height: decoded.height,
      rgba: decoded.rgba,
      dataUrl: pngBytesToDataUrl(pngBytes),
      hasTransparency: decoded.hasTransparency,
    };
  };

  const handleFilesSelected = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setImportError(null);

    try {
      const list = Array.from(files);
      const archiveFile = list.find((f) => /\.(zip|mcpack|mcaddon)$/i.test(f.name));
      const objFile = list.find((f) => f.name.toLowerCase().endsWith('.obj'));
      const mtlFile = list.find((f) => f.name.toLowerCase().endsWith('.mtl'));
      const glbFile = list.find((f) => /\.(glb|gltf)$/i.test(f.name));
      const bbFile = list.find((f) => f.name.toLowerCase().endsWith('.bbmodel'));
      const geoFile = list.find((f) => f.name.toLowerCase().endsWith('.json'));
      const imgFile = list.find((f) => /\.(png|jpe?g|webp)$/i.test(f.name));

      const companionTex = imgFile ? await readImageFileAsTexture(imgFile) : null;

      let imported: ModelAsset;
      if (archiveFile) {
        imported = await parseZipOrMcpack(archiveFile.name, await archiveFile.arrayBuffer());
      } else if (objFile) {
        const objText = await objFile.text();
        const mtlText = mtlFile ? await mtlFile.text() : undefined;
        imported = parseObjText(objFile.name, objText, mtlText, companionTex);
      } else if (glbFile) {
        const buf = await glbFile.arrayBuffer();
        imported = await parseGltfBuffer(glbFile.name, buf);
      } else if (bbFile) {
        imported = await parseBlockbenchModel(bbFile.name, await bbFile.text());
      } else if (geoFile) {
        imported = parseBedrockGeoJson(geoFile.name, await geoFile.text(), undefined, companionTex);
      } else if (companionTex) {
        imported = buildModelFromSkinTexture(imgFile!.name, companionTex);
      } else {
        throw new Error(
          'Supported formats: .png skin, .zip / .mcpack / .mcaddon, .obj (+ .mtl/.png), .glb, .gltf, .bbmodel, .geo.json',
        );
      }

      playSoftClickChime();
      commitState((prev) => ({
        ...prev,
        model: imported,
        selectedPartId: imported.parts[0]?.id ?? null,
      }));
      setActiveTab('parts');
    } catch (err) {
      setImportError(err instanceof Error ? err.message : 'Failed to import 3D model or skin');
    } finally {
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleApplyAiActions = useCallback(
    (actions: AiToolAction[], summary: string, providerLabel: string) => {
      if (actions.length > 0) {
        commitState((prev) => applyAiActions(prev, actions));
      }
      setAiLogs((prev) => [
        {
          id: `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          timestamp: new Date().toLocaleTimeString(),
          provider: 'aistudio',
          prompt: providerLabel,
          summary,
          actions,
          instantSvg: '',
        },
        ...prev.slice(0, 19),
      ]);
    },
    [commitState],
  );

  const handleQuickExport = async () => {
    const blob = await buildMcpackBlob(state, 'FULL_ADDON');
    const slug =
      state.model.name
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '_')
        .replace(/^_|_$/g, '') || 'mineskin_4d';
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${slug}_4d_combo.mcaddon`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="flex flex-col h-screen w-screen overflow-hidden bg-[#0B0C12] text-[#F1F3FA]">
      {/* Strict 3-Zone Top Navigation Bar */}
      <header className="h-14 shrink-0 border-b border-[#1F2335] bg-[#12141F] px-4 lg:px-6 flex items-center justify-between gap-4 lg:gap-8">
        <a
          href="/"
          className="text-base font-bold tracking-tight text-[#F1F3FA] whitespace-nowrap shrink-0"
        >
          MineSkin 4D
        </a>

        <nav className="flex items-center gap-3 lg:gap-5 overflow-x-auto">
          <button
            type="button"
            onClick={() => loadTemplate('handle')}
            className={`text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
              state.model.id === 'starter_handle_rig'
                ? 'text-[#38BDF8]'
                : 'text-[#A4ACC4] hover:text-white'
            }`}
          >
            Rig Sandbox
          </button>
          <button
            type="button"
            onClick={() => loadTemplate('sentinel')}
            className={`text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
              state.model.id === 'starter_iron_sentinel'
                ? 'text-[#38BDF8]'
                : 'text-[#A4ACC4] hover:text-white'
            }`}
          >
            Iron Sentinel
          </button>
          <button
            type="button"
            onClick={() => loadTemplate('mascot')}
            className={`text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
              state.model.id === 'starter_single_mesh'
                ? 'text-[#38BDF8]'
                : 'text-[#A4ACC4] hover:text-white'
            }`}
          >
            Single Mesh
          </button>
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="flex items-center gap-1.5 text-xs font-medium text-[#A4ACC4] hover:text-white whitespace-nowrap shrink-0"
          >
            <Upload className="w-3.5 h-3.5" />
            Import 3D / Skin
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept=".png,.jpg,.jpeg,.webp,.zip,.mcpack,.mcaddon,.obj,.mtl,.glb,.gltf,.bbmodel,.json"
            multiple
            className="hidden"
            onChange={(e) => void handleFilesSelected(e.target.files)}
          />
        </nav>

        <div className="shrink-0 flex items-center gap-2">
          <button
            type="button"
            onClick={handleUndo}
            disabled={undoStack.length === 0}
            title="Undo (Ctrl+Z)"
            aria-label="Undo"
            className="p-1.5 rounded border border-[#2D324A] bg-[#0E1019] text-[#A4ACC4] hover:text-white disabled:opacity-35"
          >
            <Undo2 className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={handleRedo}
            disabled={redoStack.length === 0}
            title="Redo (Ctrl+Y)"
            aria-label="Redo"
            className="p-1.5 rounded border border-[#2D324A] bg-[#0E1019] text-[#A4ACC4] hover:text-white disabled:opacity-35"
          >
            <Redo2 className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => void handleQuickExport()}
            className="px-3.5 py-1.5 rounded-lg bg-[#9D6CFF] text-[#0B0C12] text-xs font-semibold hover:bg-[#B28BFF] transition-colors whitespace-nowrap shrink-0"
          >
            Export Pack
          </button>
        </div>
      </header>

      {importError && (
        <div className="bg-[#44141F] border-b border-[#FB7185]/40 px-4 py-2 text-xs text-[#FB7185] flex items-center justify-between">
          <span>{importError}</span>
          <button
            type="button"
            onClick={() => setImportError(null)}
            className="underline ml-4"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Main Split Studio Workspace */}
      <main className="flex-1 min-h-0 flex flex-col lg:flex-row">
        {/* Left/Center 3D Viewport */}
        <section className="h-[44vh] lg:h-auto lg:flex-1 min-w-0 min-h-0 border-b lg:border-b-0 lg:border-r border-[#1F2335]">
          <StudioViewport
            state={state}
            onSelectPart={(partId) =>
              setState((prev) => ({ ...prev, selectedPartId: partId }))
            }
            onTogglePlay={() =>
              setState((prev) => ({
                ...prev,
                playbackPlaying: !prev.playbackPlaying,
                manualTimeSec: !prev.playbackPlaying ? null : prev.manualTimeSec,
              }))
            }
          />
        </section>

        {/* Right Studio Workbench */}
        <aside className="flex-1 lg:flex-none lg:w-[420px] min-h-0 flex flex-col bg-[#0E1019]">
          <div className="shrink-0 grid grid-cols-4 gap-1 p-2 border-b border-[#1F2335] bg-[#12141F]">
            <button
              type="button"
              onClick={() => setActiveTab('parts')}
              className={`flex items-center justify-center gap-1.5 py-2 px-2 rounded-md text-xs font-semibold transition-colors whitespace-nowrap ${
                activeTab === 'parts'
                  ? 'bg-[#2D1E54] text-white'
                  : 'text-[#A4ACC4] hover:text-white'
              }`}
            >
              <Layers className="w-3.5 h-3.5" />
              Rig
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('animations')}
              className={`flex items-center justify-center gap-1.5 py-2 px-2 rounded-md text-xs font-semibold transition-colors whitespace-nowrap ${
                activeTab === 'animations'
                  ? 'bg-[#2D1E54] text-white'
                  : 'text-[#A4ACC4] hover:text-white'
              }`}
            >
              <Clapperboard className="w-3.5 h-3.5" />
              Animate
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('ai')}
              className={`flex items-center justify-center gap-1.5 py-2 px-2 rounded-md text-xs font-semibold transition-colors whitespace-nowrap ${
                activeTab === 'ai'
                  ? 'bg-[#2D1E54] text-white'
                  : 'text-[#A4ACC4] hover:text-white'
              }`}
            >
              <Bot className="w-3.5 h-3.5" />
              AI & MCP
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('export')}
              className={`flex items-center justify-center gap-1.5 py-2 px-2 rounded-md text-xs font-semibold transition-colors whitespace-nowrap ${
                activeTab === 'export'
                  ? 'bg-[#2D1E54] text-white'
                  : 'text-[#A4ACC4] hover:text-white'
              }`}
            >
              <PackageCheck className="w-3.5 h-3.5" />
              Export
            </button>
          </div>

          <div className="flex-1 min-h-0 overflow-y-auto p-3.5">
            {activeTab === 'parts' && (
              <PartsRigPanel state={state} onUpdateState={(u) => commitState(u)} />
            )}
            {activeTab === 'animations' && (
              <AnimationPanel state={state} onUpdateState={(u) => commitState(u)} />
            )}
            {activeTab === 'ai' && (
              <AiControlPanel
                state={state}
                logs={aiLogs}
                onApplyActions={handleApplyAiActions}
                onUpdateGlideSmoothness={(lambda) =>
                  setState((prev) => ({ ...prev, glideSmoothness: lambda }))
                }
              />
            )}
            {activeTab === 'export' && (
              <ExportPanel state={state} onUpdateState={(u) => commitState(u)} />
            )}
          </div>
        </aside>
      </main>
    </div>
  );
}
