// Reusable disintegration engine. Identical motion to the original /journal card —
// same two-phase shader, same locked tunables. Accepts a pre-drawn source canvas
// and a viewport rect (where the original element sat), creates a fixed-position
// overlay anchored to that rect, plays the ~950ms dissolve, then disposes.

import * as THREE from "three";

// ===== Locked tunables (identical to the original /) =====
const LIFE = 0.95;
const PHASE1_END = 0.05;
const DRIFT_ANGLE_DEG = 25;
const DRIFT_SPEED = 520;
const TURBULENCE = 70;
const PARTICLE_PX = 3;
const DELAY_SPREAD = 0.18;

// Field padding lets particles drift past the element's rect without being clipped.
const FIELD_PADDING_LEFT = 80;
const FIELD_PADDING_RIGHT = 700;
const FIELD_PADDING_TOP = 360;
const FIELD_PADDING_BOTTOM = 80;

export type DisintegrateOptions = {
  sourceCanvas: HTMLCanvasElement;
  rect: { left: number; top: number; width: number; height: number };
  /** reverse=true plays the dissolve backwards — particles fly IN from the up-right
   *  and assemble back to the source grid (used by Undo). */
  reverse?: boolean;
  onDone?: () => void;
};

export function disintegrateAtRect(opts: DisintegrateOptions): { cancel: () => void } {
  const { sourceCanvas, rect, onDone, reverse = false } = opts;
  const cardW = Math.max(1, rect.width);
  const cardH = Math.max(1, rect.height);
  const dpr = Math.min(window.devicePixelRatio || 1, 3);

  const widthPx = cardW + FIELD_PADDING_LEFT + FIELD_PADDING_RIGHT;
  const heightPx = cardH + FIELD_PADDING_TOP + FIELD_PADDING_BOTTOM;

  const overlay = document.createElement("canvas");
  overlay.style.position = "fixed";
  overlay.style.left = `${rect.left - FIELD_PADDING_LEFT}px`;
  overlay.style.top = `${rect.top - FIELD_PADDING_TOP}px`;
  overlay.style.width = `${widthPx}px`;
  overlay.style.height = `${heightPx}px`;
  overlay.style.pointerEvents = "none";
  overlay.style.zIndex = "1000";
  document.body.appendChild(overlay);

  const renderer = new THREE.WebGLRenderer({
    canvas: overlay,
    alpha: true,
    antialias: false,
    premultipliedAlpha: true,
  });
  renderer.setPixelRatio(dpr);
  renderer.setSize(widthPx, heightPx, false);
  renderer.setClearColor(0x000000, 0);

  const scene = new THREE.Scene();
  // Inverted-y ortho frustum (origin top-left), CSS-px units. Triangle winding
  // flips because of the negative y-scale — compensated via side: DoubleSide.
  const camera = new THREE.OrthographicCamera(0, widthPx, 0, heightPx, -1, 1);

  const cellCss = PARTICLE_PX / dpr;
  const cols = Math.ceil(cardW / cellCss);
  const rows = Math.ceil(cardH / cellCss);
  const instances = cols * rows;

  const quadSize = cellCss * 1.05;
  const half = quadSize / 2;
  const cornerArray = new Float32Array([
    -half, -half,
     half, -half,
     half,  half,
    -half, -half,
     half,  half,
    -half,  half,
  ]);
  const positionArray = new Float32Array(6 * 3);
  for (let v = 0; v < 6; v++) {
    positionArray[v * 3]     = cornerArray[v * 2];
    positionArray[v * 3 + 1] = cornerArray[v * 2 + 1];
    positionArray[v * 3 + 2] = 0;
  }

  const geom = new THREE.InstancedBufferGeometry();
  geom.setAttribute("position", new THREE.BufferAttribute(positionArray, 3));
  geom.setAttribute("aCorner", new THREE.BufferAttribute(cornerArray, 2));

  const aOrigin = new Float32Array(instances * 2);
  const aUv = new Float32Array(instances * 2);
  const aSeed = new Float32Array(instances);
  const aDelay = new Float32Array(instances);
  let i = 0;
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < cols; x++) {
      const px = x * cellCss + cellCss / 2;
      const py = y * cellCss + cellCss / 2;
      aOrigin[i * 2]     = px + FIELD_PADDING_LEFT;
      aOrigin[i * 2 + 1] = py + FIELD_PADDING_TOP;
      aUv[i * 2]     = px / cardW;
      aUv[i * 2 + 1] = py / cardH;
      const seed = hash21(x, y);
      aSeed[i] = seed;
      const xn = x / Math.max(1, cols - 1);
      const yn = y / Math.max(1, rows - 1);
      const d = 0.5 * (1 - xn) + 0.5 * yn + (seed - 0.5) * 0.18;
      aDelay[i] = Math.max(0, Math.min(1, d));
      i++;
    }
  }
  geom.setAttribute("aOrigin", new THREE.InstancedBufferAttribute(aOrigin, 2));
  geom.setAttribute("aUv", new THREE.InstancedBufferAttribute(aUv, 2));
  geom.setAttribute("aSeed", new THREE.InstancedBufferAttribute(aSeed, 1));
  geom.setAttribute("aDelay", new THREE.InstancedBufferAttribute(aDelay, 1));
  geom.instanceCount = instances;

  const texture = new THREE.CanvasTexture(sourceCanvas);
  texture.flipY = false;
  texture.minFilter = THREE.LinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.generateMipmaps = false;

  const driftAngle = (DRIFT_ANGLE_DEG * Math.PI) / 180;
  const material = new THREE.ShaderMaterial({
    transparent: true,
    depthTest: false,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.NormalBlending,
    uniforms: {
      uTime: { value: 0 },
      uTex: { value: texture },
      uResolution: { value: new THREE.Vector2(widthPx, heightPx) },
      uDriftDir: {
        value: new THREE.Vector2(Math.cos(driftAngle), -Math.sin(driftAngle)),
      },
      uLife: { value: LIFE },
      uPhase1End: { value: PHASE1_END },
      uDriftSpeed: { value: DRIFT_SPEED },
      uTurbulence: { value: TURBULENCE },
      uDelaySpread: { value: DELAY_SPREAD },
    },
    vertexShader: VERT,
    fragmentShader: FRAG,
  });
  const mesh = new THREE.Mesh(geom, material);
  scene.add(mesh);

  // Initial sync render:
  // - forward: uTime=0 → particles at grid (pixel-match the DOM element about to hide)
  // - reverse: uTime=LIFE → particles fully drifted/faded (no flash before they fly in)
  material.uniforms.uTime.value = reverse ? LIFE : 0;
  renderer.render(scene, camera);

  // Forward backdates 24ms so the first rAF already shows drift. Reverse doesn't backdate
  // (the source element is hidden during reverse — no swap-moment to mask).
  const startTime = reverse ? performance.now() : performance.now() - 24;
  let raf = 0;
  let cancelled = false;

  const tick = (nowMs: number) => {
    if (cancelled) return;
    const t = (nowMs - startTime) / 1000;
    // Forward: 0 → LIFE. Reverse: LIFE → 0.
    const uTime = reverse ? Math.max(0, LIFE - t) : Math.min(t, LIFE);
    material.uniforms.uTime.value = uTime;
    renderer.render(scene, camera);
    const done = reverse ? t >= LIFE : t >= LIFE + 0.05;
    if (done) {
      cleanup();
      return;
    }
    raf = requestAnimationFrame(tick);
  };
  raf = requestAnimationFrame(tick);

  function cleanup() {
    if (cancelled) return;
    cancelled = true;
    cancelAnimationFrame(raf);
    geom.dispose();
    material.dispose();
    texture.dispose();
    renderer.dispose();
    if (overlay.parentNode) overlay.parentNode.removeChild(overlay);
    onDone?.();
  }

  return { cancel: cleanup };
}

