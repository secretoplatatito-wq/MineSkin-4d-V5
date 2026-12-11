import test from 'node:test';
import assert from 'node:assert/strict';
import JSZip from 'jszip';
import {
  parsePartTagFromName,
  runAutoSegmentAndIndependentRig,
  splitConnectedIslands,
} from './partTags';
import {
  createDefaultEditedAnimConfig,
  dampPartTransform,
  evaluateAllBonesForMode,
} from './animationEngine';
import { detectAiConnection, renderInstantAiVisualizationSvg } from './aiDetector';
import {
  createHandleRigTestModel,
  createSingleMeshMascotModel,
} from './starterModels';
import { applyAiActions, createInitialStudioState } from './studioReducer';
import {
  buildModelFromSkinTexture,
  parseObjText,
  parseZipOrMcpack,
} from './modelImporters';
import {
  decodeImageBytesToRgba,
  encodePngRgba,
  pngBytesToDataUrl,
} from './pngCodec';
import {
  convertModelToBedrock,
  createConversionProfile,
} from './bedrockConverter';
import {
  buildBedrockAnimationJson,
  buildMcpackBlob,
} from './bedrockExporter';
import {
  assessBedrockCompatibility,
  normalizeBedrockVersion,
} from './compatibility';

test('parsePartTagFromName parses L1/L2/T/H/A1/A2 and ignores handle3_handle3mtl', () => {
  assert.equal(parsePartTagFromName('L1'), 'L1');
  assert.equal(parsePartTagFromName('l2_boot'), 'L2');
  assert.equal(parsePartTagFromName('T_armor'), 'T');
  assert.equal(parsePartTagFromName('H_visor'), 'H');
  assert.equal(parsePartTagFromName('[A1] left_arm'), 'A1');
  assert.equal(parsePartTagFromName('arm_A2'), 'A2');
  // Critical fix: handle3_handle3mtl must NOT match H or SWORD!
  assert.equal(parsePartTagFromName('handle3_handle3mtl'), null);
  assert.equal(parsePartTagFromName('hat_brim'), null);
});

test('buildTagRig allows multiple parts categorized as H and keeps limbs independent', () => {
  const model = createHandleRigTestModel();
  const headParts = model.parts.filter((p) => p.tag === 'H');
  assert.equal(headParts.length, 2, 'Two parts should be categorized as H');
  assert.equal(headParts[0].assignedBoneId, 'bone_H');
  assert.equal(headParts[1].assignedBoneId, 'bone_H');

  // In independent mode, all 6 bones parent directly to bone_root so T never drags H/A1/A2
  const boneH = model.bones.find((b) => b.id === 'bone_H');
  const boneA1 = model.bones.find((b) => b.id === 'bone_A1');
  const boneT = model.bones.find((b) => b.id === 'bone_T');
  assert.equal(boneH?.parentId, 'bone_root');
  assert.equal(boneA1?.parentId, 'bone_root');
  assert.equal(boneT?.parentId, 'bone_root');
});

test('splitConnectedIslands splits single mesh into 6 independent unparented parts', () => {
  const single = createSingleMeshMascotModel();
  assert.equal(single.parts.length, 1);

  const islands = splitConnectedIslands(single.parts[0]);
  assert.equal(islands.length, 6);
  for (const isl of islands) {
    assert.equal(isl.assignedBoneId, null);
    assert.equal(isl.tag, null);
  }

  const auto = runAutoSegmentAndIndependentRig(single, true);
  assert.equal(auto.parts.length, 6);
  const tags = new Set(auto.parts.map((p) => p.tag));
  assert.deepEqual(tags, new Set(['H', 'T', 'A1', 'A2', 'L1', 'L2']));
});

test('3 animation modes evaluate cleanly including Edited Default Minecraft Animation', () => {
  const state = createInitialStudioState();
  const t = 0.35;

  const defPoses = evaluateAllBonesForMode(
    state.model.bones,
    'MINECRAFT_DEFAULT',
    'WALK',
    state.editedDefaultAnim,
    state.customAnimation,
    t,
  );
  assert.notEqual(defPoses.bone_L1.rotationDeg.x, 0);

  const editedCfg = createDefaultEditedAnimConfig();
  editedCfg.baseAnim = 'WALK';
  editedCfg.overrides.L1.amplitudeScale = 2.0;
  editedCfg.overrides.L1.rotationOffsetDeg = { x: 15, y: 0, z: 0 };

  const editedPoses = evaluateAllBonesForMode(
    state.model.bones,
    'MINECRAFT_EDITED_DEFAULT',
    'WALK',
    editedCfg,
    state.customAnimation,
    t,
  );
  const expectedL1X = defPoses.bone_L1.rotationDeg.x * 2.0 + 15;
  assert.ok(Math.abs(editedPoses.bone_L1.rotationDeg.x - expectedL1X) < 1e-4);

  const customPoses = evaluateAllBonesForMode(
    state.model.bones,
    'CUSTOM',
    'WALK',
    editedCfg,
    state.customAnimation,
    t,
  );
  assert.notEqual(customPoses.bone_A2.rotationDeg.x, 0);
});

