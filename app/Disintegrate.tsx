"use client";

import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import styles from "./Disintegrate.module.css";

// ===== Tunables (constants only — NOT UI) =====
const LIFE = 0.95;
const PHASE1_END = 0.12;
const DRIFT_ANGLE_DEG = 25;
const DRIFT_SPEED = 520; // px / sec, peak per-particle speed scalar
const TURBULENCE = 70;   // px amplitude of curl perturbation
const PARTICLE_PX = 3;   // device-pixel cell size for the grid
const DELAY_SPREAD = 0.22; // how much position-driven delay spreads particles in time
const RESET_DELAY_MS = 1400; // when to fade card back in

// ===== Card content (Phase 1 — never change after lock) =====
const CARD_DATE = "January 29, 2026";
const CARD_BODY =
  "Spent the morning by the window watching the light change. The sky was that pale, washed-out blue that only happens in late January, and the air had a stillness to it that made everything feel paused. I keep thinking about the year ahead — what to make, what to let go of. There's a kind of quiet I haven't earned yet, but I can feel it forming on the edges.";

// Card geometry (CSS px). Mirrors the DOM card exactly.
const CARD_WIDTH = 340;
const CARD_PADDING_X = 22;
const CARD_PADDING_Y = 20;
const DATE_SIZE = 13;
const DATE_LINE_HEIGHT = 18;
const BODY_SIZE = 17;
const BODY_LINE_HEIGHT = 24;
const DATE_BODY_GAP = 10;
const CARD_RADIUS = 16;

const CARD_BG = "#1c1c1e";
const DATE_COLOR = "#8e8e93";
const BODY_COLOR = "#d1d1d6";
const TINT_COLOR = "#0A84FF";

type Phase = "idle" | "running" | "done";

