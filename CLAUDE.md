# Disintegrate Replica — Rules

This codebase is a pixel-faithful replica of Safari's "Hide Distracting Items" disintegration animation. Replica first; finish over configurability.

## Inviolable

- **No UI controls, sliders, dat.GUI, leva, or parameter panels.** The only interaction: tap/click the card → it disintegrates → resets after a beat.
- **No DOM snapshotting libraries** (`html-to-image`, `html2canvas`, etc). For the original `/` journal card, the source texture is hand-drawn to an offscreen `<canvas>` via Canvas 2D (single most important fidelity constraint). For the `/playground` blog (where dissolving arbitrary reader-selected blocks is required), a custom focused snapshotter using only Canvas 2D + `drawImage` is permitted — but not third-party DOM snapshot libraries.
- **No CSS transitions / Motion** for the disintegration. All particle motion lives in the vertex shader, driven by a single `uTime` uniform.
- **No `THREE.Points`.** Use `InstancedBufferGeometry` + per-instance attributes (instanced quads).
- Three.js r128 pinned exactly. Do not upgrade.
- Respect `prefers-reduced-motion`: instant hide with 150ms opacity fade, no particles.
- ~950ms lifetime is the spec — do not "shorten for snappiness."
- Two phases: crumble-in-place (~120ms) → drift up-right (~25°) for ~830ms. Never collapse to one phase.
- Top-right particles lead, bottom-left lingers (delay keyed to position).
- Cyan/iOS-blue selection specks are required — sample the tinted texture variant.
- Discard fully-transparent texels in the fragment shader so only ink + wash emit particles.
- The hand-off must be seamless: first particle frame is pixel-identical to the DOM card it replaces.

## Phase locks (do not regress)

- After Phase 0: route structure, pinned Three version.
- After Phase 1: card visual design, text, colors, geometry.
- After Phase 2: offscreen draw routine, tinted variant.
- After Phase 3: instance attribute layout, grid density.
- After Phase 5: swap timing, rect alignment.

## Shader tunables (constants only — NOT UI)

`LIFE≈0.95`, `PHASE1_END≈0.12`, `DRIFT_ANGLE≈25°`, `DRIFT_SPEED`, `TURBULENCE`, `PARTICLE_PX≈3`, `DELAY_SPREAD`.