test('dampPartTransform glides smoothly toward target rather than snapping', () => {
  const current = {
    position: { x: 0, y: 0, z: 0 },
    rotationDeg: { x: 0, y: 0, z: 0 },
    scale: { x: 1, y: 1, z: 1 },
  };
  const target = {
    position: { x: 0.5, y: 0, z: 0 },
    rotationDeg: { x: 60, y: 0, z: 0 },
    scale: { x: 1, y: 1, z: 1 },
  };

  const step1 = dampPartTransform(current, target, 8, 1 / 60);
  assert.equal(step1.settled, false);
  assert.ok(step1.next.rotationDeg.x > 0 && step1.next.rotationDeg.x < 60);
  assert.ok(step1.next.position.x > 0 && step1.next.position.x < 0.5);
});

test('detectAiConnection auto-detects Claude, Gemini, AI Studio, ChatGPT, MCP, Ollama, etc.', () => {
  assert.equal(detectAiConnection('sk-ant-api03-1234567890').provider, 'claude');
  assert.equal(detectAiConnection('https://api.anthropic.com/v1/messages').provider, 'claude');
  assert.equal(detectAiConnection('AIzaSyD1234567890abcdef').provider, 'gemini');
  assert.equal(detectAiConnection('aistudio').provider, 'aistudio');
  assert.equal(detectAiConnection('sk-proj-abc123456789').provider, 'chatgpt');
  assert.equal(detectAiConnection('https://api.openai.com/v1/chat/completions').provider, 'chatgpt');
  assert.equal(detectAiConnection('http://localhost:3000/api/mcp').provider, 'mcp');
  assert.equal(detectAiConnection('{"mcpServers":{"mineskin":{}}}').provider, 'mcp');
  assert.equal(detectAiConnection('http://localhost:11434/v1').provider, 'ollama');
  assert.equal(detectAiConnection('sk-or-v1-1234567').provider, 'openrouter');
});

test('AI actions rename handle3_handle3mtl to L1, move/rotate smoothly, and generate instant SVG', () => {
  const s0 = createInitialStudioState();
  const s1 = applyAiActions(s0, [
    { type: 'TAG_PART', payload: { part: 'handle3_handle3mtl', tag: 'L1', exactTagName: true } },
    { type: 'SET_PART_TRANSFORM', payload: { part: 'L1', rotationDeg: { x: -35, y: 0, z: 10 } } },
    {
      type: 'EDIT_DEFAULT_ANIM_OVERRIDE',
      payload: { baseAnim: 'RUN', target: 'A1', amplitudeScale: 1.5, rotationOffsetDeg: { x: 0, y: 0, z: 25 } },
    },
  ]);

  const renamed = s1.model.parts.find((p) => p.id === 'part_handle3');
  assert.equal(renamed?.name, 'L1');
  assert.equal(renamed?.tag, 'L1');
  assert.equal(renamed?.assignedBoneId, 'bone_L1');
  assert.equal(renamed?.transform.rotationDeg.x, -35);
  assert.equal(s1.animationMode, 'MINECRAFT_EDITED_DEFAULT');
  assert.equal(s1.editedDefaultAnim.baseAnim, 'RUN');

  const poses = evaluateAllBonesForMode(
    s1.model.bones,
    s1.animationMode,
    s1.defaultMinecraftAnim,
    s1.editedDefaultAnim,
    s1.customAnimation,
    0.2,
  );
  const svg = renderInstantAiVisualizationSvg(s1.model, poses);
  assert.ok(svg.includes('<svg'));
  assert.ok(svg.includes('>L1<'));
});

test('parseObjText imports OBJ parts cleanly with handle3_handle3mtl untagged until tagged', () => {
  const obj = `
o handle3_handle3mtl
v 0 0 0
v 1 0 0
v 1 1 0
v 0 1 0
f 1 2 3 4
o H_visor
v 0 1 0
v 1 1 0
v 1 2 0
f 5 6 7
`;
  const model = parseObjText('test.obj', obj);
  assert.equal(model.parts.length, 2);
  assert.equal(model.parts[0].name, 'handle3_handle3mtl');
  assert.equal(model.parts[0].tag, null);
  assert.equal(model.parts[1].tag, 'H');
});

