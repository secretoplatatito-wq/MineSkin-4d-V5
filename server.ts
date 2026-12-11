import 'dotenv/config';
import express, { type Request, type Response } from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { createServer as createViteServer } from 'vite';
import { GoogleGenAI, Type, type FunctionDeclaration } from '@google/genai';
import { detectAiConnection, renderInstantAiVisualizationSvg } from './src/core/aiDetector';
import { evaluateAllBonesForMode } from './src/core/animationEngine';
import { applyAiActions, createInitialStudioState } from './src/core/studioReducer';
import type { AiToolAction, StudioProjectState } from './src/core/types';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT ?? 3000);
const isProd = process.env.NODE_ENV === 'production';

// Shared live studio state synchronized with connected browser studio & external MCP/AI clients
let serverStudioState: StudioProjectState = createInitialStudioState();
const sseClients = new Set<Response>();

function broadcastStudioEvent(event: string, data: unknown) {
  const payload = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const res of sseClients) {
    res.write(payload);
  }
}

function buildSceneSummary(state: StudioProjectState) {
  const poses = evaluateAllBonesForMode(
    state.model.bones,
    state.animationMode,
    state.defaultMinecraftAnim,
    state.editedDefaultAnim,
    state.customAnimation,
    state.manualTimeSec ?? 0,
  );
  const instantSvg = renderInstantAiVisualizationSvg(state.model, poses);

  return {
    modelName: state.model.name,
    rigMode: state.model.rigMode,
    animationMode: state.animationMode,
    defaultMinecraftAnim: state.defaultMinecraftAnim,
    editedDefaultAnim: state.editedDefaultAnim,
    customAnimation: state.customAnimation,
    playbackPlaying: state.playbackPlaying,
    playbackSpeed: state.playbackSpeed,
    partTagLegend: {
      L1: 'Leg Left (leftLeg)',
      L2: 'Leg Right (rightLeg)',
      T: 'Torso (body)',
      H: 'Head (head)',
      A1: 'Arm Left (leftArm)',
      A2: 'Arm Right (rightArm)',
    },
    parts: state.model.parts.map((p) => ({
      id: p.id,
      name: p.name,
      tag: p.tag,
      assignedBoneId: p.assignedBoneId,
      visible: p.visible,
      bounds: p.bounds,
      transform: p.transform,
    })),
    bones: state.model.bones.map((b) => ({
      id: b.id,
      name: b.name,
      tag: b.tag,
      parentId: b.parentId,
      pivot: b.pivot,
      rotationDeg: b.rotationDeg,
      positionOffset: b.positionOffset,
    })),
    instantSvg,
  };
}

