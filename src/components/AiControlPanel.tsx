import { useMemo, useState } from 'react';
import { Bot, Check, Copy, Plug, Send, Sparkles } from 'lucide-react';
import { detectAiConnection, renderInstantAiVisualizationSvg } from '../core/aiDetector';
import { evaluateAllBonesForMode } from '../core/animationEngine';
import type { AiExecutionLog, AiToolAction, StudioProjectState } from '../core/types';

interface AiControlPanelProps {
  state: StudioProjectState;
  logs: AiExecutionLog[];
  onApplyActions: (actions: AiToolAction[], summary: string, providerLabel: string) => void;
  onUpdateGlideSmoothness: (lambda: number) => void;
}

const SAMPLE_PRESET_INPUTS = [
  { label: 'AI Studio (Built-in)', value: 'aistudio' },
  { label: 'Claude API / Tool Use', value: 'https://api.anthropic.com/v1/messages' },
  { label: 'ChatGPT / OpenAI', value: 'https://api.openai.com/v1/chat/completions' },
  { label: 'MCP Server', value: `${typeof window !== 'undefined' ? window.location.origin : ''}/api/mcp` },
  { label: 'Ollama Local', value: 'http://localhost:11434/v1/chat/completions' },
];

export function AiControlPanel({
  state,
  logs,
  onApplyActions,
  onUpdateGlideSmoothness,
}: AiControlPanelProps) {
  const [connectionInput, setConnectionInput] = useState('aistudio');
  const [externalEndpoint, setExternalEndpoint] = useState('');
  const [externalModel, setExternalModel] = useState('');
  const [externalBearer, setExternalBearer] = useState('');
  const [prompt, setPrompt] = useState('');
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [copiedMcp, setCopiedMcp] = useState(false);

  const detected = useMemo(() => detectAiConnection(connectionInput), [connectionInput]);

  // Compute live instant target visualization SVG directly from target state (0ms lag for AI)
  const liveInstantSvg = useMemo(() => {
    const poses = evaluateAllBonesForMode(
      state.model.bones,
      state.animationMode,
      state.defaultMinecraftAnim,
      state.editedDefaultAnim,
      state.customAnimation,
      state.manualTimeSec ?? 0,
    );
    return renderInstantAiVisualizationSvg(state.model, poses);
  }, [state]);

  const mcpUrl =
    typeof window !== 'undefined' ? `${window.location.origin}/api/mcp` : 'http://localhost:3000/api/mcp';

  const mcpConfigSnippet = JSON.stringify(
    {
      mcpServers: {
        'mineskin-4d-studio': {
          type: 'http',
          url: mcpUrl,
        },
      },
    },
    null,
    2,
  );

  const handleCopyMcp = async () => {
    try {
      await navigator.clipboard.writeText(mcpConfigSnippet);
      setCopiedMcp(true);
      setTimeout(() => setCopiedMcp(false), 1800);
    } catch {
      // Ignore clipboard failure in restricted iframes
    }
  };

  const runAiPrompt = async (customPrompt?: string) => {
    const text = (customPrompt ?? prompt).trim();
    if (!text) return;

    setLoading(true);
    setErrorMsg(null);
    try {
      const resp = await fetch('/api/ai/command', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          prompt: text,
          connectionInput,
          externalToken: externalBearer.trim() || undefined,
          customEndpoint: externalEndpoint.trim() || undefined,
          customModel: externalModel.trim() || undefined,
          state,
        }),
      });
      const data = (await resp.json()) as {
        ok?: boolean;
        error?: string;
        reply?: string;
        actions?: AiToolAction[];
        detected?: { label: string };
      };
      if (!resp.ok || data.error) {
        throw new Error(data.error || `Request failed (${resp.status})`);
      }

      onApplyActions(
        data.actions ?? [],
        data.reply ?? 'Command completed',
        data.detected?.label ?? detected.label,
      );
      if (!customPrompt) setPrompt('');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to run AI command');
    } finally {
      setLoading(false);
    }
  };

  const runLocalStudioDemoCommand = (
    label: string,
    actions: AiToolAction[],
  ) => {
    onApplyActions(actions, label, `${detected.label} · Direct Studio Tool`);
  };

  return (
    <div className="space-y-4">
      {/* Auto-Detect AI Provider / MCP Connector */}
      <div className="rounded-lg border border-[#2D324A] bg-[#12141F] p-3 space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <Plug className="w-4 h-4 text-[#38BDF8]" />
            <h3 className="text-sm font-semibold text-[#F1F3FA]">
              Auto-Detect AI & MCP Bridge
            </h3>
          </div>
          <span className="text-[11px] font-mono-tabular text-[#38BDF8]">
            {detected.protocol}
          </span>
        </div>

        <input
          type="text"
          value={connectionInput}
          onChange={(e) => setConnectionInput(e.target.value)}
          aria-label="AI provider URL, protocol, or MCP config"
          placeholder="Paste MCP URL, Claude/OpenAI endpoint, Ollama URL, or 'aistudio'..."
          className="w-full px-2.5 py-2 rounded-md bg-[#0B0C12] border border-[#2D324A] text-xs font-mono-tabular text-[#F1F3FA] focus:border-[#9D6CFF] outline-none"
        />

        <div className="flex flex-wrap gap-1">
          {SAMPLE_PRESET_INPUTS.map((preset) => (
            <button
              key={preset.label}
              type="button"
              onClick={() => setConnectionInput(preset.value)}
              className={`px-2 py-1 rounded text-[11px] font-medium transition-colors ${
                connectionInput === preset.value
                  ? 'bg-[#2D1E54] text-white'
                  : 'bg-[#0E1019] text-[#A4ACC4] border border-[#1F2335] hover:text-white'
              }`}
            >
              {preset.label}
            </button>
          ))}
        </div>

        <div className="rounded-md bg-[#0E1019] border border-[#1F2335] p-2.5 space-y-1 text-xs">
          <div className="flex items-center justify-between">
            <span className="font-semibold text-[#A3E635]">
              Detected: {detected.label}
            </span>
            <span className="font-mono-tabular text-[#A4ACC4]">
              {detected.confidence} match
            </span>
          </div>
          <p className="text-[#A4ACC4] leading-relaxed">{detected.reason}</p>
        </div>

        {/* External endpoint / model / token fields ONLY when user explicitly connects an external third-party non-AIStudio provider */}
        {detected.provider !== 'aistudio' && (
          <div className="space-y-2 pt-1 border-t border-[#1F2335]">
            <div className="grid grid-cols-2 gap-1.5">
              <input
                type="text"
                value={externalEndpoint}
                onChange={(e) => setExternalEndpoint(e.target.value)}
                placeholder={detected.defaultEndpoint}
                aria-label="External endpoint URL"
                className="px-2 py-1.5 rounded bg-[#0B0C12] border border-[#1F2335] text-[11px] font-mono-tabular text-[#F1F3FA] outline-none"
              />
              <input
                type="text"
                value={externalModel}
                onChange={(e) => setExternalModel(e.target.value)}
                placeholder={detected.defaultModel}
                aria-label="External model name"
                className="px-2 py-1.5 rounded bg-[#0B0C12] border border-[#1F2335] text-[11px] font-mono-tabular text-[#F1F3FA] outline-none"
              />
            </div>
            {detected.provider !== 'ollama' && (
              <input
                type="password"
                value={externalBearer}
                onChange={(e) => setExternalBearer(e.target.value)}
                placeholder={`Optional ${detected.label} bearer/session header`}
                aria-label="Optional external provider header"
                className="w-full px-2 py-1.5 rounded bg-[#0B0C12] border border-[#1F2335] text-[11px] font-mono-tabular text-[#F1F3FA] outline-none"
              />
            )}
          </div>
        )}
      </div>

      {/* Natural Language AI Director + Smooth Studio Glide Control */}
      <div className="rounded-lg border border-[#2D324A] bg-[#12141F] p-3 space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <Bot className="w-4 h-4 text-[#9D6CFF]" />
            <h3 className="text-sm font-semibold text-[#F1F3FA]">
              AI Full Studio Control
            </h3>
          </div>
          <span className="text-[11px] text-[#A4ACC4]">Instant AI · Smooth Studio</span>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            void runAiPrompt();
          }}
          className="flex gap-1.5"
        >
          <input
            type="text"
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            placeholder="e.g. Tag handle3_handle3mtl as L1, raise A1 65°, edit Walk..."
            aria-label="AI Studio command prompt"
            className="flex-1 px-2.5 py-2 rounded-md bg-[#0B0C12] border border-[#2D324A] text-xs text-[#F1F3FA] focus:border-[#9D6CFF] outline-none"
          />
          <button
            type="submit"
            disabled={loading || !prompt.trim()}
            aria-label="Send command to AI"
            className="px-3 py-2 rounded-md bg-[#9D6CFF] text-[#0B0C12] text-xs font-semibold hover:bg-[#B28BFF] disabled:opacity-45 flex items-center gap-1 whitespace-nowrap"
          >
            <Send className="w-3.5 h-3.5" />
            {loading ? 'Running...' : 'Run'}
          </button>
        </form>

        {errorMsg && (
          <div className="rounded border border-[#FB7185]/40 bg-[#44141F]/60 px-2.5 py-2 text-xs text-[#FB7185]">
            {errorMsg}
          </div>
        )}

        {/* Quick AI Tool Action Tests (demonstrates instant AI target + smooth studio glide) */}
        <div className="space-y-1.5">
          <span className="text-[11px] text-[#A4ACC4]">Quick Studio AI Tool Commands:</span>
          <div className="flex flex-wrap gap-1.5">
            <button
              type="button"
              onClick={() =>
                runLocalStudioDemoCommand(
                  'Tagged handle3_handle3mtl -> L1 & raised A1 +65° smoothly',
                  [
                    {
                      type: 'TAG_PART',
                      payload: { part: 'handle3_handle3mtl', tag: 'L1', exactTagName: true },
                    },
                    {
                      type: 'SET_PART_TRANSFORM',
                      payload: { part: 'A1', rotationDeg: { x: -65, y: 0, z: 25 } },
                    },
                    {
                      type: 'SET_PART_TRANSFORM',
                      payload: { part: 'H', rotationDeg: { x: -12, y: 20, z: 0 } },
                    },
                  ],
                )
              }
              className="px-2 py-1 rounded bg-[#1A1D2D] border border-[#2D324A] text-[11px] text-[#F1F3FA] hover:border-[#9D6CFF]"
            >
              <Sparkles className="w-3 h-3 inline mr-1 text-[#9D6CFF]" />
              Tag handle3 → L1 & Pose A1/H
            </button>

            <button
              type="button"
              onClick={() =>
                runLocalStudioDemoCommand(
                  'Switched to Edited Default Walk (175% arm swing, +20° lean)',
                  [
                    {
                      type: 'EDIT_DEFAULT_ANIM_OVERRIDE',
                      payload: {
                        baseAnim: 'WALK',
                        target: 'A1',
                        amplitudeScale: 1.75,
                        rotationOffsetDeg: { x: 0, y: 0, z: 20 },
                      },
                    },
                    {
                      type: 'EDIT_DEFAULT_ANIM_OVERRIDE',
                      payload: {
                        baseAnim: 'WALK',
                        target: 'L1',
                        amplitudeScale: 1.4,
                      },
                    },
                  ],
                )
              }
              className="px-2 py-1 rounded bg-[#1A1D2D] border border-[#2D324A] text-[11px] text-[#F1F3FA] hover:border-[#38BDF8]"
            >
              AI Edit Default Walk
            </button>

            <button
              type="button"
              onClick={() =>
                runLocalStudioDemoCommand('Reset all part & bone offsets smoothly', [
                  { type: 'RESET_POSES', payload: {} },
                ])
              }
              className="px-2 py-1 rounded bg-[#0E1019] border border-[#1F2335] text-[11px] text-[#A4ACC4] hover:text-white"
            >
              Smooth Reset
            </button>
          </div>
        </div>

        {/* Glide Smoothness Slider */}
        <div className="flex items-center gap-2 pt-1 border-t border-[#1F2335] text-xs">
          <span className="w-24 text-[#A4ACC4]">Studio Glide</span>
          <input
            type="range"
            min={3}
            max={24}
            step={1}
            value={state.glideSmoothness}
            onChange={(e) => onUpdateGlideSmoothness(Number(e.target.value))}
            className="flex-1 accent-[#38BDF8]"
          />
          <span className="w-16 text-right font-mono-tabular text-[#F1F3FA]">
            {state.glideSmoothness <= 7
              ? 'Silky'
              : state.glideSmoothness <= 14
              ? 'Smooth'
              : 'Snappy'}
          </span>
        </div>
      </div>

      {/* Instant AI Visualization Schematic */}
      <div className="rounded-lg border border-[#2D324A] bg-[#12141F] p-3 space-y-2">
        <div className="flex items-center justify-between">
          <h3 className="text-xs font-semibold text-[#F1F3FA]">
            AI Instant Visualization (Target State)
          </h3>
          <span className="text-[11px] font-mono-tabular text-[#A3E635]">0ms Target</span>
        </div>
        <div
          className="rounded-md overflow-hidden border border-[#1F2335]"
          dangerouslySetInnerHTML={{ __html: liveInstantSvg }}
        />
      </div>

      {/* Built-in Live MCP Server Info */}
      <div className="rounded-lg border border-[#2D324A] bg-[#12141F] p-3 space-y-2">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-xs font-semibold text-[#F1F3FA]">
            Live Studio MCP Endpoint
          </h3>
          <button
            type="button"
            onClick={handleCopyMcp}
            className="flex items-center gap-1 px-2 py-1 rounded bg-[#1A1D2D] border border-[#2D324A] text-[11px] text-[#F1F3FA] hover:bg-[#23273B]"
          >
            {copiedMcp ? <Check className="w-3 h-3 text-[#A3E635]" /> : <Copy className="w-3 h-3" />}
            {copiedMcp ? 'Copied' : 'Copy MCP JSON'}
          </button>
        </div>
        <pre className="p-2 rounded bg-[#0B0C12] border border-[#1F2335] text-[11px] font-mono-tabular text-[#A4ACC4] overflow-x-auto">
          {mcpConfigSnippet}
        </pre>
      </div>

      {/* AI Execution History */}
      {logs.length > 0 && (
        <div className="space-y-1.5">
          <h3 className="text-xs font-semibold text-[#A4ACC4]">Recent AI Control Actions</h3>
          <div className="space-y-1.5 max-h-40 overflow-y-auto">
            {logs.slice(0, 6).map((entry) => (
              <div
                key={entry.id}
                className="rounded border border-[#1F2335] bg-[#12141F] px-2.5 py-2 text-xs space-y-0.5"
              >
                <div className="flex items-center justify-between text-[11px] text-[#38BDF8] font-mono-tabular">
                  <span>{entry.provider}</span>
                  <span>{entry.timestamp}</span>
                </div>
                <p className="text-[#F1F3FA]">{entry.summary}</p>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
