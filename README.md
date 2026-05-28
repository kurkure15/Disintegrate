[![Next.js](https://img.shields.io/badge/Next.js-14-000?style=flat&logo=next.js&logoColor=white)](https://nextjs.org)
[![React](https://img.shields.io/badge/React-18-149eca?style=flat&logo=react&logoColor=white)](https://react.dev)
[![Three.js](https://img.shields.io/badge/Three.js-r128-049ef4?style=flat&logo=three.js&logoColor=white)](https://threejs.org)
[![TypeScript](https://img.shields.io/badge/TypeScript-5-3178c6?style=flat&logo=typescript&logoColor=white)](https://www.typescriptlang.org)

✨ Disintegrate
==============

A WebGL study of Safari's **Distraction Control** disintegration — text and images you can dissolve into a drifting cloud of bright specks.

[Routes](#routes)  ·  [A closer look](#a-closer-look)  ·  [Running it](#running-it)  ·  [Built with](#built-with)

---

## About

The moment Safari makes a distracting element vanish into dust, two things happen at once: the element *crumbles in place* for a beat, then drifts up and to the right, thinning as it goes — while the page reflows underneath. Most web clones translate immediately and finish in 300ms; Apple's takes almost a full second.

This is a **portfolio / interaction-engineering piece** — the goal is fidelity and feel, not a general-purpose library. The animation is locked to the reference: two phases, ~950ms life, 25° up-right drift, tens of thousands of instanced particles, all motion driven by a single shader uniform.

## Routes

There are two routes, both running the same engine:

*   **`/`**  &nbsp; A pixel-faithful recreation of the iOS Notes journal card from the Apple reference. Tap once and watch it disintegrate; it heals after a beat so you can play it again.
*   **`/playground`**  &nbsp; A short editorial blog post that's secretly an interactive playground. Hit **Select**, tap any image, heading, or paragraph, then **Disintegrate** — the page reflows up while the ghost particles drift. Tap **Undo** and the same particles fly back in and reassemble. Everything heals.

## Interactions

*   🪨  **Two-phase dissolve** — crumble in place for ~50ms, then drift up-right at 25° with curl turbulence; tens of thousands of instanced quads, all motion in the vertex shader
*   ✨  **Reverse disintegration** — Undo plays the dissolve backwards; particles fly in from up-right and reassemble into the source pixels
*   📐  **Custom DOM snapshot** — `<canvas>` 2D draws text using `Range.getClientRects()` so each glyph lands exactly where the browser laid it out; `<img>` snapshotted via `drawImage`. No third-party DOM-to-image library.
*   🎯  **iOS-style selection** — warm amber wash with breathing-room padding around the block; single-select; reflow happens *during* the dissolve, not after
*   🪟  **Liquid-glass control bar** — saturated backdrop blur, hairline border, layered shadows; buttons fade-and-scale in/out as available actions change
*   ♿  **Reduced Motion** — every effect has an instant-fade fallback, no particles, no shaders fired

## A closer look

**The shader.** A single `InstancedBufferGeometry` of 6-vertex quads, instanced once per ~3 device-pixel cell. Each instance carries `aOrigin`, `aUv`, `aSeed`, `aDelay`. The vertex shader runs both phases from a single `uTime` uniform: Phase 1 jitter for the granulation read, Phase 2 drift along a 25° vector with per-seed speed variance and cheap seeded curl turbulence. Opacity fades with smoothstep, leading particles (low delay) fade first. The fragment shader samples the source texture and discards near-zero-alpha texels so empty space doesn't emit.

**The handoff.** When you tap, the canvas is pre-rendered synchronously at `uTime=0` *before* the DOM element hides — so the moment the source goes `visibility:hidden`, the canvas underneath is already showing the same pixels at the same positions. `tapTime` is backdated by 24ms so the first rAF tick after the swap already shows visible drift. No flash, no empty frame, no static beat. The reverse path inverts this: pre-render at `uTime=LIFE` (everything faded out), then animate down to 0.

**The reflow.** While particles play their ~950ms life, the source element's layout slot collapses (height + margins + padding) over 600ms with an `easeOutQuint` curve. Page reflows up smoothly *under* the drifting ghost. Undo runs the same animation in reverse: layout slot expands while particles converge.

**Custom snapshot.** No `html-to-image` / `html2canvas`. For each block: walk the DOM, find text nodes and `<img>` descendants, use `range.getClientRects()` to discover where the browser laid out every line of text, and render that line with `fillText` at the same position using the parent's computed font. Images snapshot directly via `drawImage`. Smaller, no dependencies, sidesteps tainted-canvas headaches.

## Running it

```bash
npm install
npm run dev
```

Open <http://localhost:3000> for the original journal card, or <http://localhost:3000/playground> for the blog.

To use it from another device on your LAN (e.g. a phone), bind the dev server to `0.0.0.0`:

```bash
npx next dev -H 0.0.0.0
```

## Project structure

```
disintegrate/
├── app/
│   ├── Disintegrate.tsx              The original "/" journal card replica
│   ├── Disintegrate.module.css
│   ├── playground/
│   │   ├── Playground.tsx            Selection + delete + undo + reflow
│   │   ├── disintegrate-engine.ts    Reusable engine (same shaders, locked constants)
│   │   └── snapshot-block.ts         Custom Canvas-2D DOM snapshotter
│   ├── layout.tsx
│   └── globals.css
├── public/blog/                      Hero / figure images for the playground post
└── CLAUDE.md                         Inviolable rules and phase locks
```

## Built with

[Next.js 14](https://nextjs.org) (App Router) · [Three.js r128](https://threejs.org) pinned · [TypeScript](https://www.typescriptlang.org) · raw GLSL vertex + fragment shaders · `InstancedBufferGeometry` instanced quads (no `THREE.Points`) · [Inter + Inter Display](https://rsms.me/inter/) from Rasmus Andersson's CDN · custom Canvas 2D DOM snapshotter (no `html-to-image`)

## Credits

Disintegration concept from Apple's **Safari Distraction Control** ("Hide Distracting Items").
Typography from [Rasmus Andersson](https://rsms.me/inter).