const STUDIO_TOOL_SPECS = [
  {
    name: 'inspect_scene',
    description:
      'Inspect all 3D parts, L1/L2/T/H/A1/A2 tags, bones, animation modes, and receive an instant SVG visualization of the target pose.',
    parameters: {
      type: 'object',
      properties: {},
    },
  },
  {
    name: 'tag_or_rename_part',
    description:
      'Categorize and optionally rename a mesh part using MineSkin 4D part codes: L1 (Leg Left), L2 (Leg Right), T (Torso), H (Head), A1 (Arm Left), A2 (Arm Right). Multiple parts can share the same tag (e.g. two H parts).',
    parameters: {
      type: 'object',
      properties: {
        part: { type: 'string', description: 'Part id, name (e.g. handle3_handle3mtl), or existing tag.' },
        tag: { type: 'string', description: 'Target tag: L1, L2, T, H, A1, or A2.' },
        exactTagName: { type: 'boolean', description: 'If true, renames the part directly to the tag (e.g. L1).' },
      },
      required: ['part', 'tag'],
    },
  },
  {
    name: 'move_or_rotate_part',
    description:
      'Move, rotate, or scale any part or tag group (L1, L2, T, H, A1, A2). The AI sees the target instantly while the 3D Studio glides smoothly to it.',
    parameters: {
      type: 'object',
      properties: {
        part: { type: 'string', description: 'Part id, part name, or tag (L1, L2, T, H, A1, A2).' },
        position: {
          type: 'object',
          properties: { x: { type: 'number' }, y: { type: 'number' }, z: { type: 'number' } },
        },
        rotationDeg: {
          type: 'object',
          properties: { x: { type: 'number' }, y: { type: 'number' }, z: { type: 'number' } },
        },
        scale: {
          type: 'object',
          properties: { x: { type: 'number' }, y: { type: 'number' }, z: { type: 'number' } },
        },
      },
      required: ['part'],
    },
  },
  {
    name: 'pose_bone',
    description:
      'Rotate or offset an independent bone (H, T, A1, A2, L1, L2 or bone_H, bone_T, etc.).',
    parameters: {
      type: 'object',
      properties: {
        bone: { type: 'string', description: 'Tag (H, T, A1, A2, L1, L2) or bone id/name.' },
        rotationDeg: {
          type: 'object',
          properties: { x: { type: 'number' }, y: { type: 'number' }, z: { type: 'number' } },
        },
        positionOffset: {
          type: 'object',
          properties: { x: { type: 'number' }, y: { type: 'number' }, z: { type: 'number' } },
        },
      },
      required: ['bone'],
    },
  },
  {
    name: 'auto_segment_parts',
    description:
      'Split merged multi-island meshes into independent parts without broken parenting and optionally auto-tag them.',
    parameters: {
      type: 'object',
      properties: {
        autoTag: { type: 'boolean', description: 'Whether to auto-tag separated islands into L1/L2/T/H/A1/A2.' },
      },
    },
  },
  {
    name: 'set_animation_mode',
    description:
      'Switch between the 3 Animation Editor modes: MINECRAFT_DEFAULT, MINECRAFT_EDITED_DEFAULT, or CUSTOM, and optionally pick the base Minecraft animation (REST, IDLE, WALK, RUN, JUMP, ARM_SWING, SNEAK, FLY_GLIDE).',
    parameters: {
      type: 'object',
      properties: {
        mode: { type: 'string', description: 'MINECRAFT_DEFAULT | MINECRAFT_EDITED_DEFAULT | CUSTOM' },
        defaultAnimation: { type: 'string', description: 'REST | IDLE | WALK | RUN | JUMP | ARM_SWING | SNEAK | FLY_GLIDE' },
      },
      required: ['mode'],
    },
  },
  {
    name: 'edit_default_minecraft_animation',
    description:
      'Customize the Edited Default Minecraft Animation for a specific tag (H, T, A1, A2, L1, L2) with rotation offsets, amplitude scale, speed scale, or base preset.',
    parameters: {
      type: 'object',
      properties: {
        baseAnim: { type: 'string', description: 'REST | IDLE | WALK | RUN | JUMP | ARM_SWING | SNEAK | FLY_GLIDE' },
        target: { type: 'string', description: 'Part tag: H, T, A1, A2, L1, or L2.' },
        amplitudeScale: { type: 'number', description: 'Motion multiplier (e.g. 1.5 for 150%, 0 to freeze).' },
        speedScale: { type: 'number', description: 'Speed multiplier (0.2 to 2.5).' },
        rotationOffsetDeg: {
          type: 'object',
          properties: { x: { type: 'number' }, y: { type: 'number' }, z: { type: 'number' } },
        },
      },
      required: ['target'],
    },
  },
  {
    name: 'upsert_custom_animation_track',
    description:
      'Create or update a Custom Animation track on any bone/tag with procedural preset (STATIC, FLAP_WINGS, SPIN_WHEELS, SWORD_SLASH, PULSE_SPIKES, SWAY_TAIL_CAPE, BOB_HOVER), axis (X, Y, Z), speed, and amplitudeDeg.',
    parameters: {
      type: 'object',
      properties: {
        bone: { type: 'string', description: 'Tag (H, T, A1, A2, L1, L2) or boneId.' },
        preset: { type: 'string' },
        axis: { type: 'string', description: 'X | Y | Z' },
        speed: { type: 'number' },
        amplitudeDeg: { type: 'number' },
      },
      required: ['bone', 'preset'],
    },
  },
  {
    name: 'control_playback',
    description: 'Play/pause animation, adjust playback speed, or reset all custom pose transforms.',
    parameters: {
      type: 'object',
      properties: {
        playing: { type: 'boolean' },
        speed: { type: 'number' },
        resetPoses: { type: 'boolean' },
      },
    },
  },
] as const;

