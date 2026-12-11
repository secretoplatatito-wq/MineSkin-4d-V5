import { PART_TAG_INFO } from './partTags';
import type {
  AiDetectionResult,
  EvaluatedBonePose,
  ModelAsset,
  PartTag,
} from './types';

/**
 * Automatically detects which AI API or MCP protocol a connection string,
 * endpoint URL, model name, header, or JSON payload belongs to.
 */
export function detectAiConnection(rawInput: string): AiDetectionResult {
  const input = rawInput.trim();
  const lower = input.toLowerCase();

  // 1. MCP (Model Context Protocol) JSON-RPC, mcp:// URL, /api/mcp, or Claude Desktop mcpServers JSON
  if (
    lower.startsWith('mcp://') ||
    lower.includes('/mcp') ||
    lower.includes('"mcpservers"') ||
    lower.includes('"jsonrpc"') ||
    lower.includes('modelcontextprotocol') ||
    lower.includes('tools/call') ||
    lower.includes('tools/list')
  ) {
    const endpointMatch = input.match(/https?:\/\/[^\s"']+/i);
    return {
      provider: 'mcp',
      label: 'MCP (Model Context Protocol)',
      protocol: 'mcp-jsonrpc',
      confidence: 'high',
      reason: 'Detected MCP JSON-RPC / server configuration or /mcp endpoint.',
      defaultEndpoint: endpointMatch?.[0] ?? '/api/mcp',
      defaultModel: 'mcp-tools-v2025',
      supportsDirectExecution: true,
    };
  }

  // 2. Anthropic / Claude (sk-ant-, anthropic.com, claude-*, x-api-key, tool_use)
  if (
    /^sk-ant-/i.test(input) ||
    lower.includes('anthropic.com') ||
    lower.includes('claude-') ||
    lower.includes('claude ') ||
    lower.includes('"type":"tool_use"') ||
    lower.includes('"type": "tool_use"') ||
    lower === 'claude'
  ) {
    return {
      provider: 'claude',
      label: 'Claude (Anthropic)',
      protocol: 'anthropic-messages',
      confidence: 'high',
      reason: 'Matched Anthropic Claude signature (sk-ant- / anthropic.com / claude model / tool_use).',
      defaultEndpoint: 'https://api.anthropic.com/v1/messages',
      defaultModel: 'claude-sonnet-4-20250514',
      supportsDirectExecution: true,
    };
  }

  // 3. Google AI Studio / Gemini (AIza..., generativelanguage.googleapis.com, aistudio, gemini-*)
  if (
    /^aiza[0-9a-z_-]{10,}/i.test(input) ||
    lower.includes('generativelanguage.googleapis.com') ||
    lower.includes('aistudio') ||
    lower.includes('gemini') ||
    lower.includes('@google/genai') ||
    input === ''
  ) {
    const isAiStudio = lower.includes('aistudio') || input === '';
    return {
      provider: isAiStudio ? 'aistudio' : 'gemini',
      label: isAiStudio ? 'Google AI Studio (Built-in Gemini)' : 'Google Gemini API',
      protocol: 'gemini-sdk',
      confidence: 'high',
      reason: isAiStudio
        ? 'Connected via built-in AI Studio server-side Gemini bridge.'
        : 'Matched Google Gemini API pattern (AIza / generativelanguage / gemini model).',
      defaultEndpoint: '/api/ai/command',
      defaultModel: 'gemini-4-hydrogen',
      supportsDirectExecution: true,
    };
  }

  // 4. OpenRouter
  if (/^sk-or-/i.test(input) || lower.includes('openrouter.ai') || lower === 'openrouter') {
    return {
      provider: 'openrouter',
      label: 'OpenRouter API',
      protocol: 'openai-chat',
      confidence: 'high',
      reason: 'Matched OpenRouter (sk-or- / openrouter.ai) OpenAI-compatible schema.',
      defaultEndpoint: 'https://openrouter.ai/api/v1/chat/completions',
      defaultModel: 'openai/gpt-4o',
      supportsDirectExecution: true,
    };
  }

  // 5. Groq
  if (/^gsk_/i.test(input) || lower.includes('api.groq.com') || lower === 'groq') {
    return {
      provider: 'groq',
      label: 'Groq LPU API',
      protocol: 'openai-chat',
      confidence: 'high',
      reason: 'Matched Groq prefix (gsk_) or api.groq.com endpoint.',
      defaultEndpoint: 'https://api.groq.com/openai/v1/chat/completions',
      defaultModel: 'llama-3.3-70b-versatile',
      supportsDirectExecution: true,
    };
  }

  // 6. DeepSeek
  if (lower.includes('deepseek.com') || lower.includes('deepseek-')) {
    return {
      provider: 'deepseek',
      label: 'DeepSeek API',
      protocol: 'openai-chat',
      confidence: 'high',
      reason: 'Matched DeepSeek endpoint or model identifier.',
      defaultEndpoint: 'https://api.deepseek.com/v1/chat/completions',
      defaultModel: 'deepseek-chat',
      supportsDirectExecution: true,
    };
  }

  // 7. Ollama / Local LLM
  if (lower.includes('11434') || lower.includes('ollama')) {
    const urlMatch = input.match(/https?:\/\/[^\s"']+/i);
    return {
      provider: 'ollama',
      label: 'Ollama Local AI',
      protocol: 'openai-chat',
      confidence: 'high',
      reason: 'Matched local Ollama port 11434 / ollama runtime.',
      defaultEndpoint: urlMatch?.[0] ?? 'http://localhost:11434/v1/chat/completions',
      defaultModel: 'llama3.2',
      supportsDirectExecution: true,
    };
  }

  // 8. ChatGPT / OpenAI (sk-proj-, sk-, openai.com, gpt-4*, o3*, tool_calls)
  if (
    /^sk-(?:proj-)?[a-z0-9_-]{8,}/i.test(input) ||
    lower.includes('api.openai.com') ||
    lower.includes('chatgpt') ||
    /\bgpt-[345o]/i.test(lower) ||
    lower.includes('"tool_calls"') ||
    lower === 'openai'
  ) {
    return {
      provider: 'chatgpt',
      label: 'ChatGPT (OpenAI)',
      protocol: 'openai-chat',
      confidence: 'high',
      reason: 'Matched OpenAI / ChatGPT signature (sk- / api.openai.com / gpt model / tool_calls).',
      defaultEndpoint: 'https://api.openai.com/v1/chat/completions',
      defaultModel: 'gpt-4o',
      supportsDirectExecution: true,
    };
  }

  // 9. Generic HTTPS OpenAI-compatible or custom endpoint URL
  if (/^https?:\/\//i.test(input)) {
    return {
      provider: 'custom',
      label: 'Custom AI API (OpenAI-Compatible)',
      protocol: 'openai-chat',
      confidence: 'medium',
      reason: 'Detected custom HTTP(S) AI endpoint; using standard OpenAI-compatible tool protocol.',
      defaultEndpoint: input,
      defaultModel: 'default',
      supportsDirectExecution: true,
    };
  }

  return {
    provider: 'custom',
    label: 'Custom AI / Protocol',
    protocol: 'openai-chat',
    confidence: 'fallback',
    reason: 'Unrecognized token/URL format; defaulted to OpenAI-compatible + MCP tool bridge.',
    defaultEndpoint: '/api/ai/command',
    defaultModel: 'custom-model',
    supportsDirectExecution: true,
  };
}

/**
 * Generates an INSTANT target-state SVG schematic (Front + Side orthographic projections)
 * representing the exact logical target transforms immediately when AI modifies parts,
 * while the 3D Studio viewport smoothly interpolates toward it.
 */
export function renderInstantAiVisualizationSvg(
  model: ModelAsset,
  bonePoses: Record<string, EvaluatedBonePose>,
): string {
  const W = 420;
  const H = 220;

  const projectBox = (
    part: ModelAsset['parts'][number],
    view: 'front' | 'side',
  ) => {
    const bone = part.assignedBoneId
      ? model.bones.find((b) => b.id === part.assignedBoneId)
      : undefined;
    const bonePose = bone ? bonePoses[bone.id] : undefined;

    const totalRotZ =
      part.transform.rotationDeg.z + (bonePose?.rotationDeg.z ?? 0);
    const totalRotX =
      part.transform.rotationDeg.x + (bonePose?.rotationDeg.x ?? 0);

    const cx3 = part.bounds.center.x + part.transform.position.x + (bonePose?.positionOffset.x ?? 0);
    const cy3 = part.bounds.center.y + part.transform.position.y + (bonePose?.positionOffset.y ?? 0);
    const cz3 = part.bounds.center.z + part.transform.position.z + (bonePose?.positionOffset.z ?? 0);

    const sw = Math.max(0.08, part.bounds.size.x * part.transform.scale.x);
    const sh = Math.max(0.08, part.bounds.size.y * part.transform.scale.y);
    const sd = Math.max(0.08, part.bounds.size.z * part.transform.scale.z);

    // Map model world coords (X: -0.9..0.9, Y: 0..2.1) into SVG panel
    const scale = 82;
    const originX = view === 'front' ? 105 : 315;
    const originY = 195;

    const hCoord = view === 'front' ? cx3 : cz3;
    const width2d = (view === 'front' ? sw : sd) * scale;
    const height2d = sh * scale;

    const sx = originX + hCoord * scale;
    const sy = originY - cy3 * scale;
    const angle = view === 'front' ? -totalRotZ : totalRotX;

    const tag: PartTag | null = part.tag;
    const stroke = tag ? PART_TAG_INFO[tag].colorHex : part.colorHex;
    const label = tag ?? part.name.slice(0, 6);

    return {
      id: part.id,
      x: sx - width2d * 0.5,
      y: sy - height2d * 0.5,
      w: width2d,
      h: height2d,
      cx: sx,
      cy: sy,
      angle,
      stroke,
      label,
    };
  };

  const visibleParts = model.parts.filter((p) => p.visible);
  const frontBoxes = visibleParts.map((p) => projectBox(p, 'front'));
  const sideBoxes = visibleParts.map((p) => projectBox(p, 'side'));

  const renderRects = (boxes: ReturnType<typeof projectBox>[]) =>
    boxes
      .map(
        (b) => `
      <g transform="rotate(${b.angle.toFixed(1)} ${b.cx.toFixed(1)} ${b.cy.toFixed(1)})">
        <rect x="${b.x.toFixed(1)}" y="${b.y.toFixed(1)}" width="${b.w.toFixed(1)}" height="${b.h.toFixed(1)}"
          rx="2" fill="${b.stroke}" fill-opacity="0.22" stroke="${b.stroke}" stroke-width="1.5" />
        <text x="${b.cx.toFixed(1)}" y="${(b.cy + 3).toFixed(1)}" text-anchor="middle"
          font-family="monospace" font-size="9" font-weight="600" fill="#F1F3FA">${escapeXml(b.label)}</text>
      </g>`,
      )
      .join('');

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}">
    <rect width="${W}" height="${H}" fill="#0E1019" rx="8"/>
    <line x1="210" y1="12" x2="210" y2="${H - 12}" stroke="#23273B" stroke-dasharray="4 4"/>
    <line x1="20" y1="195" x2="190" y2="195" stroke="#2D324A" stroke-width="1"/>
    <line x1="230" y1="195" x2="400" y2="195" stroke="#2D324A" stroke-width="1"/>
    <text x="16" y="20" font-family="sans-serif" font-size="10" fill="#A4ACC4">Front Target (Instant AI View)</text>
    <text x="226" y="20" font-family="sans-serif" font-size="10" fill="#A4ACC4">Side Target (Instant AI View)</text>
    ${renderRects(frontBoxes)}
    ${renderRects(sideBoxes)}
  </svg>`;
}

function escapeXml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}