function hash21(x: number, y: number) {
  let h = x * 374761393 + y * 668265263;
  h = (h ^ (h >>> 13)) >>> 0;
  h = Math.imul(h, 1274126177) >>> 0;
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

const VERT = /* glsl */ `
  precision highp float;
  attribute vec2 aCorner;
  attribute vec2 aOrigin;
  attribute vec2 aUv;
  attribute float aSeed;
  attribute float aDelay;

  uniform float uTime;
  uniform vec2 uResolution;
  uniform vec2 uDriftDir;
  uniform float uLife;
  uniform float uPhase1End;
  uniform float uDriftSpeed;
  uniform float uTurbulence;
  uniform float uDelaySpread;

  varying vec2 vUv;
  varying float vAlpha;
  varying float vDiscard;

  float rand(float n) { return fract(sin(n) * 43758.5453123); }

  void main() {
    vUv = aUv;
    vDiscard = 0.0;

    float t = uTime - aDelay * uDelaySpread;
    float life = uLife;
    if (t < 0.0) t = 0.0;
    if (t > life) t = life;

    // Phase 1: crumble in place — visible granulation, brief window.
    float p1 = clamp(t / uPhase1End, 0.0, 1.0);
    float jitterAmp = 3.5;
    vec2 jitter = vec2(
      (rand(aSeed * 12.9898) - 0.5),
      (rand(aSeed * 78.233) - 0.5)
    ) * jitterAmp * p1;

    // Phase 2: drift up-right with curl + per-seed speed variance + snappy ease-out.
    float t2 = t;
    float dur2 = max(0.001, life);
    float n2 = clamp(t2 / dur2, 0.0, 1.0);
    float ease = 1.0 - pow(1.0 - n2, 2.6);
    float speedVar = 0.55 + rand(aSeed * 3.17) * 0.9;
    float speed = uDriftSpeed * speedVar;
    vec2 drift = uDriftDir * speed * dur2 * ease;

    float a = aSeed * 6.2831 + t2 * 5.5;
    vec2 turb = vec2(sin(a), cos(a * 1.37)) * uTurbulence * n2;
    vec2 perp = vec2(-uDriftDir.y, uDriftDir.x);
    turb += perp * (rand(aSeed * 5.91) - 0.5) * uTurbulence * 1.4 * n2;

    vec2 worldPx = aOrigin + jitter + drift + turb;

    vec2 ndc = (worldPx / uResolution) * 2.0 - 1.0;
    ndc.y = -ndc.y;
    vec2 corner = aCorner / uResolution * 2.0;
    corner.y = -corner.y;
    gl_Position = vec4(ndc + corner, 0.0, 1.0);

    float fade = 1.0 - smoothstep(0.05, 1.0, n2);
    float leadBias = mix(1.0, 0.65, 1.0 - aDelay);
    vAlpha = fade * leadBias;
  }
`;

const FRAG = /* glsl */ `
  precision highp float;
  varying vec2 vUv;
  varying float vAlpha;
  varying float vDiscard;
  uniform sampler2D uTex;

  void main() {
    if (vDiscard > 0.5) discard;
    vec4 c = texture2D(uTex, vUv);
    if (c.a < 0.04) discard;
    gl_FragColor = vec4(c.rgb, c.a * vAlpha);
  }
`;
