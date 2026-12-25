import * as THREE from 'three';
import {
  H2H_BALL_R,
  H2H_FIXED_DT,
  H2H_GLOBE_R,
  H2H_MAX_SIM_STEPS,
  H2H_STOP_DURATION_MS,
  createPhysicsWorld,
  stepPhysicsWorld,
} from '/h2h-physics.mjs';

const isSoftwareGl = (() => {
  try {
    const gl = document.createElement('canvas').getContext('webgl2');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param));
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return true;
  }
})();

const _prevQuat = new THREE.Quaternion();
const _currQuat = new THREE.Quaternion();
const _targetQuat = new THREE.Quaternion();
const _tmpAxis = new THREE.Vector3(0, 1, 0);

// Format numbers >= 1000 with '.' thousand separators (e.g., 900, 1.000, 1.500)
function formatBallLabel(value) {
  const num = Math.trunc(Number(value) || 0);
  return String(num).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
}

// Create crisp uniform sky-blue ball texture with bold black value on 2 opposite faces
// Contrast: #7DD3FC/#000 = 12.60:1, #38BDF8/#000 = 9.80:1, #0EA5E9/#000 = 7.58:1 (all WCAG AAA!)
function makeSkyBlueBallTexture(value, maxAniso) {
  const w = 512;
  const h = 256;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d');

  const bg = ctx.createLinearGradient(0, 0, 0, h);
  bg.addColorStop(0, '#7dd3fc');
  bg.addColorStop(0.38, '#38bdf8');
  bg.addColorStop(0.82, '#0ea5e9');
  bg.addColorStop(1, '#0284c7');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);

  const label = formatBallLabel(value);
  const drawBadge = (cx) => {
    const cy = h / 2;
    ctx.fillStyle = '#7dd3fc';
    ctx.beginPath();
    ctx.arc(cx, cy, 68, 0, Math.PI * 2);
    ctx.fill();
    ctx.lineWidth = 7;
    ctx.strokeStyle = '#0369a1';
    ctx.stroke();

    ctx.fillStyle = '#000000';
    const fontSize = label.length >= 5 ? 38 : label.length === 4 ? 44 : 54;
    ctx.font = 'bold ' + fontSize + 'px "JetBrains Mono", monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, cx, cy + 2);
  };

  drawBadge(w * 0.25);
  drawBadge(w * 0.75);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = Math.max(1, Math.min(maxAniso || 4, 4));
  return tex;
}

function getCagePhase(cage) {
  if (!cage) return 'idle';
  if (cage.phase === 'spinning' || cage.phase === 'stopping' || cage.phase === 'idle') {
    return cage.phase;
  }
  return cage.isSpinning ? 'spinning' : 'idle';
}