function toolCallToActions(name: string, args: Record<string, unknown>): AiToolAction[] {
  switch (name) {
    case 'tag_or_rename_part':
      return [{ type: 'TAG_PART', payload: args }];
    case 'move_or_rotate_part':
      return [{ type: 'SET_PART_TRANSFORM', payload: args }];
    case 'pose_bone':
      return [{ type: 'SET_BONE_POSE', payload: args }];
    case 'auto_segment_parts':
      return [{ type: 'AUTO_SEGMENT', payload: args }];
    case 'set_animation_mode': {
      const list: AiToolAction[] = [{ type: 'SET_ANIMATION_MODE', payload: { mode: args.mode } }];
      if (args.defaultAnimation) {
        list.push({ type: 'SET_DEFAULT_ANIM', payload: { animation: args.defaultAnimation } });
      }
      return list;
    }
    case 'edit_default_minecraft_animation':
      return [{ type: 'EDIT_DEFAULT_ANIM_OVERRIDE', payload: args }];
    case 'upsert_custom_animation_track':
      return [{ type: 'UPSERT_CUSTOM_TRACK', payload: args }];
    case 'control_playback': {
      const list: AiToolAction[] = [{ type: 'SET_PLAYBACK', payload: args }];
      if (args.resetPoses) list.push({ type: 'RESET_POSES', payload: {} });
      return list;
    }
    default:
      return [];
  }
}

function toGeminiFunctionDeclarations(): FunctionDeclaration[] {
  const mapPropType = (t: string): Type => {
    if (t === 'number') return Type.NUMBER;
    if (t === 'boolean') return Type.BOOLEAN;
    if (t === 'object') return Type.OBJECT;
    return Type.STRING;
  };

  const convertSchema = (schema: Record<string, unknown>): Record<string, unknown> => {
    const props = (schema.properties ?? {}) as Record<string, Record<string, unknown>>;
    const outProps: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(props)) {
      if (v.type === 'object' && v.properties) {
        outProps[k] = {
          type: Type.OBJECT,
          description: v.description,
          properties: convertSchema(v).properties,
        };
      } else {
        outProps[k] = {
          type: mapPropType(String(v.type ?? 'string')),
          description: v.description,
        };
      }
    }
    return {
      type: Type.OBJECT,
      properties: outProps,
      ...(Array.isArray(schema.required) ? { required: schema.required } : {}),
    };
  };

  return STUDIO_TOOL_SPECS.map((spec) => ({
    name: spec.name,
    description: spec.description,
    parameters: convertSchema(spec.parameters as unknown as Record<string, unknown>) as FunctionDeclaration['parameters'],
  }));
}