test('pngCodec encodes & decodes RGBA PNGs and buildModelFromSkinTexture detects 4D hat layer', async () => {
  const rgba = new Uint8Array(64 * 64 * 4);
  // Paint inner head at (8,8) and hat layer at (40,8)
  const setPx = (x: number, y: number, r: number, g: number, b: number, a = 255) => {
    const i = (y * 64 + x) * 4;
    rgba[i] = r;
    rgba[i + 1] = g;
    rgba[i + 2] = b;
    rgba[i + 3] = a;
  };
  setPx(8, 8, 56, 189, 248);
  setPx(40, 8, 157, 108, 255);

  const pngBytes = encodePngRgba(64, 64, rgba);
  const decoded = await decodeImageBytesToRgba(pngBytes, 'image/png');
  assert.ok(decoded !== null);
  assert.equal(decoded.width, 64);
  assert.equal(decoded.height, 64);
  assert.equal(decoded.rgba[(8 * 64 + 8) * 4], 56);
  assert.equal(decoded.rgba[(8 * 64 + 40) * 4], 157);

  const skinModel = buildModelFromSkinTexture('test_skin.png', {
    id: 'tex_test',
    name: 'test_skin.png',
    width: 64,
    height: 64,
    rgba: decoded.rgba,
    dataUrl: pngBytesToDataUrl(pngBytes),
    hasTransparency: true,
  });

  assert.equal(skinModel.sourceFormat, 'IMAGE');
  assert.ok(skinModel.parts.some((p) => p.name === 'H_hat_layer'));
  assert.ok(skinModel.parts.every((p) => Boolean(p.textureDataUrl)));
});

test('convertModelToBedrock voxelizes unified complex mesh into multiple 3D cuboids (not 1 block)', () => {
  const single = createSingleMeshMascotModel();
  const profile = createConversionProfile('ENHANCED_4D');
  const res = convertModelToBedrock(single, profile);
  assert.ok(res.totalCubes >= 6, `Expected >= 6 voxel cuboids, got ${res.totalCubes}`);
  assert.ok(res.atlasPng.length > 200);
});

test('4D Skin Pack and Experimental Player RP export complete Skins4D/Bedrock 1.26.66 files and round-trip via parseZipOrMcpack', async () => {
  const state = applyAiActions(createInitialStudioState(), [
    { type: 'TAG_PART', payload: { part: 'handle3_handle3mtl', tag: 'L1', exactTagName: true } },
  ]);

  // Check Bedrock 1.26.66 compatibility normalization
  assert.equal(normalizeBedrockVersion('1.26.66'), '26.66');
  const compat = assessBedrockCompatibility('1.26.66', 'SKIN_PACK_4D');
  assert.equal(compat.normalizedVersion, '26.66');
  assert.ok(compat.tips.some((t) => t.includes('Only Allow Trusted Skins')));

  // Check animation JSON includes override_previous_animation: true
  const animObj = JSON.parse(buildBedrockAnimationJson(state)) as {
    animations: Record<string, { override_previous_animation?: boolean; bones: Record<string, unknown> }>;
  };
  const firstAnim = Object.values(animObj.animations)[0];
  assert.equal(firstAnim.override_previous_animation, true);
  assert.ok('leftLeg' in firstAnim.bones);

  // Build 4D Skin Pack (.mcpack)
  const blob4d = await buildMcpackBlob(state, 'SKIN_PACK_4D');
  const buf4d = await blob4d.arrayBuffer();
  const zip4d = await JSZip.loadAsync(buf4d);
  assert.ok(zip4d.file('manifest.json'));
  assert.ok(zip4d.file('skins.json'));
  assert.ok(zip4d.file('geometry.json'));
  assert.ok(zip4d.file('animations.json'));
  const skinsJson = JSON.parse(await zip4d.file('skins.json')!.async('string')) as {
    skins: Array<{ enable_attachables?: boolean; texture?: string; geometry?: string }>;
  };
  assert.equal(skinsJson.skins[0].enable_attachables, true);
  assert.ok(zip4d.file(skinsJson.skins[0].texture!));

  // Re-import the .mcpack back into MineSkin 4D Studio
  const reimported = await parseZipOrMcpack('exported_4d.mcpack', buf4d);
  assert.equal(reimported.parts.length, 6);
  assert.ok(reimported.primaryTexture !== null);

  // Build Experimental Player RP (.mcpack)
  const blobRp = await buildMcpackBlob(state, 'EXPERIMENTAL_PLAYER_RP');
  const zipRp = await JSZip.loadAsync(await blobRp.arrayBuffer());
  assert.ok(zipRp.file('entity/player.entity.json'));
  assert.ok(zipRp.file('models/entity/player.geo.json'));
  assert.ok(zipRp.file('animations/player.mineskin.animation.json'));
  assert.ok(zipRp.file('textures/entity/mineskin_custom.png'));
});