export default function Disintegrate() {
  const wrapRef = useRef<HTMLDivElement>(null);
  const cardRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const sourceCanvasRef = useRef<HTMLCanvasElement | null>(null); // tinted source bitmap
  const [phase, setPhase] = useState<Phase>("idle");
  const phaseRef = useRef<Phase>("idle");
  phaseRef.current = phase;

  // Card metrics measured in CSS px (height depends on wrapped lines).
  const [cardHeight, setCardHeight] = useState<number>(0);
  const cardHeightRef = useRef(0);
  cardHeightRef.current = cardHeight;

  // GL state
  const glRef = useRef<{
    renderer: THREE.WebGLRenderer;
    scene: THREE.Scene;
    camera: THREE.OrthographicCamera;
    mesh: THREE.Mesh;
    material: THREE.ShaderMaterial;
    texture: THREE.CanvasTexture;
    raf: number;
    tapTime: number;
    instances: number;
  } | null>(null);

  // ----- measure card height from wrapped body text -----
  useEffect(() => {
    const measure = () => {
      // Use a canvas to measure wrapped lines using the same font as DOM.
      const c = document.createElement("canvas");
      const ctx = c.getContext("2d")!;
      ctx.font = `${BODY_SIZE}px -apple-system, BlinkMacSystemFont, "SF Pro Text", "Helvetica Neue", Helvetica, Arial, sans-serif`;
      const maxW = CARD_WIDTH - CARD_PADDING_X * 2;
      const words = CARD_BODY.split(/\s+/);
      let line = "";
      let lines = 0;
      for (const w of words) {
        const test = line ? line + " " + w : w;
        if (ctx.measureText(test).width > maxW && line) {
          lines++;
          line = w;
        } else {
          line = test;
        }
      }
      if (line) lines++;
      const h =
        CARD_PADDING_Y * 2 +
        DATE_LINE_HEIGHT +
        DATE_BODY_GAP +
        lines * BODY_LINE_HEIGHT;
      setCardHeight(h);
    };
    measure();
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, []);

  // ----- Phase 2: draw the source bitmap (tinted) to an offscreen canvas -----
  useEffect(() => {
    if (!cardHeight) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 3);
    const w = Math.round(CARD_WIDTH * dpr);
    const h = Math.round(cardHeight * dpr);
    const c = document.createElement("canvas");
    c.width = w;
    c.height = h;
    const ctx = c.getContext("2d")!;
    ctx.scale(dpr, dpr);

    // Card background — rounded rect.
    const r = CARD_RADIUS;
    ctx.beginPath();
    ctx.moveTo(r, 0);
    ctx.lineTo(CARD_WIDTH - r, 0);
    ctx.quadraticCurveTo(CARD_WIDTH, 0, CARD_WIDTH, r);
    ctx.lineTo(CARD_WIDTH, cardHeight - r);
    ctx.quadraticCurveTo(CARD_WIDTH, cardHeight, CARD_WIDTH - r, cardHeight);
    ctx.lineTo(r, cardHeight);
    ctx.quadraticCurveTo(0, cardHeight, 0, cardHeight - r);
    ctx.lineTo(0, r);
    ctx.quadraticCurveTo(0, 0, r, 0);
    ctx.closePath();
    ctx.fillStyle = CARD_BG;
    ctx.fill();

    // Date
    ctx.textBaseline = "top";
    ctx.fillStyle = DATE_COLOR;
    ctx.font = `${DATE_SIZE}px -apple-system, BlinkMacSystemFont, "SF Pro Text", "Helvetica Neue", Helvetica, Arial, sans-serif`;
    ctx.fillText(CARD_DATE, CARD_PADDING_X, CARD_PADDING_Y);

    // Body — manually wrap to match the DOM measure
    ctx.fillStyle = BODY_COLOR;
    ctx.font = `${BODY_SIZE}px -apple-system, BlinkMacSystemFont, "SF Pro Text", "Helvetica Neue", Helvetica, Arial, sans-serif`;
    const maxW = CARD_WIDTH - CARD_PADDING_X * 2;
    const words = CARD_BODY.split(/\s+/);
    const lines: string[] = [];
    let line = "";
    for (const w of words) {
      const test = line ? line + " " + w : w;
      if (ctx.measureText(test).width > maxW && line) {
        lines.push(line);
        line = w;
      } else {
        line = test;
      }
    }
    if (line) lines.push(line);
    const bodyY = CARD_PADDING_Y + DATE_LINE_HEIGHT + DATE_BODY_GAP;
    for (let i = 0; i < lines.length; i++) {
      ctx.fillText(lines[i], CARD_PADDING_X, bodyY + i * BODY_LINE_HEIGHT);
    }

    // Selection tint wash — iOS blue at low alpha, slightly stronger near top-center.
    // Clip to the rounded rect so the wash only covers the card.
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(r, 0);
    ctx.lineTo(CARD_WIDTH - r, 0);
    ctx.quadraticCurveTo(CARD_WIDTH, 0, CARD_WIDTH, r);
    ctx.lineTo(CARD_WIDTH, cardHeight - r);
    ctx.quadraticCurveTo(CARD_WIDTH, cardHeight, CARD_WIDTH - r, cardHeight);
    ctx.lineTo(r, cardHeight);
    ctx.quadraticCurveTo(0, cardHeight, 0, cardHeight - r);
    ctx.lineTo(0, r);
    ctx.quadraticCurveTo(0, 0, r, 0);
    ctx.closePath();
    ctx.clip();
    const grad = ctx.createRadialGradient(
      CARD_WIDTH * 0.6,
      cardHeight * 0.35,
      10,
      CARD_WIDTH * 0.5,
      cardHeight * 0.5,
      Math.max(CARD_WIDTH, cardHeight)
    );
    grad.addColorStop(0, "rgba(10, 132, 255, 0.32)");
    grad.addColorStop(1, "rgba(10, 132, 255, 0.16)");
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, CARD_WIDTH, cardHeight);
    ctx.restore();

    sourceCanvasRef.current = c;

    // If GL is up, update texture.
    if (glRef.current) {
      glRef.current.texture.image = c;
      glRef.current.texture.needsUpdate = true;
    }
  }, [cardHeight]);

  // ----- Phase 3 + 4 + 5: WebGL setup, particle field, two-phase shader, swap -----
  useEffect(() => {
    if (!cardHeight) return;
    const sourceCanvas = sourceCanvasRef.current;
    const overlay = canvasRef.current;
    if (!sourceCanvas || !overlay) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 3);
    const widthPx = CARD_WIDTH;
    const heightPx = cardHeight;

    // Renderer sized to the card rect (CSS px), backing buffer at DPR.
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
    // Orthographic camera in CSS-pixel units, origin top-left.
    const camera = new THREE.OrthographicCamera(0, widthPx, 0, heightPx, -1, 1);

    // Particle grid: cells of PARTICLE_PX device-px → CSS px = PARTICLE_PX / dpr.
    const cellCss = PARTICLE_PX / dpr;
    const cols = Math.ceil(widthPx / cellCss);
    const rows = Math.ceil(heightPx / cellCss);
    const instances = cols * rows;

    // Base quad (a single small square, CSS px) — replaced by per-instance position.
    const quadSize = cellCss * 1.05; // slight overlap so seams disappear when static
    const quad = new THREE.BufferGeometry();
    const half = quadSize / 2;
    const positions = new Float32Array([
      -half, -half,
       half, -half,
       half,  half,
      -half, -half,
       half,  half,
      -half,  half,
    ]);
    quad.setAttribute("position", new THREE.BufferAttribute(positions, 2));

    const geom = new THREE.InstancedBufferGeometry();
    geom.index = quad.index;
    geom.setAttribute("position", quad.getAttribute("position"));

    const aOrigin = new Float32Array(instances * 2);
    const aUv = new Float32Array(instances * 2);
    const aSeed = new Float32Array(instances);
    const aDelay = new Float32Array(instances);

    let i = 0;
    for (let y = 0; y < rows; y++) {
      for (let x = 0; x < cols; x++) {
        const px = x * cellCss + cellCss / 2;
        const py = y * cellCss + cellCss / 2;
        aOrigin[i * 2] = px;
        aOrigin[i * 2 + 1] = py;
        aUv[i * 2] = px / widthPx;
        aUv[i * 2 + 1] = py / heightPx;
        const seed = hash21(x, y);
        aSeed[i] = seed;
        // delay ∝ normalized (1 - x_norm) + y_norm — top-right leads, bottom-left lingers.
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
    texture.minFilter = THREE.LinearFilter;
    texture.magFilter = THREE.LinearFilter;
    texture.generateMipmaps = false;

    const driftAngle = (DRIFT_ANGLE_DEG * Math.PI) / 180;
    const material = new THREE.ShaderMaterial({
      transparent: true,
      depthTest: false,
      depthWrite: false,
      blending: THREE.NormalBlending,
      uniforms: {
        uTime: { value: 0 },
        uActive: { value: 0 },          // 0 idle, 1 running
        uTex: { value: texture },
        uResolution: { value: new THREE.Vector2(widthPx, heightPx) },
        uDriftDir: {
          value: new THREE.Vector2(Math.cos(driftAngle), -Math.sin(driftAngle)),
          // note: screen-y is downward in our ortho (top=0), so "up-right" needs -sin.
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

    let raf = 0;
    let tapTime = -1;

    const tick = (nowMs: number) => {
      raf = requestAnimationFrame(tick);
      if (phaseRef.current === "running" && tapTime > 0) {
        const t = (nowMs - tapTime) / 1000;
        material.uniforms.uTime.value = t;
        material.uniforms.uActive.value = 1;
        if (t >= LIFE) {
          // freeze final (fully transparent) frame
          material.uniforms.uActive.value = 0;
          setPhase("done");
        }
        renderer.render(scene, camera);
      } else if (phaseRef.current === "done") {
        // keep canvas cleared (no particles to draw)
        renderer.render(scene, camera);
      } else {
        // idle — no particles visible
        renderer.render(scene, camera);
      }
    };
    raf = requestAnimationFrame(tick);

    glRef.current = {
      renderer,
      scene,
      camera,
      mesh,
      material,
      texture,
      raf,
      tapTime,
      instances,
    };

    const handleTap = () => {
      if (phaseRef.current !== "idle") return;
      // prefers-reduced-motion path
      if (
        typeof window !== "undefined" &&
        window.matchMedia &&
        window.matchMedia("(prefers-reduced-motion: reduce)").matches
      ) {
        const card = cardRef.current;
        if (card) {
          card.style.transition = "opacity 150ms ease-out";
          card.style.opacity = "0";
        }
        setPhase("running");
        setTimeout(() => setPhase("done"), 160);
        setTimeout(() => {
          if (card) {
            card.style.transition = "opacity 200ms ease-out";
            card.style.opacity = "1";
          }
          setPhase("idle");
        }, RESET_DELAY_MS);
        return;
      }

      // Normal path: hide DOM card instantly, run particles.
      const card = cardRef.current;
      if (card) card.style.visibility = "hidden";
      tapTime = performance.now();
      material.uniforms.uTime.value = 0;
      material.uniforms.uActive.value = 1;
      setPhase("running");
    };

    const wrap = wrapRef.current;
    wrap?.addEventListener("click", handleTap);
    wrap?.addEventListener("touchstart", handleTap, { passive: true });

    return () => {
      cancelAnimationFrame(raf);
      wrap?.removeEventListener("click", handleTap);
      wrap?.removeEventListener("touchstart", handleTap);
      geom.dispose();
      material.dispose();
      texture.dispose();
      renderer.dispose();
      glRef.current = null;
    };
  }, [cardHeight]);

  // After completion, fade card back in for the loop.
  useEffect(() => {
    if (phase !== "done") return;
    const t = setTimeout(() => {
      const card = cardRef.current;
      if (card) {
        card.style.transition = "opacity 220ms ease-out";
        card.style.opacity = "0";
        card.style.visibility = "visible";
        // next frame, fade up
        requestAnimationFrame(() => {
          if (card) card.style.opacity = "1";
        });
      }
      // reset shader
      if (glRef.current) {
        glRef.current.material.uniforms.uActive.value = 0;
        glRef.current.material.uniforms.uTime.value = 0;
      }
      setPhase("idle");
    }, RESET_DELAY_MS - 200);
    return () => clearTimeout(t);
  }, [phase]);

  return (
    <main className={styles.page}>
      <StatusBar />
      <div
        ref={wrapRef}
        className={styles.cardWrap}
        style={{ width: CARD_WIDTH, height: cardHeight || undefined }}
      >
        <div
          ref={cardRef}
          className={styles.card}
          style={{ width: CARD_WIDTH, height: cardHeight || undefined }}
        >
          <div className={styles.date}>{CARD_DATE}</div>
          <p className={styles.body}>{CARD_BODY}</p>
        </div>
        <canvas
          ref={canvasRef}
          className={styles.overlay}
          style={{ width: CARD_WIDTH, height: cardHeight || undefined }}
        />
      </div>
      <div className={styles.hint}>tap the note</div>
    </main>
  );
}

function StatusBar() {
  return (
    <div className={styles.statusBar}>
      <span className={styles.time}>9:41</span>
      <div className={styles.statusRight}>
        <SignalIcon />
        <WifiIcon />
        <BatteryIcon />
      </div>
    </div>
  );
}

function SignalIcon() {
  return (
    <svg width="17" height="11" viewBox="0 0 17 11" fill="none" aria-hidden>
      <rect x="0" y="7" width="3" height="4" rx="0.6" fill="#fff" />
      <rect x="4.5" y="5" width="3" height="6" rx="0.6" fill="#fff" />
      <rect x="9" y="3" width="3" height="8" rx="0.6" fill="#fff" />
      <rect x="13.5" y="0" width="3" height="11" rx="0.6" fill="#fff" />
    </svg>
  );
}
function WifiIcon() {
  return (
    <svg width="16" height="11" viewBox="0 0 16 11" fill="none" aria-hidden>
      <path
        d="M8 10.2a1.3 1.3 0 1 0 0-2.6 1.3 1.3 0 0 0 0 2.6Z"
        fill="#fff"
      />
      <path
        d="M3.7 6.3a6 6 0 0 1 8.6 0l1.3-1.3a7.8 7.8 0 0 0-11.2 0l1.3 1.3Z"
        fill="#fff"
      />
      <path
        d="M.7 3.3a10.1 10.1 0 0 1 14.6 0l-1.3 1.3a8.2 8.2 0 0 0-12 0L.7 3.3Z"
        fill="#fff"
      />
    </svg>
  );
}
function BatteryIcon() {
  return (
    <svg width="27" height="12" viewBox="0 0 27 12" fill="none" aria-hidden>
      <rect
        x="0.5"
        y="0.5"
        width="22"
        height="11"
        rx="2.5"
        stroke="#fff"
        strokeOpacity="0.5"
      />
      <rect x="2" y="2" width="19" height="8" rx="1.3" fill="#fff" />
      <rect x="24" y="4" width="2" height="4" rx="0.8" fill="#fff" fillOpacity="0.5" />
    </svg>
  );
}

// Seeded hash for grid cells → [0, 1).
function hash21(x: number, y: number) {
  let h = x * 374761393 + y * 668265263;
  h = (h ^ (h >>> 13)) >>> 0;
  h = Math.imul(h, 1274126177) >>> 0;
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

// ===== Shaders =====
const VERT = /* glsl */ `
  precision highp float;
  attribute vec2 position;
  attribute vec2 aOrigin;
  attribute vec2 aUv;
  attribute float aSeed;
  attribute float aDelay;

  uniform float uTime;
  uniform float uActive;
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

    // Local time for this particle. Delay slides Phase 2 start in time.
    float t = uTime - aDelay * uDelaySpread;
    float life = uLife;

    // pre-tap rest pose — just sit at origin, fully visible? No — when idle (uActive=0),
    // we want zero output. We pass a discard flag via vDiscard so the fragment culls.
    if (uActive < 0.5) {
      vDiscard = 1.0;
      gl_Position = vec4(2.0, 2.0, 0.0, 1.0); // off-screen
      vAlpha = 0.0;
      return;
    }
    vDiscard = 0.0;

    // Phase clamp
    if (t < 0.0) t = 0.0;
    if (t > life) t = life;

    // Phase 1: crumble in place — tiny seeded jitter only.
    float p1 = clamp(t / uPhase1End, 0.0, 1.0);
    float jitterAmp = 1.6; // px
    vec2 jitter = vec2(
      (rand(aSeed * 12.9898) - 0.5),
      (rand(aSeed * 78.233) - 0.5)
    ) * jitterAmp * p1;

    // Phase 2: drift up-right with curl + per-seed speed variance + ease-out.
    float t2 = max(0.0, t - uPhase1End);
    float dur2 = max(0.001, life - uPhase1End);
    float n2 = clamp(t2 / dur2, 0.0, 1.0);
    // ease-out on acceleration → position uses smoothed integral
    float ease = 1.0 - pow(1.0 - n2, 2.2);
    float speedVar = 0.55 + rand(aSeed * 3.17) * 0.9; // 0.55–1.45
    float speed = uDriftSpeed * speedVar;
    vec2 drift = uDriftDir * speed * dur2 * ease;

    // Curl-ish turbulence — cheap seeded sin perturbation
    float a = aSeed * 6.2831 + t2 * 5.5;
    vec2 turb = vec2(sin(a), cos(a * 1.37)) * uTurbulence * n2;
    // Add a small perpendicular bias so the cloud spreads sideways too.
    vec2 perp = vec2(-uDriftDir.y, uDriftDir.x);
    turb += perp * (rand(aSeed * 5.91) - 0.5) * uTurbulence * 1.4 * n2;

    vec2 worldPx = aOrigin + jitter + drift + turb;

    // Convert CSS-px → clip space (ortho 0..res, y down).
    vec2 ndc = (worldPx / uResolution) * 2.0 - 1.0;
    ndc.y = -ndc.y;

    // Quad corner offset (position is in CSS px around 0,0)
    vec2 corner = position / uResolution * 2.0;
    corner.y = -corner.y;

    gl_Position = vec4(ndc + corner, 0.0, 1.0);

    // Opacity — full through Phase 1, ease-out fade in Phase 2.
    float fade = 1.0 - smoothstep(0.05, 1.0, n2);
    // Leading particles (low aDelay) fade slightly earlier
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
    // Drop the page background (fully outside card → alpha 0 in source);
    // also drop near-zero alpha texels so empty space doesn't emit.
    if (c.a < 0.02) discard;
    // The source canvas is fully opaque on the card rect, but text/wash regions are
    // distinguishable by color. We want everything within the card to disintegrate
    // (the card body itself dissolves too), so keep c as-is.
    float a = c.a * vAlpha;
    // premultiplied output
    gl_FragColor = vec4(c.rgb * a, a);
  }
`;
