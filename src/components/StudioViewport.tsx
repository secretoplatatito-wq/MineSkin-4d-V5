import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { Pause, Play, RotateCcw } from 'lucide-react';
import {
  dampPartTransform,
  dampVec3,
  evaluateAllBonesForMode,
} from '../core/animationEngine';
import { PART_TAG_INFO } from '../core/partTags';
import type {
  EvaluatedBonePose,
  PartTransform,
  StudioProjectState,
  Vec3,
} from '../core/types';

interface StudioViewportProps {
  state: StudioProjectState;
  onSelectPart: (partId: string) => void;
  onTogglePlay: () => void;
}

interface ProjectedTagBadge {
  partId: string;
  label: string;
  colorHex: string;
  x: number;
  y: number;
  selected: boolean;
}

type CameraPreset = 'three_quarter' | 'front' | 'side' | 'top';

const _v3 = new THREE.Vector3();
const _v3b = new THREE.Vector3();
const _matWorld = new THREE.Matrix4();

function detectSoftwareGl(): boolean {
  try {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2') || canvas.getContext('webgl');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param));
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return true;
  }
}

export function StudioViewport({
  state,
  onSelectPart,
  onTogglePlay,
}: StudioViewportProps) {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const stateRef = useRef(state);
  stateRef.current = state;

  const onSelectPartRef = useRef(onSelectPart);
  onSelectPartRef.current = onSelectPart;

  const [showTags, setShowTags] = useState(true);
  const [showBones, setShowBones] = useState(true);
  const [showTextures, setShowTextures] = useState(true);
  const [wireframe, setWireframe] = useState(false);
  const [badges, setBadges] = useState<ProjectedTagBadge[]>([]);
  const [webglReady, setWebglReady] = useState(true);
  const [glidingActive, setGlidingActive] = useState(false);

  const showTagsRef = useRef(showTags);
  showTagsRef.current = showTags;
  const showBonesRef = useRef(showBones);
  showBonesRef.current = showBones;
  const showTexturesRef = useRef(showTextures);
  showTexturesRef.current = showTextures;
  const wireframeRef = useRef(wireframe);
  wireframeRef.current = wireframe;

  const cameraPresetTargetRef = useRef<{
    pos: THREE.Vector3;
    lookAt: THREE.Vector3;
    active: boolean;
  }>({
    pos: new THREE.Vector3(2.2, 1.65, 3.0),
    lookAt: new THREE.Vector3(0, 0.95, 0),
    active: false,
  });

  const applyCameraPreset = (preset: CameraPreset) => {
    const t = cameraPresetTargetRef.current;
    t.lookAt.set(0, 0.95, 0);
    if (preset === 'front') t.pos.set(0, 1.1, 3.3);
    else if (preset === 'side') t.pos.set(3.3, 1.1, 0);
    else if (preset === 'top') t.pos.set(0, 3.8, 0.6);
    else t.pos.set(2.1, 1.6, 2.9);
    t.active = true;
  };

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const isSoftwareGl = detectSoftwareGl();

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: !isSoftwareGl,
        powerPreference: 'high-performance',
      });
    } catch {
      setWebglReady(false);
      return;
    }

    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.1;
    renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2));
    renderer.shadowMap.enabled = !isSoftwareGl;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    const width = container.clientWidth || 800;
    const height = container.clientHeight || 600;
    renderer.setSize(width, height);
    renderer.domElement.style.display = 'block';
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    container.appendChild(renderer.domElement);

    const handleContextLost = (e: Event) => {
      e.preventDefault();
      setWebglReady(false);
    };
    const handleContextRestored = () => {
      setWebglReady(true);
    };
    renderer.domElement.addEventListener('webglcontextlost', handleContextLost);
    renderer.domElement.addEventListener('webglcontextrestored', handleContextRestored);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x0b0c12);
    scene.fog = new THREE.FogExp2(0x0b0c12, 0.045);

    const pmremGenerator = new THREE.PMREMGenerator(renderer);
    scene.environment = pmremGenerator.fromScene(new RoomEnvironment(), 0.04).texture;
    pmremGenerator.dispose();

    const camera = new THREE.PerspectiveCamera(44, width / height, 0.05, 60);
    camera.position.set(2.1, 1.6, 2.9);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = !isSoftwareGl;
    controls.dampingFactor = 0.08;
    controls.target.set(0, 0.95, 0);
    controls.minDistance = 1.1;
    controls.maxDistance = 9;
    controls.maxPolarAngle = Math.PI * 0.85;
    controls.addEventListener('start', () => {
      cameraPresetTargetRef.current.active = false;
    });

    // Studio 3-point warm/cool lighting rig
    const hemi = new THREE.HemisphereLight(0xc7d8ff, 0x1a1d2d, 0.85);
    scene.add(hemi);

    const keyLight = new THREE.DirectionalLight(0xfff1dc, 1.85);
    keyLight.position.set(3.2, 5.4, 3.6);
    if (!isSoftwareGl) {
      keyLight.castShadow = true;
      keyLight.shadow.mapSize.set(1024, 1024);
      keyLight.shadow.camera.left = -2.2;
      keyLight.shadow.camera.right = 2.2;
      keyLight.shadow.camera.top = 2.6;
      keyLight.shadow.camera.bottom = -0.5;
      keyLight.shadow.bias = -0.0005;
    }
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight(0x38bdf8, 0.95);
    rimLight.position.set(-3.0, 2.5, -3.2);
    scene.add(rimLight);

    // Studio floor grid + soft contact shadow disc
    const grid = new THREE.GridHelper(10, 20, 0x2d324a, 0x181b2a);
    grid.position.y = 0;
    scene.add(grid);

    const shadowCanvas = document.createElement('canvas');
    shadowCanvas.width = 128;
    shadowCanvas.height = 128;
    const sCtx = shadowCanvas.getContext('2d');
    if (sCtx) {
      const grad = sCtx.createRadialGradient(64, 64, 6, 64, 64, 60);
      grad.addColorStop(0, 'rgba(0,0,0,0.55)');
      grad.addColorStop(1, 'rgba(0,0,0,0)');
      sCtx.fillStyle = grad;
      sCtx.fillRect(0, 0, 128, 128);
    }
    const shadowTex = new THREE.CanvasTexture(shadowCanvas);
    const contactShadow = new THREE.Mesh(
      new THREE.CircleGeometry(0.95, 32),
      new THREE.MeshBasicMaterial({
        map: shadowTex,
        transparent: true,
        depthWrite: false,
      }),
    );
    contactShadow.rotation.x = -Math.PI / 2;
    contactShadow.position.y = 0.015;
    scene.add(contactShadow);

    const modelRoot = new THREE.Group();
    scene.add(modelRoot);
    const boneOverlayGroup = new THREE.Group();
    scene.add(boneOverlayGroup);

    // Runtime visual maps for smooth studio glide interpolation
    const meshMap = new Map<
      string,
      {
        mesh: THREE.Mesh;
        partPivotGroup: THREE.Group;
        bonePivotGroup: THREE.Group;
        edges: THREE.LineSegments;
        material: THREE.MeshStandardMaterial;
        lastGeomKey: string;
        partCenter: Vec3;
      }
    >();
    const visualPartTransforms = new Map<string, PartTransform>();
    const visualBonePoses = new Map<string, EvaluatedBonePose>();
    const boneMarkerMeshes = new Map<string, THREE.Mesh>();

    const textureCache = new Map<string, THREE.Texture>();
    const textureLoader = new THREE.TextureLoader();

    const getOrLoadTexture = (dataUrl: string): THREE.Texture => {
      const existing = textureCache.get(dataUrl);
      if (existing) return existing;
      const tex = textureLoader.load(dataUrl);
      tex.flipY = false;
      tex.magFilter = THREE.NearestFilter;
      tex.minFilter = THREE.NearestFilter;
      tex.generateMipmaps = false;
      tex.colorSpace = THREE.SRGBColorSpace;
      textureCache.set(dataUrl, tex);
      return tex;
    };

    let currentModelSignature = '';

    const rebuildSceneMeshes = () => {
      const st = stateRef.current;
      const sig = st.model.parts
        .map((p) => `${p.id}:${p.positions.length}:${p.indices.length}:${p.textureDataUrl?.slice(0, 32) ?? ''}`)
        .join('|');
      if (sig === currentModelSignature) return;
      currentModelSignature = sig;

      // Clear previous meshes cleanly
      for (const entry of meshMap.values()) {
        entry.mesh.geometry.dispose();
        entry.edges.geometry.dispose();
        entry.material.dispose();
        modelRoot.remove(entry.bonePivotGroup);
      }
      meshMap.clear();

      for (const marker of boneMarkerMeshes.values()) {
        marker.geometry.dispose();
        (marker.material as THREE.Material).dispose();
        boneOverlayGroup.remove(marker);
      }
      boneMarkerMeshes.clear();

      for (const part of st.model.parts) {
        const geom = new THREE.BufferGeometry();
        geom.setAttribute('position', new THREE.Float32BufferAttribute(part.positions, 3));
        geom.setAttribute('normal', new THREE.Float32BufferAttribute(part.normals, 3));
        geom.setAttribute('uv', new THREE.Float32BufferAttribute(part.uvs, 2));
        geom.setIndex(part.indices);
        geom.computeBoundingSphere();

        const cx = part.bounds.center.x;
        const cy = part.bounds.center.y;
        const cz = part.bounds.center.z;

        const tex = part.textureDataUrl ? getOrLoadTexture(part.textureDataUrl) : null;
        const isOverlayLayer = /(_layer|hat|jacket|sleeve|pants)/i.test(part.name);
        const material = new THREE.MeshStandardMaterial({
          color: new THREE.Color(tex ? '#ffffff' : part.colorHex),
          map: tex,
          transparent: Boolean(tex && isOverlayLayer),
          alphaTest: tex && isOverlayLayer ? 0.08 : 0,
          side: isOverlayLayer ? THREE.DoubleSide : THREE.FrontSide,
          roughness: 0.58,
          metalness: 0.08,
        });

        const mesh = new THREE.Mesh(geom, material);
        mesh.castShadow = !isSoftwareGl;
        mesh.receiveShadow = !isSoftwareGl;
        mesh.userData.partId = part.id;
        // Offset geometry so partPivotGroup sits at part's center for clean local rotation
        mesh.position.set(-cx, -cy, -cz);

        const edges = new THREE.LineSegments(
          new THREE.EdgesGeometry(geom, 28),
          new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.25 }),
        );
        mesh.add(edges);

        const partPivotGroup = new THREE.Group();
        partPivotGroup.position.set(cx, cy, cz);
        partPivotGroup.add(mesh);

        const bonePivotGroup = new THREE.Group();
        bonePivotGroup.add(partPivotGroup);
        modelRoot.add(bonePivotGroup);

        meshMap.set(part.id, {
          mesh,
          partPivotGroup,
          bonePivotGroup,
          edges,
          material,
          lastGeomKey: sig,
          partCenter: part.bounds.center,
        });

        if (!visualPartTransforms.has(part.id)) {
          visualPartTransforms.set(part.id, {
            position: { ...part.transform.position },
            rotationDeg: { ...part.transform.rotationDeg },
            scale: { ...part.transform.scale },
          });
        }
      }

      for (const bone of st.model.bones) {
        const sphere = new THREE.Mesh(
          new THREE.SphereGeometry(bone.tag === 'ROOT' ? 0.045 : 0.036, 12, 10),
          new THREE.MeshBasicMaterial({
            color:
              bone.tag !== 'ROOT' && bone.tag !== 'ACCESSORY'
                ? PART_TAG_INFO[bone.tag].colorHex
                : '#FFFFFF',
          }),
        );
        boneOverlayGroup.add(sphere);
        boneMarkerMeshes.set(bone.id, sphere);
      }
    };

    rebuildSceneMeshes();

    // Pointer picking for selecting parts directly in 3D
    const raycaster = new THREE.Raycaster();
    const pointerNdc = new THREE.Vector2();
    let pointerDownPos = { x: 0, y: 0 };

    const onPointerDown = (e: PointerEvent) => {
      pointerDownPos = { x: e.clientX, y: e.clientY };
    };

    const onPointerUp = (e: PointerEvent) => {
      const dist = Math.hypot(e.clientX - pointerDownPos.x, e.clientY - pointerDownPos.y);
      if (dist > 6) return; // Drag orbit, not click
      const rect = renderer.domElement.getBoundingClientRect();
      pointerNdc.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      pointerNdc.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointerNdc, camera);
      const meshes = Array.from(meshMap.values()).map((m) => m.mesh);
      const hits = raycaster.intersectObjects(meshes, false);
      if (hits.length > 0) {
        const partId = hits[0].object.userData.partId as string | undefined;
        if (partId) onSelectPartRef.current(partId);
      }
    };

    renderer.domElement.addEventListener('pointerdown', onPointerDown);
    renderer.domElement.addEventListener('pointerup', onPointerUp);

    const resizeObserver = new ResizeObserver(() => {
      const w = container.clientWidth || 800;
      const h = container.clientHeight || 600;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    });
    resizeObserver.observe(container);

    let frameId = 0;
    let disposed = false;
    let lastTime = performance.now();
    let animClockSec = 0;
    let badgeTickCounter = 0;

    const afterDraw = (cb: () => void) => {
      try {
        const gl = renderer.getContext() as WebGL2RenderingContext;
        const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
        gl.flush();
        const poll = () => {
          if (disposed) return;
          const status = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
          if (status === gl.UNSIGNALED) {
            frameId = window.setTimeout(poll, 5);
          } else {
            if (sync) gl.deleteSync(sync);
            frameId = window.setTimeout(cb, 80);
          }
        };
        frameId = window.setTimeout(poll, 5);
      } catch {
        frameId = window.setTimeout(cb, 80);
      }
    };

    const tick = () => {
      if (disposed) return;
      const now = performance.now();
      const dt = Math.min(0.1, Math.max(0.001, (now - lastTime) / 1000));
      lastTime = now;

      const st = stateRef.current;
      rebuildSceneMeshes();

      if (st.manualTimeSec !== null) {
        animClockSec = st.manualTimeSec;
      } else if (st.playbackPlaying) {
        animClockSec += dt * st.playbackSpeed;
      }

      // Smooth camera preset damping
      const camTarget = cameraPresetTargetRef.current;
      if (camTarget.active) {
        const alpha = 1 - Math.exp(-8 * dt);
        camera.position.lerp(camTarget.pos, alpha);
        controls.target.lerp(camTarget.lookAt, alpha);
        if (camera.position.distanceTo(camTarget.pos) < 0.02) {
          camTarget.active = false;
        }
      }
      controls.update();

      // Target bone animation poses
      const targetBonePoses = evaluateAllBonesForMode(
        st.model.bones,
        st.animationMode,
        st.defaultMinecraftAnim,
        st.editedDefaultAnim,
        st.customAnimation,
        animClockSec,
      );

      // Compute smoothly damped bone world transforms (supporting independent or hierarchy mode)
      const boneWorldMap = new Map<string, THREE.Matrix4>();
      const boneById = new Map(st.model.bones.map((b) => [b.id, b]));
      const glideLambda = st.glideSmoothness;

      for (const bone of st.model.bones) {
        const tPose = targetBonePoses[bone.id] ?? {
          boneId: bone.id,
          rotationDeg: { x: 0, y: 0, z: 0 },
          positionOffset: { x: 0, y: 0, z: 0 },
        };
        const prevPose = visualBonePoses.get(bone.id) ?? tPose;
        const smoothRot = dampVec3(prevPose.rotationDeg, tPose.rotationDeg, glideLambda + 6, dt);
        const smoothPos = dampVec3(prevPose.positionOffset, tPose.positionOffset, glideLambda + 6, dt);
        visualBonePoses.set(bone.id, {
          boneId: bone.id,
          rotationDeg: smoothRot,
          positionOffset: smoothPos,
        });
      }

      const resolveBoneWorld = (boneId: string, seen = new Set<string>()): THREE.Matrix4 => {
        const cached = boneWorldMap.get(boneId);
        if (cached) return cached;
        if (seen.has(boneId)) return new THREE.Matrix4();
        seen.add(boneId);

        const bone = boneById.get(boneId);
        if (!bone) return new THREE.Matrix4();
        const pose = visualBonePoses.get(boneId);
        const rot = pose?.rotationDeg ?? { x: 0, y: 0, z: 0 };
        const posOff = pose?.positionOffset ?? { x: 0, y: 0, z: 0 };

        // Pivot matrix: T(pivot + posOff) * R(rot) * T(-pivot)
        const mToOrigin = new THREE.Matrix4().makeTranslation(
          -bone.pivot.x,
          -bone.pivot.y,
          -bone.pivot.z,
        );
        const euler = new THREE.Euler(
          THREE.MathUtils.degToRad(rot.x),
          THREE.MathUtils.degToRad(rot.y),
          THREE.MathUtils.degToRad(rot.z),
          'XYZ',
        );
        const mRot = new THREE.Matrix4().makeRotationFromEuler(euler);
        const mBack = new THREE.Matrix4().makeTranslation(
          bone.pivot.x + posOff.x,
          bone.pivot.y + posOff.y,
          bone.pivot.z + posOff.z,
        );

        const local = new THREE.Matrix4().multiplyMatrices(mBack, mRot).multiply(mToOrigin);
        const parentMat = bone.parentId ? resolveBoneWorld(bone.parentId, seen) : new THREE.Matrix4();
        const world = new THREE.Matrix4().multiplyMatrices(parentMat, local);
        boneWorldMap.set(boneId, world);
        return world;
      };

      for (const bone of st.model.bones) {
        const worldMat = resolveBoneWorld(bone.id);
        const marker = boneMarkerMeshes.get(bone.id);
        if (marker) {
          marker.visible = showBonesRef.current;
          _v3.set(bone.pivot.x, bone.pivot.y, bone.pivot.z).applyMatrix4(worldMat);
          marker.position.copy(_v3);
        }
      }

      let anyGliding = false;
      const nextBadges: ProjectedTagBadge[] = [];
      const cw = container.clientWidth || 800;
      const ch = container.clientHeight || 600;

      for (const part of st.model.parts) {
        const entry = meshMap.get(part.id);
        if (!entry) continue;

        entry.bonePivotGroup.visible = part.visible;
        const useTexture = showTexturesRef.current && Boolean(part.textureDataUrl);
        const isOverlayLayer = /(_layer|hat|jacket|sleeve|pants)/i.test(part.name);
        if (useTexture && part.textureDataUrl) {
          const loadedTex = getOrLoadTexture(part.textureDataUrl);
          if (entry.material.map !== loadedTex) {
            entry.material.map = loadedTex;
            entry.material.transparent = isOverlayLayer;
            entry.material.alphaTest = isOverlayLayer ? 0.08 : 0;
            entry.material.side = isOverlayLayer ? THREE.DoubleSide : THREE.FrontSide;
            entry.material.needsUpdate = true;
          }
          entry.material.color.set('#ffffff');
        } else {
          if (entry.material.map !== null) {
            entry.material.map = null;
            entry.material.transparent = false;
            entry.material.alphaTest = 0;
            entry.material.side = THREE.FrontSide;
            entry.material.needsUpdate = true;
          }
          entry.material.color.set(
            part.tag ? PART_TAG_INFO[part.tag].colorHex : part.colorHex,
          );
        }
        entry.material.wireframe = wireframeRef.current;

        const isSel = part.id === st.selectedPartId;
        entry.material.emissive.setHex(isSel ? 0x2b1e4a : 0x000000);
        (entry.edges.material as THREE.LineBasicMaterial).opacity = isSel
          ? 0.85
          : useTexture
          ? 0.08
          : 0.22;

        // Smooth glide interpolation for part transform (AI moves target immediately -> Studio glides smoothly!)
        const curT = visualPartTransforms.get(part.id) ?? part.transform;
        const damped = dampPartTransform(curT, part.transform, glideLambda, dt);
        visualPartTransforms.set(part.id, damped.next);
        if (!damped.settled) anyGliding = true;

        entry.partPivotGroup.position.set(
          entry.partCenter.x + damped.next.position.x,
          entry.partCenter.y + damped.next.position.y,
          entry.partCenter.z + damped.next.position.z,
        );
        entry.partPivotGroup.rotation.set(
          THREE.MathUtils.degToRad(damped.next.rotationDeg.x),
          THREE.MathUtils.degToRad(damped.next.rotationDeg.y),
          THREE.MathUtils.degToRad(damped.next.rotationDeg.z),
        );
        entry.partPivotGroup.scale.set(
          damped.next.scale.x,
          damped.next.scale.y,
          damped.next.scale.z,
        );

        // Apply assigned bone world matrix cleanly to bonePivotGroup
        if (part.assignedBoneId && boneWorldMap.has(part.assignedBoneId)) {
          _matWorld.copy(boneWorldMap.get(part.assignedBoneId)!);
          _matWorld.decompose(
            entry.bonePivotGroup.position,
            entry.bonePivotGroup.quaternion,
            entry.bonePivotGroup.scale,
          );
        } else {
          entry.bonePivotGroup.position.set(0, 0, 0);
          entry.bonePivotGroup.quaternion.identity();
          entry.bonePivotGroup.scale.set(1, 1, 1);
        }
        entry.bonePivotGroup.updateMatrixWorld(true);
      }

      renderer.render(scene, camera);

      const shouldUpdateBadges = isSoftwareGl || badgeTickCounter % 4 === 0;
      if (shouldUpdateBadges) {
        if (showTagsRef.current) {
          for (const part of st.model.parts) {
            if (!part.visible) continue;
            const entry = meshMap.get(part.id);
            if (!entry) continue;
            _v3b.set(0, 0, 0).applyMatrix4(entry.partPivotGroup.matrixWorld);
            _v3b.project(camera);
            if (_v3b.z < 1) {
              const untaggedLabel =
                part.name.length > 14 ? `${part.name.slice(0, 12)}…` : part.name;
              nextBadges.push({
                partId: part.id,
                label: part.tag ?? untaggedLabel,
                colorHex: part.tag ? PART_TAG_INFO[part.tag].colorHex : part.colorHex,
                x: ((_v3b.x + 1) * 0.5) * cw,
                y: ((-_v3b.y + 1) * 0.5) * ch,
                selected: part.id === st.selectedPartId,
              });
            }
          }
          setBadges(nextBadges);
        } else {
          setBadges([]);
        }
        setGlidingActive(anyGliding);
      }
      badgeTickCounter++;

      if (isSoftwareGl) {
        afterDraw(tick);
      } else {
        frameId = requestAnimationFrame(tick);
      }
    };

    tick();

    return () => {
      disposed = true;
      cancelAnimationFrame(frameId);
      clearTimeout(frameId);
      resizeObserver.disconnect();
      renderer.domElement.removeEventListener('pointerdown', onPointerDown);
      renderer.domElement.removeEventListener('pointerup', onPointerUp);
      renderer.domElement.removeEventListener('webglcontextlost', handleContextLost);
      renderer.domElement.removeEventListener('webglcontextrestored', handleContextRestored);
      controls.dispose();
      shadowTex.dispose();
      for (const tex of textureCache.values()) {
        tex.dispose();
      }
      textureCache.clear();
      for (const entry of meshMap.values()) {
        entry.mesh.geometry.dispose();
        entry.edges.geometry.dispose();
        entry.material.dispose();
      }
      renderer.dispose();
      if (renderer.domElement.parentElement === container) {
        container.removeChild(renderer.domElement);
      }
    };
  }, []);

  return (
    <div
      className="relative w-full h-full overflow-hidden bg-[#0B0C12]"
      data-testid="studio-viewport"
      data-gliding={glidingActive ? 'true' : 'false'}
    >
      {/* Dedicated empty canvas mount container */}
      <div ref={mountRef} className="w-full h-full" />

      {!webglReady && (
        <div className="absolute inset-0 flex items-center justify-center bg-[#0B0C12] text-sm text-[#A4ACC4]">
          3D Viewport unavailable in this browser context.
        </div>
      )}

      {/* Projected L1/L2/T/H/A1/A2 Part Tag Overlays (solid dark backing, no backdrop-filter) */}
      {showTags && (
        <div className="pointer-events-none absolute inset-0 overflow-hidden">
          {badges.map((b) => (
            <button
              key={b.partId}
              type="button"
              onClick={() => onSelectPart(b.partId)}
              style={{
                transform: `translate(${Math.round(b.x)}px, ${Math.round(b.y)}px) translate(-50%, -50%)`,
                borderColor: b.selected ? '#FFFFFF' : b.colorHex,
              }}
              className="pointer-events-auto absolute left-0 top-0 px-1.5 py-0.5 rounded text-[11px] font-mono-tabular font-semibold bg-[#0E1019]/90 text-[#F1F3FA] border transition-colors hover:bg-[#1A1D2D]"
            >
              {b.label}
            </button>
          ))}
        </div>
      )}

      {/* Top-left compact camera & display toolbar (zero backdrop-filter) */}
      <div className="absolute top-3 left-3 flex flex-wrap items-center gap-1.5 bg-[#12141F]/95 border border-[#2D324A] rounded-lg p-1.5">
        <button
          type="button"
          onClick={() => applyCameraPreset('three_quarter')}
          className="px-2.5 py-1 text-xs font-medium rounded text-[#A4ACC4] hover:text-white hover:bg-[#1A1D2D] whitespace-nowrap"
        >
          3/4
        </button>
        <button
          type="button"
          onClick={() => applyCameraPreset('front')}
          className="px-2.5 py-1 text-xs font-medium rounded text-[#A4ACC4] hover:text-white hover:bg-[#1A1D2D] whitespace-nowrap"
        >
          Front
        </button>
        <button
          type="button"
          onClick={() => applyCameraPreset('side')}
          className="px-2.5 py-1 text-xs font-medium rounded text-[#A4ACC4] hover:text-white hover:bg-[#1A1D2D] whitespace-nowrap"
        >
          Side
        </button>
        <button
          type="button"
          onClick={() => applyCameraPreset('top')}
          className="px-2.5 py-1 text-xs font-medium rounded text-[#A4ACC4] hover:text-white hover:bg-[#1A1D2D] whitespace-nowrap"
        >
          Top
        </button>
        <span className="h-4 w-px bg-[#2D324A]" aria-hidden="true" />
        <button
          type="button"
          onClick={() => setShowTags((v) => !v)}
          className={`px-2.5 py-1 text-xs font-medium rounded whitespace-nowrap ${
            showTags ? 'bg-[#2D1E54] text-[#9D6CFF]' : 'text-[#A4ACC4] hover:text-white'
          }`}
        >
          Tags
        </button>
        <button
          type="button"
          onClick={() => setShowBones((v) => !v)}
          className={`px-2.5 py-1 text-xs font-medium rounded whitespace-nowrap ${
            showBones ? 'bg-[#10344A] text-[#38BDF8]' : 'text-[#A4ACC4] hover:text-white'
          }`}
        >
          Joints
        </button>
        <button
          type="button"
          onClick={() => setShowTextures((v) => !v)}
          className={`px-2.5 py-1 text-xs font-medium rounded whitespace-nowrap ${
            showTextures ? 'bg-[#1D3311] text-[#A3E635]' : 'text-[#A4ACC4] hover:text-white'
          }`}
        >
          Skin
        </button>
        <button
          type="button"
          onClick={() => setWireframe((v) => !v)}
          className={`px-2.5 py-1 text-xs font-medium rounded whitespace-nowrap ${
            wireframe ? 'bg-[#23273B] text-white' : 'text-[#A4ACC4] hover:text-white'
          }`}
        >
          Wire
        </button>
      </div>

      {/* Bottom-left playback & glide status */}
      <div className="absolute bottom-3 left-3 flex items-center gap-2 bg-[#12141F]/95 border border-[#2D324A] rounded-lg px-2.5 py-1.5">
        <button
          type="button"
          onClick={onTogglePlay}
          aria-label={state.playbackPlaying ? 'Pause animation' : 'Play animation'}
          className="flex items-center gap-1.5 px-2.5 py-1 rounded bg-[#9D6CFF] text-[#0B0C12] text-xs font-semibold hover:bg-[#B28BFF] whitespace-nowrap"
        >
          {state.playbackPlaying ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
          {state.playbackPlaying ? 'Playing' : 'Paused'}
        </button>
        <button
          type="button"
          onClick={() => applyCameraPreset('three_quarter')}
          aria-label="Reset camera view"
          className="p-1.5 rounded text-[#A4ACC4] hover:text-white hover:bg-[#1A1D2D]"
        >
          <RotateCcw className="w-3.5 h-3.5" />
        </button>
        <span className="text-xs text-[#A4ACC4] font-mono-tabular whitespace-nowrap">
          {state.model.rigMode === 'independent' ? 'Independent Rig' : 'Bedrock Hierarchy'}
          {glidingActive ? ' · Gliding' : ''}
        </span>
      </div>
    </div>
  );
}