async function runBuiltInGeminiDirector(
  prompt: string,
  state: StudioProjectState,
): Promise<{ reply: string; actions: AiToolAction[] }> {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error(
      'GEMINI_API_KEY is not configured in Secrets. Configure it in Settings > Secrets to use built-in AI Studio Gemini.',
    );
  }

  const ai = new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });

  const sceneSummary = buildSceneSummary(state);
  const systemInstruction = `You are the MineSkin 4D Studio AI Director. You have full real-time control over the 3D Minecraft character studio.
Part-Tag System:
- L1 = Leg Left (leftLeg)
- L2 = Leg Right (rightLeg)
- T = Torso (body)
- H = Head (head)
- A1 = Arm Left (leftArm)
- A2 = Arm Right (rightArm)
Multiple parts can share the same tag (for example two parts categorized as H).
When you call tools to tag, move, rotate, or animate parts/bones, your view updates instantly while the 3D Studio glides smoothly.
Always issue the appropriate tool calls for the user's request, then summarize concisely what you moved/tagged/animated.`;

  const userContext = `Current Scene State (JSON):
${JSON.stringify({
    modelName: sceneSummary.modelName,
    rigMode: sceneSummary.rigMode,
    animationMode: sceneSummary.animationMode,
    defaultMinecraftAnim: sceneSummary.defaultMinecraftAnim,
    parts: sceneSummary.parts.map((p) => ({
      id: p.id,
      name: p.name,
      tag: p.tag,
      transform: p.transform,
      center: p.bounds.center,
    })),
    bones: sceneSummary.bones.map((b) => ({
      id: b.id,
      name: b.name,
      tag: b.tag,
      rotationDeg: b.rotationDeg,
    })),
  })}

User Command: ${prompt}`;

  const response = await ai.models.generateContent({
    model: 'gemini-4-hydrogen',
    contents: userContext,
    config: {
      systemInstruction,
      tools: [{ functionDeclarations: toGeminiFunctionDeclarations() }],
    },
  });

  const calls = response.functionCalls ?? [];
  const actions: AiToolAction[] = [];
  for (const fc of calls) {
    if (!fc.name) continue;
    const args = (fc.args ?? {}) as Record<string, unknown>;
    actions.push(...toolCallToActions(fc.name, args));
  }

  const text = response.text?.trim();
  const reply =
    text ||
    (actions.length > 0
      ? `Executed ${actions.length} studio command(s) cleanly.`
      : 'Inspected the studio scene.');

  return { reply, actions };
}