// Pure minimal 3D glass sphere ("chỉ là 1 hình tròn", completely invisible air jet!)
function buildGlassSphereGlobe() {
  const group = new THREE.Group();

  // Soft interior back-shell gradient for subtle spherical depth (no visible air/vent glow!)
  const backMat = new THREE.ShaderMaterial({
    vertexShader: `
      varying vec3 vNormalView;
      varying vec3 vViewPos;
      varying vec3 vLocalPos;
      void main() {
        vLocalPos = position;
        vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
        vViewPos = -mvPos.xyz;
        vNormalView = normalize(normalMatrix * -normal);
        gl_Position = projectionMatrix * mvPos;
      }
    `,
    fragmentShader: `
      varying vec3 vNormalView;
      varying vec3 vViewPos;
      varying vec3 vLocalPos;
      void main() {
        vec3 n = normalize(vNormalView);
        vec3 v = normalize(vViewPos);
        float rim = 1.0 - max(0.0, dot(n, v));
        float bowl = smoothstep(0.12, -1.0, vLocalPos.y);
        vec3 col = mix(vec3(0.02, 0.14, 0.24), vec3(0.12, 0.50, 0.78), rim * 0.5 + bowl * 0.35);
        float alpha = 0.12 + rim * 0.12 + bowl * 0.10;
        gl_FragColor = vec4(col, alpha);
      }
    `,
    transparent: true,
    depthWrite: false,
    side: THREE.BackSide,
  });
  const backGeo = new THREE.SphereGeometry(H2H_GLOBE_R + 0.015, 32, 24);
  const backMesh = new THREE.Mesh(backGeo, backMat);
  backMesh.renderOrder = 0;
  group.add(backMesh);

  // Outer crystal-clear Fresnel glass shell: razor-clear center, soft 3D glass rim & subtle reflection
  const glassMat = new THREE.ShaderMaterial({
    vertexShader: `
      varying vec3 vNormalView;
      varying vec3 vViewPos;
      void main() {
        vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
        vViewPos = -mvPos.xyz;
        vNormalView = normalize(normalMatrix * normal);
        gl_Position = projectionMatrix * mvPos;
      }
    `,
    fragmentShader: `
      varying vec3 vNormalView;
      varying vec3 vViewPos;
      void main() {
        vec3 n = normalize(vNormalView);
        vec3 v = normalize(vViewPos);
        float ndv = max(0.0, dot(n, v));
        float fresnel = pow(1.0 - ndv, 3.0);
        float edge = smoothstep(0.84, 0.995, 1.0 - ndv);

        vec3 lDir = normalize(vec3(-0.55, 0.68, 0.48));
        vec3 hDir = normalize(lDir + v);
        float spec = pow(max(0.0, dot(n, hDir)), 36.0) * 0.20;

        vec3 glassCol = vec3(0.42, 0.80, 1.0);
        vec3 col = glassCol * (fresnel * 0.92 + edge * 0.35) + vec3(0.92, 0.97, 1.0) * spec;
        float alpha = fresnel * 0.26 + edge * 0.56 + spec * 0.40;
        gl_FragColor = vec4(col, min(0.88, alpha));
      }
    `,
    transparent: true,
    depthWrite: false,
    side: THREE.FrontSide,
  });
  const frontGeo = new THREE.SphereGeometry(H2H_GLOBE_R + 0.018, 40, 28);
  const sphereMesh = new THREE.Mesh(frontGeo, glassMat);
  sphereMesh.renderOrder = 6;
  group.add(sphereMesh);

  return { group, backGeo, frontGeo, backMat, glassMat };
}