async function runExternalAiProvider(
  providerInput: string,
  externalToken: string | undefined,
  customEndpoint: string | undefined,
  customModel: string | undefined,
  prompt: string,
  state: StudioProjectState,
): Promise<{ reply: string; actions: AiToolAction[]; detected: ReturnType<typeof detectAiConnection> }> {
  const detected = detectAiConnection(providerInput);
  const endpoint = customEndpoint?.trim() || detected.defaultEndpoint;
  const model = customModel?.trim() || detected.defaultModel;
  const sceneSummary = buildSceneSummary(state);

  if (detected.provider === 'aistudio' || (detected.provider === 'gemini' && !externalToken)) {
    const res = await runBuiltInGeminiDirector(prompt, state);
    return { ...res, detected };
  }

  if (detected.provider === 'gemini' && externalToken) {
    const geminiUrl = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(externalToken)}`;
    const resp = await fetch(geminiUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [
          {
            role: 'user',
            parts: [
              {
                text: `Respond with JSON { "reply": string, "toolCalls": [{ "name": string, "args": object }] } using tools ${JSON.stringify(STUDIO_TOOL_SPECS)}. Scene: ${JSON.stringify(sceneSummary.parts.map((p) => ({ name: p.name, tag: p.tag })))}. Command: ${prompt}`,
              },
            ],
          },
        ],
        generationConfig: { responseMimeType: 'application/json' },
      }),
    });
    if (!resp.ok) {
      throw new Error(`Gemini API responded with ${resp.status}: ${await resp.text()}`);
    }
    const data = (await resp.json()) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    };
    const rawText = data.candidates?.[0]?.content?.parts?.[0]?.text ?? '{}';
    const parsed = JSON.parse(rawText) as {
      reply?: string;
      toolCalls?: Array<{ name: string; args: Record<string, unknown> }>;
    };
    const actions: AiToolAction[] = [];
    for (const tc of parsed.toolCalls ?? []) {
      actions.push(...toolCallToActions(tc.name, tc.args ?? {}));
    }
    return { reply: parsed.reply ?? 'Executed Gemini command.', actions, detected };
  }

  if (detected.provider === 'claude') {
    if (!externalToken) {
      throw new Error('Provide an Anthropic token or use an MCP server URL to invoke external Claude.');
    }
    const resp = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': externalToken,
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify({
        model,
        max_tokens: 1024,
        system:
          'You control MineSkin 4D Studio. Parts use L1 (left leg), L2 (right leg), T (torso), H (head), A1 (left arm), A2 (right arm). Call tools to move, tag, or animate parts.',
        tools: STUDIO_TOOL_SPECS.map((t) => ({
          name: t.name,
          description: t.description,
          input_schema: t.parameters,
        })),
        messages: [
          {
            role: 'user',
            content: `Scene parts: ${JSON.stringify(sceneSummary.parts.map((p) => ({ id: p.id, name: p.name, tag: p.tag, transform: p.transform })))}\nAnimation mode: ${sceneSummary.animationMode}\n\nRequest: ${prompt}`,
          },
        ],
      }),
    });
    if (!resp.ok) {
      throw new Error(`Claude API responded with ${resp.status}: ${await resp.text()}`);
    }
    const data = (await resp.json()) as {
      content?: Array<{ type: string; text?: string; name?: string; input?: Record<string, unknown> }>;
    };
    const actions: AiToolAction[] = [];
    const texts: string[] = [];
    for (const block of data.content ?? []) {
      if (block.type === 'text' && block.text) texts.push(block.text);
      if (block.type === 'tool_use' && block.name) {
        actions.push(...toolCallToActions(block.name, block.input ?? {}));
      }
    }
    return {
      reply: texts.join(' ').trim() || `Claude executed ${actions.length} tool call(s).`,
      actions,
      detected,
    };
  }

  if (detected.provider === 'mcp') {
    // Call external MCP endpoint or local studio MCP endpoint via JSON-RPC 2.0
    const targetUrl =
      endpoint.startsWith('/') ? `http://127.0.0.1:${PORT}${endpoint}` : endpoint;
    const rpcResp = await fetch(targetUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(externalToken ? { Authorization: `Bearer ${externalToken}` } : {}),
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: Date.now(),
        method: 'tools/list',
        params: {},
      }),
    });
    if (!rpcResp.ok) {
      throw new Error(`MCP server responded with ${rpcResp.status}`);
    }
    const rpcData = (await rpcResp.json()) as {
      result?: { tools?: Array<{ name: string }> };
    };
    const toolCount = rpcData.result?.tools?.length ?? 0;

    // Also run AI Studio planner if GEMINI_API_KEY is available so natural-language prompt turns into live MCP tool calls
    if (process.env.GEMINI_API_KEY) {
      const planned = await runBuiltInGeminiDirector(prompt, state);
      return {
        reply: `[MCP Connected · ${toolCount} tools] ${planned.reply}`,
        actions: planned.actions,
        detected,
      };
    }
    return {
      reply: `Connected to MCP endpoint (${toolCount} tools discovered). Send structured JSON-RPC tool calls to /api/mcp.`,
      actions: [],
      detected,
    };
  }

  // OpenAI / ChatGPT / OpenRouter / Groq / DeepSeek / Ollama / Custom OpenAI-compatible
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (externalToken) headers.Authorization = `Bearer ${externalToken}`;

  const resp = await fetch(endpoint, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      model,
      messages: [
        {
          role: 'system',
          content:
            'You control MineSkin 4D Studio. Part tags: L1 (Leg Left), L2 (Leg Right), T (Torso), H (Head), A1 (Arm Left), A2 (Arm Right). Use the provided tools to modify the 3D character.',
        },
        {
          role: 'user',
          content: `Parts: ${JSON.stringify(sceneSummary.parts.map((p) => ({ id: p.id, name: p.name, tag: p.tag, transform: p.transform })))}\nAnimation Mode: ${sceneSummary.animationMode}\n\nCommand: ${prompt}`,
        },
      ],
      tools: STUDIO_TOOL_SPECS.map((t) => ({
        type: 'function',
        function: {
          name: t.name,
          description: t.description,
          parameters: t.parameters,
        },
      })),
    }),
  });
  if (!resp.ok) {
    throw new Error(`${detected.label} responded with ${resp.status}: ${await resp.text()}`);
  }
  const data = (await resp.json()) as {
    choices?: Array<{
      message?: {
        content?: string;
        tool_calls?: Array<{ function?: { name?: string; arguments?: string } }>;
      };
    }>;
  };
  const msg = data.choices?.[0]?.message;
  const actions: AiToolAction[] = [];
  for (const tc of msg?.tool_calls ?? []) {
    const fnName = tc.function?.name;
    if (!fnName) continue;
    let args: Record<string, unknown> = {};
    try {
      args = tc.function?.arguments ? (JSON.parse(tc.function.arguments) as Record<string, unknown>) : {};
    } catch {
      args = {};
    }
    actions.push(...toolCallToActions(fnName, args));
  }
  return {
    reply: msg?.content?.trim() || `${detected.label} executed ${actions.length} tool call(s).`,
    actions,
    detected,
  };
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '10mb' }));

  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({ ok: true, service: 'MineSkin 4D Studio', aiStudioReady: Boolean(process.env.GEMINI_API_KEY) });
  });

  // Sync studio state between browser and backend
  app.get('/api/studio/state', (_req: Request, res: Response) => {
    res.json(buildSceneSummary(serverStudioState));
  });

  app.post('/api/studio/state', (req: Request, res: Response) => {
    const incoming = req.body as Partial<StudioProjectState>;
    if (incoming && incoming.model && Array.isArray(incoming.model.parts)) {
      serverStudioState = {
        ...serverStudioState,
        ...incoming,
      };
    }
    res.json({ ok: true, partCount: serverStudioState.model.parts.length });
  });

  // Live SSE stream so external MCP/REST calls immediately move parts in the open browser studio
  app.get('/api/studio/events', (req: Request, res: Response) => {
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders();
    sseClients.add(res);
    res.write(`event: connected\ndata: ${JSON.stringify({ ok: true })}\n\n`);
    req.on('close', () => {
      sseClients.delete(res);
    });
  });

  // Direct REST action endpoint for external AI integrations
  app.post('/api/studio/command', (req: Request, res: Response) => {
    const actions = Array.isArray(req.body?.actions) ? (req.body.actions as AiToolAction[]) : [];
    const provider = String(req.body?.provider ?? 'custom');
    const summary = String(req.body?.summary ?? 'External AI command applied');

    serverStudioState = applyAiActions(serverStudioState, actions);
    const scene = buildSceneSummary(serverStudioState);

    broadcastStudioEvent('ai_actions', {
      provider,
      summary,
      actions,
      instantSvg: scene.instantSvg,
    });

    res.json({ ok: true, actionsApplied: actions.length, scene });
  });

  // Auto-detect AI provider type from any endpoint, token prefix, model, or MCP config
  app.post('/api/ai/detect', (req: Request, res: Response) => {
    const input = String(req.body?.input ?? '');
    const result = detectAiConnection(input);
    res.json(result);
  });

  // Unified AI Director endpoint supporting built-in AI Studio Gemini + Claude + ChatGPT + MCP + Ollama + Custom
  app.post('/api/ai/command', async (req: Request, res: Response) => {
    try {
      const prompt = String(req.body?.prompt ?? '').trim();
      if (!prompt) {
        res.status(400).json({ error: 'Prompt is required.' });
        return;
      }

      if (req.body?.state && req.body.state.model) {
        serverStudioState = req.body.state as StudioProjectState;
      }

      const connectionHint = String(req.body?.connectionInput ?? 'aistudio');
      const externalToken =
        typeof req.body?.externalToken === 'string' && req.body.externalToken.trim()
          ? req.body.externalToken.trim()
          : undefined;
      const customEndpoint =
        typeof req.body?.customEndpoint === 'string' ? req.body.customEndpoint : undefined;
      const customModel =
        typeof req.body?.customModel === 'string' ? req.body.customModel : undefined;

      const result = await runExternalAiProvider(
        connectionHint,
        externalToken,
        customEndpoint,
        customModel,
        prompt,
        serverStudioState,
      );

      if (result.actions.length > 0) {
        serverStudioState = applyAiActions(serverStudioState, result.actions);
      }
      const scene = buildSceneSummary(serverStudioState);

      if (result.actions.length > 0) {
        broadcastStudioEvent('ai_actions', {
          provider: result.detected.provider,
          summary: result.reply,
          actions: result.actions,
          instantSvg: scene.instantSvg,
        });
      }

      res.json({
        ok: true,
        detected: result.detected,
        reply: result.reply,
        actions: result.actions,
        instantSvg: scene.instantSvg,
        scene,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'AI command failed';
      res.status(500).json({ error: message });
    }
  });

  // Real MCP (Model Context Protocol) JSON-RPC 2.0 Server Endpoint
  app.get('/api/mcp', (_req: Request, res: Response) => {
    res.json({
      name: 'mineskin-4d-studio',
      protocolVersion: '2025-03-26',
      transport: 'http-jsonrpc',
      endpoint: '/api/mcp',
      tools: STUDIO_TOOL_SPECS,
    });
  });

  app.post('/api/mcp', (req: Request, res: Response) => {
    const rpc = req.body as {
      jsonrpc?: string;
      id?: string | number | null;
      method?: string;
      params?: Record<string, unknown>;
    };
    const id = rpc?.id ?? null;
    const method = rpc?.method ?? '';

    if (method === 'initialize') {
      res.json({
        jsonrpc: '2.0',
        id,
        result: {
          protocolVersion: '2025-03-26',
          capabilities: { tools: { listChanged: false }, resources: {} },
          serverInfo: { name: 'MineSkin 4D Studio MCP', version: '2.0.0' },
        },
      });
      return;
    }

    if (method === 'tools/list') {
      res.json({
        jsonrpc: '2.0',
        id,
        result: {
          tools: STUDIO_TOOL_SPECS.map((t) => ({
            name: t.name,
            description: t.description,
            inputSchema: t.parameters,
          })),
        },
      });
      return;
    }

    if (method === 'tools/call') {
      const params = rpc.params ?? {};
      const toolName = String(params.name ?? '');
      const args = (params.arguments ?? {}) as Record<string, unknown>;

      if (toolName === 'inspect_scene') {
        const scene = buildSceneSummary(serverStudioState);
        res.json({
          jsonrpc: '2.0',
          id,
          result: {
            content: [
              { type: 'text', text: JSON.stringify(scene) },
              { type: 'text', text: scene.instantSvg },
            ],
          },
        });
        return;
      }

      const actions = toolCallToActions(toolName, args);
      if (actions.length === 0) {
        res.json({
          jsonrpc: '2.0',
          id,
          error: { code: -32601, message: `Unknown MCP tool '${toolName}'` },
        });
        return;
      }

      serverStudioState = applyAiActions(serverStudioState, actions);
      const scene = buildSceneSummary(serverStudioState);
      broadcastStudioEvent('ai_actions', {
        provider: 'mcp',
        summary: `MCP tool '${toolName}' executed`,
        actions,
        instantSvg: scene.instantSvg,
      });

      res.json({
        jsonrpc: '2.0',
        id,
        result: {
          content: [
            {
              type: 'text',
              text: JSON.stringify({ ok: true, tool: toolName, sceneSummary: { parts: scene.parts, animationMode: scene.animationMode } }),
            },
            {
              type: 'text',
              text: scene.instantSvg,
            },
          ],
        },
      });
      return;
    }

    res.json({
      jsonrpc: '2.0',
      id,
      error: { code: -32601, message: `Unsupported MCP method '${method}'` },
    });
  });

  if (!isProd) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.get('*', (_req, res) => {
        res.sendFile(path.join(distDir, 'index.html'));
      });
    }
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`MineSkin 4D Studio running on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