export function createH2h3DViewer(mountEl) {
  let lastW = Math.max(260, mountEl.clientWidth || 420);
  let lastH = Math.max(260, mountEl.clientHeight || 380);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x000000);

  const GLOBE_OFFSET_Y = 0.34;

  const camera = new THREE.PerspectiveCamera(34, lastW / lastH, 0.1, 30);
  camera.position.set(0, 0, lastW / lastH < 1 ? Math.min(8.6, 5.15 / Math.max(0.6, lastW / lastH)) : 5.15);
  camera.lookAt(0, 0, 0);

  const renderer = new THREE.WebGLRenderer({
    antialias: !isSoftwareGl,
    powerPreference: 'high-performance',
    alpha: false,
    stencil: false,
  });
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 0.88;
  renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 1.5));
  renderer.setSize(lastW, lastH);
  renderer.shadowMap.enabled = false;
  renderer.domElement.style.display = 'block';
  renderer.domElement.style.width = '100%';
  renderer.domElement.style.height = '100%';

  mountEl.textContent = '';
  mountEl.appendChild(renderer.domElement);

  // Fast, crisp, low-glare 3-light studio rig (no heavy PMREM envMap sampling -> silky FPS!)
  const hemi = new THREE.HemisphereLight(0xe0f2fe, 0x0c4a6e, 0.92);
  scene.add(hemi);

  const keyLight = new THREE.DirectionalLight(0xffffff, 1.05);
  keyLight.position.set(4.5, 5.0, 4.2);
  scene.add(keyLight);

  const rimLight = new THREE.DirectionalLight(0x7dd3fc, 0.45);
  rimLight.position.set(-4.0, 1.5, -3.5);
  scene.add(rimLight);

  const { group: globeGroup, backGeo, frontGeo, backMat, glassMat } = buildGlassSphereGlobe();
  globeGroup.position.y = GLOBE_OFFSET_Y;
  scene.add(globeGroup);

  // Lightweight smooth sphere geometry (20x14 looks identical at ball radius 0.145 with half the vertices!)
  const ballGeo = new THREE.SphereGeometry(H2H_BALL_R, 20, 14);
  const maxAniso = renderer.capabilities.getMaxAnisotropy();
  const valueTextures = new Map();
  const valueMaterials = new Map();
  const ballMeshes = new Map();
  const ballsGroup = new THREE.Group();
  ballsGroup.position.y = GLOBE_OFFSET_Y;
  scene.add(ballsGroup);

  function getBallMaterial(value) {
    if (!valueMaterials.has(value)) {
      const tex = makeSkyBlueBallTexture(value, maxAniso);
      valueTextures.set(value, tex);
      const mat = new THREE.MeshStandardMaterial({
        map: tex,
        roughness: 0.62,
        metalness: 0.0,
      });
      valueMaterials.set(value, mat);
    }
    return valueMaterials.get(value);
  }

  let revealMesh = null;
  let revealValue = null;

  function syncRevealBall(winBall, ratio) {
    if (!winBall || ratio <= 0) {
      if (revealMesh) revealMesh.visible = false;
      return;
    }

    if (!revealMesh || revealValue !== winBall.value) {
      if (revealMesh) scene.remove(revealMesh);
      revealValue = winBall.value;
      revealMesh = new THREE.Mesh(ballGeo, getBallMaterial(winBall.value));
      revealMesh.renderOrder = 12;
      scene.add(revealMesh);
    }

    revealMesh.visible = true;
    const p = Math.max(0, Math.min(1, ratio));
    const startY = GLOBE_OFFSET_Y - (H2H_GLOBE_R - H2H_BALL_R); // -0.515 (bottom exit of elevated sphere)
    const floorY = -1.36;                                        // bottom ground edge of the screen
    const peakY = 0.28;                                          // lively upward bounce overshoot above center
    let y = 0;
    let z = 1.55;
    let sx = 2.05;
    let sy = 2.05;
    let sz = 2.05;
    let spinX = 0;

    if (p < 0.36) {
      // Stage 1: Free-fall straight down from the bottom of the globe all the way to the ground
      const t = p / 0.36;
      const g = t * t;
      y = startY + (floorY - startY) * g;
      z = 0.08 + 0.08 * t;
      sx = 1.0;
      sy = 1.0;
      sz = 1.0;
      spinX = Math.PI * 0.55 * t;
    } else if (p < 0.42) {
      // Stage 2: Crisp ground impact squash right at the floor
      const t = (p - 0.36) / 0.06;
      const s = Math.sin(t * Math.PI);
      const squash = 0.24 * s;
      sx = 1.0 + squash * 0.85;
      sy = 1.0 - squash;
      sz = 1.0 + squash * 0.85;
      // Keep bottom of squashed ball firmly planted on the ground
      y = floorY - H2H_BALL_R * (1 - sy);
      z = 0.16;
      spinX = Math.PI * 0.55;
    } else if (p < 0.78) {
      // Stage 3: Springy bounce straight UP off the ground past screen center toward the camera
      const t = (p - 0.42) / 0.36;
      const up = 1 - Math.pow(1 - t, 2.35);
      y = floorY + (peakY - floorY) * up;
      z = 0.16 + 1.22 * up;
      const sc = 1.0 + 0.98 * up;
      const stretch = Math.max(0, 1 - t / 0.28) * 0.12;
      sx = sc * (1 - stretch * 0.55);
      sy = sc * (1 + stretch);
      sz = sc * (1 - stretch * 0.55);
      spinX = Math.PI * 0.55 * (1 - up);
    } else {
      // Stage 4: Gentle damped settle down to exact screen center
      const t = (p - 0.78) / 0.22;
      const ease = 1 - Math.pow(1 - t, 3);
      y = peakY * (1 - ease);
      z = 1.38 + 0.17 * ease;
      const sc = 1.98 + 0.07 * ease;
      sx = sc;
      sy = sc;
      sz = sc;
      spinX = 0;
    }

    revealMesh.position.set(0, y, z);
    revealMesh.scale.set(sx, sy, sz);
    _tmpAxis.set(1, 0, 0);
    _targetQuat.setFromAxisAngle(_tmpAxis, spinX);
    revealMesh.quaternion.copy(_targetQuat);
  }

  // Reusable zero-GC interpolation buffers
  let prevBuf = new Float32Array(0);
  let prevIds = [];
  let hasPrevSnap = false;
  const activeIdSet = new Set();

  function capturePrevSnap(bodies) {
    const n = bodies.length;
    const needed = n * 7;
    if (prevBuf.length < needed) {
      prevBuf = new Float32Array(needed);
    }
    if (prevIds.length !== n) {
      prevIds = new Array(n);
    }
    for (let i = 0; i < n; i += 1) {
      const b = bodies[i];
      const o = i * 7;
      prevIds[i] = b.id;
      prevBuf[o] = b.x;
      prevBuf[o + 1] = b.y;
      prevBuf[o + 2] = b.z;
      prevBuf[o + 3] = b.qx;
      prevBuf[o + 4] = b.qy;
      prevBuf[o + 5] = b.qz;
      prevBuf[o + 6] = b.qw;
    }
    hasPrevSnap = true;
  }

  let currentCage = null;
  let lastBallsRef = null;
  let lastBallsKey = '';
  let simKey = '';
  let world = null;
  let getServerNow = () => Date.now();
  let frameId = 0;
  let destroyed = false;
  let resizeObserver = null;

  function getBallsKey(balls) {
    if (balls === lastBallsRef && lastBallsKey) return lastBallsKey;
    lastBallsRef = balls;
    let key = String(balls.length);
    for (let i = 0; i < balls.length; i += 1) {
      key += ',' + balls[i].id;
    }
    lastBallsKey = key;
    return key;
  }

  function syncBallMeshes(bodies, alpha, hiddenId) {
    activeIdSet.clear();
    const n = bodies.length;
    const useInterp = hasPrevSnap && prevIds.length === n && alpha < 0.999;
    const t = alpha < 0 ? 0 : alpha > 1 ? 1 : alpha;

    for (let i = 0; i < n; i += 1) {
      const b = bodies[i];
      activeIdSet.add(b.id);
      let mesh = ballMeshes.get(b.id);
      if (!mesh) {
        mesh = new THREE.Mesh(ballGeo, getBallMaterial(b.value));
        mesh.renderOrder = 2;
        ballsGroup.add(mesh);
        ballMeshes.set(b.id, mesh);
      }
      mesh.visible = b.id !== hiddenId;
      if (useInterp && prevIds[i] === b.id) {
        const o = i * 7;
        const px = prevBuf[o];
        const py = prevBuf[o + 1];
        const pz = prevBuf[o + 2];
        mesh.position.set(
          px + (b.x - px) * t,
          py + (b.y - py) * t,
          pz + (b.z - pz) * t
        );
        _prevQuat.set(prevBuf[o + 3], prevBuf[o + 4], prevBuf[o + 5], prevBuf[o + 6]);
        _currQuat.set(b.qx, b.qy, b.qz, b.qw);
        mesh.quaternion.slerpQuaternions(_prevQuat, _currQuat, t);
      } else {
        mesh.position.set(b.x, b.y, b.z);
        _currQuat.set(b.qx, b.qy, b.qz, b.qw);
        mesh.quaternion.copy(_currQuat);
      }
    }

    if (ballMeshes.size !== activeIdSet.size) {
      for (const [id, mesh] of ballMeshes.entries()) {
        if (!activeIdSet.has(id)) {
          ballsGroup.remove(mesh);
          ballMeshes.delete(id);
        }
      }
    }
  }

  function resize(force) {
    if (destroyed) return;
    const w = Math.max(200, mountEl.clientWidth || 420);
    const h = Math.max(200, mountEl.clientHeight || 380);
    if (!force && w === lastW && h === lastH) return;
    lastW = w;
    lastH = h;
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    renderer.setSize(w, h);
    const zDist = w / h < 1 ? 5.15 / Math.max(0.6, w / h) : 5.15;
    camera.position.set(0, 0, Math.min(8.6, zDist));
    camera.lookAt(0, 0, 0);
  }

  if (typeof ResizeObserver !== 'undefined') {
    resizeObserver = new ResizeObserver(() => resize(false));
    resizeObserver.observe(mountEl);
  }

  function afterDraw(cb) {
    const gl = renderer.getContext();
    const sync = gl && gl.fenceSync ? gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0) : null;
    if (!sync) {
      frameId = window.setTimeout(cb, 80);
      return;
    }
    gl.flush();
    const poll = () => {
      if (destroyed) {
        gl.deleteSync(sync);
        return;
      }
      const st = gl.getSyncParameter(sync, gl.SYNC_STATUS);
      if (st === gl.UNSIGNALED) {
        frameId = window.setTimeout(poll, 5);
      } else {
        gl.deleteSync(sync);
        frameId = window.setTimeout(cb, 80);
      }
    };
    frameId = window.setTimeout(poll, 5);
  }

  function stepAndRender() {
    if (destroyed || !currentCage) return;

    const nowServer = getServerNow();
    const cage = currentCage;
    const balls = cage.balls || [];
    const phase = getCagePhase(cage);
    const seed = cage.spinSeed || 1;
    const spinId = cage.spinId || 0;
    const nextKey = spinId + '|' + seed + '|' + getBallsKey(balls);

    const stopDur = cage.stopDurationMs || H2H_STOP_DURATION_MS;
    const stopSteps = Math.max(1, Math.round((stopDur / 1000) / H2H_FIXED_DT));
    const stopStep =
      phase === 'stopping' && cage.spinStartedAt && cage.stopRequestedAt
        ? Math.min(
            H2H_MAX_SIM_STEPS,
            Math.max(1, Math.floor(((cage.stopRequestedAt - cage.spinStartedAt) / 1000) / H2H_FIXED_DT))
          )
        : 0;

    if (!world || simKey !== nextKey) {
      simKey = nextKey;
      world = createPhysicsWorld(balls, seed);
      capturePrevSnap(world.bodies);
    }

    let exactStep = 0;
    let targetStep = 0;
    if (phase === 'spinning' && cage.spinStartedAt) {
      const elapsedSec = Math.max(0, (nowServer - cage.spinStartedAt) / 1000);
      exactStep = Math.min(H2H_MAX_SIM_STEPS, elapsedSec / H2H_FIXED_DT);
      targetStep = Math.floor(exactStep);
    } else if (phase === 'stopping' && cage.spinStartedAt) {
      const elapsedSec = Math.max(0, (nowServer - cage.spinStartedAt) / 1000);
      exactStep = Math.min(stopStep + stopSteps, elapsedSec / H2H_FIXED_DT);
      targetStep = Math.floor(exactStep);
    }

    if (world.stepCount > targetStep && phase !== 'idle') {
      world = createPhysicsWorld(balls, seed);
      capturePrevSnap(world.bodies);
    }

    // Chunk catch-up work so late-joining tabs stay completely responsive without freezing
    const maxBatch = 240;
    let done = 0;
    while (world.stepCount < targetStep && done < maxBatch) {
      if (world.stepCount === targetStep - 1) {
        capturePrevSnap(world.bodies);
      }
      const stepPhase = phase === 'stopping' && world.stepCount < stopStep ? 'spinning' : phase;
      stepPhysicsWorld(world, stepPhase, stopStep, stopSteps, false);
      done += 1;
    }

    const alpha =
      world.stepCount === targetStep && targetStep > 0
        ? Math.max(0, Math.min(1, exactStep - targetStep))
        : 1;

    let revealRatio = 0;
    if (phase === 'idle' && cage.lastDrawnBall) {
      revealRatio = 1;
    } else if (phase === 'stopping' && cage.lastDrawnBall && cage.stopRequestedAt) {
      const u = Math.max(0, Math.min(1, (nowServer - cage.stopRequestedAt) / stopDur));
      if (u > 0.36) {
        revealRatio = (u - 0.36) / 0.64;
      }
    }
    const hiddenId = revealRatio > 0.02 && cage.lastDrawnBall ? cage.lastDrawnBall.id : null;
    syncBallMeshes(world.bodies, alpha, hiddenId);
    syncRevealBall(cage.lastDrawnBall, revealRatio);

    renderer.render(scene, camera);
  }

  function tick() {
    if (destroyed) return;
    stepAndRender();
    const phase = getCagePhase(currentCage);
    if (phase === 'spinning' || phase === 'stopping') {
      if (isSoftwareGl) afterDraw(tick);
      else frameId = requestAnimationFrame(tick);
    } else {
      frameId = 0;
    }
  }

  function update(cage, serverNowFn) {
    if (destroyed) return;
    currentCage = cage;
    if (serverNowFn) getServerNow = serverNowFn;

    const phase = getCagePhase(cage);
    if (phase === 'spinning' || phase === 'stopping') {
      // Keep running rAF loop smoothly without canceling/restarting it on every WS update
      if (!frameId) {
        stepAndRender();
        if (isSoftwareGl) afterDraw(tick);
        else frameId = requestAnimationFrame(tick);
      }
      return;
    }

    if (frameId) {
      cancelAnimationFrame(frameId);
      clearTimeout(frameId);
      frameId = 0;
    }
    stepAndRender();
  }

  function destroy() {
    destroyed = true;
    if (frameId) {
      cancelAnimationFrame(frameId);
      clearTimeout(frameId);
      frameId = 0;
    }
    if (resizeObserver) {
      resizeObserver.disconnect();
      resizeObserver = null;
    }
    ballGeo.dispose();
    backGeo.dispose();
    frontGeo.dispose();
    valueMaterials.forEach((m) => m.dispose());
    valueTextures.forEach((t) => t.dispose());
    backMat.dispose();
    glassMat.dispose();
    renderer.dispose();
    mountEl.textContent = '';
  }

  return { update, destroy, resize: () => resize(true) };
}
