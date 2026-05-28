"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import styles from "./Playground.module.css";
import { disintegrateAtRect } from "./disintegrate-engine";
import { snapshotBlock } from "./snapshot-block";

type SelectionState = {
  el: HTMLElement;
  id: string;
} | null;

// A removed block we can undo back into existence using its saved snapshot.
type RemovedBlock = {
  id: string;
  el: HTMLElement;
  canvas: HTMLCanvasElement;
};

// Breathing room between the selected block and the selection wash.
const WASH_PADDING = 10;

export default function Playground() {
  const [selectMode, setSelectMode] = useState(false);
  const [selection, setSelection] = useState<SelectionState>(null);
  const [hoverEl, setHoverEl] = useState<HTMLElement | null>(null);
  const [removedStack, setRemovedStack] = useState<RemovedBlock[]>([]);
  const articleRef = useRef<HTMLElement>(null);

  // Track hover/selection wash position (anchored to element via getBoundingClientRect).
  const [hoverRect, setHoverRect] = useState<DOMRect | null>(null);
  const [selectedRect, setSelectedRect] = useState<DOMRect | null>(null);
  const updateWashRects = useCallback(() => {
    setHoverRect(hoverEl?.getBoundingClientRect() ?? null);
    setSelectedRect(selection?.el.getBoundingClientRect() ?? null);
  }, [hoverEl, selection]);
  useEffect(() => {
    updateWashRects();
    window.addEventListener("scroll", updateWashRects, { passive: true });
    window.addEventListener("resize", updateWashRects);
    return () => {
      window.removeEventListener("scroll", updateWashRects);
      window.removeEventListener("resize", updateWashRects);
    };
  }, [updateWashRects]);

  // Wire select-mode behavior on the article via event delegation.
  useEffect(() => {
    if (!selectMode) {
      setHoverEl(null);
      setSelection(null);
      return;
    }
    const article = articleRef.current;
    if (!article) return;

    const findBlock = (target: EventTarget | null): HTMLElement | null => {
      let n = target as HTMLElement | null;
      while (n && n !== article) {
        if (n.hasAttribute?.("data-disintegrable")) return n;
        n = n.parentElement;
      }
      return null;
    };

    const onPointerMove = (e: PointerEvent) => {
      // Touch doesn't have hover semantics — skip it. Mouse + pen do.
      if (e.pointerType === "touch") return;
      setHoverEl(findBlock(e.target));
    };
    const onPointerLeave = () => setHoverEl(null);
    const onClick = (e: MouseEvent) => {
      const el = findBlock(e.target);
      if (!el) return;
      e.preventDefault();
      e.stopPropagation();
      const id = el.id;
      setSelection({ el, id });
    };

    // Esc exits select mode (deselects first if anything is selected).
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        if (selection) {
          setSelection(null);
        } else {
          setSelectMode(false);
        }
      }
    };

    article.addEventListener("pointermove", onPointerMove);
    article.addEventListener("pointerleave", onPointerLeave);
    article.addEventListener("click", onClick, true);
    window.addEventListener("keydown", onKey);
    return () => {
      article.removeEventListener("pointermove", onPointerMove);
      article.removeEventListener("pointerleave", onPointerLeave);
      article.removeEventListener("click", onClick, true);
      window.removeEventListener("keydown", onKey);
    };
  }, [selectMode, selection]);

  const handleDelete = useCallback(async () => {
    if (!selection) return;
    const el = selection.el;

    // prefers-reduced-motion path: just fade and collapse.
    if (
      typeof window !== "undefined" &&
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches
    ) {
      // For reduced-motion we still snapshot so Undo can reverse it later if the user
      // taps the undo icon (which uses the engine's reverse path on next reload of motion).
      const { canvas: rmCanvas } = await snapshotBlock(el);
      el.style.transition = "opacity 150ms ease-out";
      el.style.opacity = "0";
      window.setTimeout(() => {
        el.style.display = "none";
        setRemovedStack((prev) => [...prev, { id: selection.id, el, canvas: rmCanvas }]);
        setSelection(null);
      }, 160);
      return;
    }

    // Snapshot first (uses element's current layout).
    const { canvas, rect } = await snapshotBlock(el);

    // Hide the source element instantly; collapse its layout slot smoothly
    // during the dissolve so the page reflows up while the ghost particles drift.
    // Each property must be listed explicitly — shorthand margin/padding don't transition.
    const heightBefore = el.getBoundingClientRect().height;
    el.style.visibility = "hidden";
    el.style.transition =
      "height 600ms cubic-bezier(0.22, 1, 0.36, 1)," +
      "margin-top 600ms cubic-bezier(0.22, 1, 0.36, 1)," +
      "margin-bottom 600ms cubic-bezier(0.22, 1, 0.36, 1)," +
      "padding-top 600ms cubic-bezier(0.22, 1, 0.36, 1)," +
      "padding-bottom 600ms cubic-bezier(0.22, 1, 0.36, 1)";
    el.style.height = `${heightBefore}px`;
    el.style.overflow = "hidden";
    // Next frame: collapse height to 0 (reflow during dissolve).
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        el.style.height = "0px";
        el.style.marginTop = "0px";
        el.style.marginBottom = "0px";
        el.style.paddingTop = "0px";
        el.style.paddingBottom = "0px";
      });
    });

    setSelection(null);
    setHoverEl(null);

    disintegrateAtRect({
      sourceCanvas: canvas,
      rect,
      onDone: () => {
        el.style.display = "none";
        setRemovedStack((prev) => [...prev, { id: selection.id, el, canvas }]);
      },
    });
  }, [selection]);

  // Undo the most-recently-removed block: reverse-disintegrate it back into existence,
  // while its layout slot smoothly expands beneath the converging particles.
  const handleUndo = useCallback(() => {
    setRemovedStack((prev) => {
      if (prev.length === 0) return prev;
      const last = prev[prev.length - 1];
      const el = last.el;

      // prefers-reduced-motion: just restore instantly, no animation.
      if (
        typeof window !== "undefined" &&
        window.matchMedia?.("(prefers-reduced-motion: reduce)").matches
      ) {
        el.style.display = "";
        el.style.visibility = "";
        el.style.opacity = "";
        el.style.transition = "";
        el.style.height = "";
        el.style.marginTop = "";
        el.style.marginBottom = "";
        el.style.paddingTop = "";
        el.style.paddingBottom = "";
        el.style.overflow = "";
        return prev.slice(0, -1);
      }

      // Step 1: bring the element back to layout but keep it invisible (particles fill in).
      el.style.transition = "";
      el.style.display = "";
      el.style.opacity = "";
      el.style.overflow = "";
      el.style.height = "";
      el.style.marginTop = "";
      el.style.marginBottom = "";
      el.style.paddingTop = "";
      el.style.paddingBottom = "";
      el.style.visibility = "hidden";

      // Step 2: measure the natural rect at full size — that's where particles converge.
      const naturalRect = el.getBoundingClientRect();
      const naturalHeight = naturalRect.height;

      // Step 3: collapse the layout slot to 0 so siblings haven't shifted yet.
      el.style.height = "0px";
      el.style.marginTop = "0px";
      el.style.marginBottom = "0px";
      el.style.paddingTop = "0px";
      el.style.paddingBottom = "0px";
      el.style.overflow = "hidden";
      // Force layout to apply the collapse before kicking the transition.
      void el.getBoundingClientRect();

      // Step 4: smoothly expand the layout slot over 600ms (siblings glide down).
      el.style.transition =
        "height 600ms cubic-bezier(0.22, 1, 0.36, 1)," +
        "margin-top 600ms cubic-bezier(0.22, 1, 0.36, 1)," +
        "margin-bottom 600ms cubic-bezier(0.22, 1, 0.36, 1)," +
        "padding-top 600ms cubic-bezier(0.22, 1, 0.36, 1)," +
        "padding-bottom 600ms cubic-bezier(0.22, 1, 0.36, 1)";
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          el.style.height = `${naturalHeight}px`;
          el.style.marginTop = "";
          el.style.marginBottom = "";
          el.style.paddingTop = "";
          el.style.paddingBottom = "";
        });
      });

      // Step 5: play the reverse disintegration into the FINAL rect (where the element
      // will be once expansion completes — top-edge is fixed since siblings only shift below).
      disintegrateAtRect({
        sourceCanvas: last.canvas,
        rect: {
          left: naturalRect.left,
          top: naturalRect.top,
          width: naturalRect.width,
          height: naturalHeight,
        },
        reverse: true,
        onDone: () => {
          // Particles have settled to the grid — clear ALL inline overrides so the
          // element renders as a normal DOM block again.
          el.style.visibility = "";
          el.style.transition = "";
          el.style.height = "";
          el.style.overflow = "";
        },
      });

      return prev.slice(0, -1);
    });
  }, []);

  return (
    <div className={styles.page}>
      <article ref={articleRef} className={`${styles.article} ${selectMode ? styles.selecting : ""}`}>
        <header data-disintegrable id="block-title" className={styles.titleBlock}>
          <h1 className={styles.title}>Everything Here Can Turn to Dust</h1>
          <p className={styles.standfirst}>
            <em>A short post about an animation — and a post you can take apart. Hit Select, then delete anything you like.</em>
          </p>
        </header>

        <figure data-disintegrable id="block-hero" className={`${styles.figure} ${styles.figureFullBleed}`}>
          <BlogImage src="/blog/macro.png" alt="" aspect="21 / 9" />
        </figure>

        <p data-disintegrable id="block-intro" className={styles.paragraph}>
          Apple built a small piece of magic into Safari: a way to make any distracting
          thing on a page vanish in a burst of particles. Most people see it once and
          move on. This is a closer look — and, since reading about an effect is less
          fun than playing with one, every block on this page can be disintegrated.
          There&apos;s a Select button floating below. Use it on anything: this paragraph
          included.
        </p>

        <h2 data-disintegrable id="block-h1" className={styles.heading}>
          It starts with a snapshot
        </h2>
        <p data-disintegrable id="block-p1" className={styles.paragraph}>
          The trick isn&apos;t destroying the element — it&apos;s destroying a <em>picture</em> of
          it. The moment you delete something, the browser quietly takes a snapshot,
          hides the real thing, and plays the whole disintegration on the captured image
          while the page reflows underneath. Two layers, one illusion.
        </p>
        <figure data-disintegrable id="block-fig-snapshot" className={styles.figure}>
          <BlogImage src="/blog/blend.png" alt="" aspect="16 / 9" />
          <figcaption className={styles.caption}>
            The element becomes a texture; the texture becomes particles.
          </figcaption>
        </figure>

        <h2 data-disintegrable id="block-h2" className={styles.heading}>
          Tens of thousands of specks
        </h2>
        <p data-disintegrable id="block-p2" className={styles.paragraph}>
          That snapshot is sliced into a grid — one tiny particle per few pixels — and
          handed to the GPU. Each speck remembers its colour and where it came from. On
          a phone that&apos;s forty-odd thousand particles, and they cost almost nothing to
          move, because all the motion happens in a shader.
        </p>
        <figure data-disintegrable id="block-fig-field" className={`${styles.figure} ${styles.figureSquare}`}>
          <BlogImage src="/blog/shapes.png" alt="" aspect="1 / 1" />
          <figcaption className={styles.caption}>
            A field of particles, each sampling the image it came from.
          </figcaption>
        </figure>

        <h2 data-disintegrable id="block-h3" className={styles.heading}>
          It happens in two acts
        </h2>
        <p data-disintegrable id="block-p3a" className={styles.paragraph}>
          The part everyone gets wrong: it isn&apos;t one motion. First the element <em>crumbles
          in place</em> — granulating into a still cloud for a tenth of a second, barely
          moving. Only then does it drift, up and to the right, thinning as it goes.
        </p>
        <p data-disintegrable id="block-p3b" className={styles.paragraph}>
          That pause is everything. Skip it and the effect looks like wind. Keep it and
          the thing looks <em>un-made</em>, which is the feeling Apple was after.
        </p>
        <figure data-disintegrable id="block-fig-twophase" className={styles.figure}>
          <BlogImage src="/blog/blend.png" alt="" aspect="16 / 9" />
          <figcaption className={styles.caption}>
            Hold, then leave. The order is the whole trick.
          </figcaption>
        </figure>

        <figure data-disintegrable id="block-fig-grain" className={styles.figure}>
          <BlogImage src="/blog/shapes.png" alt="" aspect="16 / 9" />
          <figcaption className={styles.caption}>Drift.</figcaption>
        </figure>

        <h2 data-disintegrable id="block-h4" className={styles.heading}>
          Now wreck it
        </h2>
        <p data-disintegrable id="block-p4" className={styles.paragraph}>
          Enough reading. Tap Select, then start deleting — the images, the headings,
          this very sentence. Everything heals when you hit Restore, so don&apos;t be
          precious about it. (If you delete the whole post, that&apos;s a valid review.)
        </p>

        <figure data-disintegrable id="block-closer" className={`${styles.figure} ${styles.figureFullBleed}`}>
          <BlogImage src="/blog/macro.png" alt="" aspect="21 / 9" />
        </figure>

        <footer data-disintegrable id="block-footer" className={styles.footer}>
          Built as a study of Safari&apos;s Distraction Control. The dust is real — WebGL
          particles, not a video.
        </footer>
      </article>

      {/* Hover wash (only in select mode, only when nothing's selected) — padded out so
          it doesn't touch the content. */}
      {selectMode && hoverEl && !selection && hoverRect && (
        <div
          className={styles.wash}
          style={{
            top: hoverRect.top - WASH_PADDING,
            left: hoverRect.left - WASH_PADDING,
            width: hoverRect.width + WASH_PADDING * 2,
            height: hoverRect.height + WASH_PADDING * 2,
          }}
          aria-hidden
        />
      )}

      {/* Selection wash + delete pill */}
      {selectMode && selection && selectedRect && (
        <div
          className={`${styles.wash} ${styles.washSelected}`}
          style={{
            top: selectedRect.top - WASH_PADDING,
            left: selectedRect.left - WASH_PADDING,
            width: selectedRect.width + WASH_PADDING * 2,
            height: selectedRect.height + WASH_PADDING * 2,
          }}
          aria-hidden
        />
      )}
      {/* Floating glass control bar. Buttons are ALWAYS mounted and toggle a `hidden`
          class so they fade + scale in/out smoothly instead of popping. */}
      <div className={styles.controlBar}>
        <button
          className={`${styles.controlBtn} ${selectMode ? styles.controlBtnActive : ""}`}
          onClick={() => setSelectMode((v) => !v)}
          aria-pressed={selectMode}
        >
          {selectMode ? "Done" : "Select"}
        </button>
        <button
          className={`${styles.controlBtn} ${styles.controlBtnIcon} ${styles.controlBtnDelete} ${
            selectMode && selection ? "" : styles.controlBtnHidden
          }`}
          onClick={handleDelete}
          aria-label="Disintegrate selected block"
          aria-hidden={!(selectMode && selection)}
          tabIndex={selectMode && selection ? 0 : -1}
          title="Disintegrate"
        >
          <TrashIcon />
        </button>
        <button
          className={`${styles.controlBtn} ${styles.controlBtnIcon} ${
            removedStack.length > 0 ? "" : styles.controlBtnHidden
          }`}
          onClick={handleUndo}
          aria-label={removedStack.length > 0 ? `Undo (${removedStack.length})` : "Undo"}
          aria-hidden={removedStack.length === 0}
          tabIndex={removedStack.length > 0 ? 0 : -1}
          title={removedStack.length > 0 ? `Undo last (${removedStack.length} remaining)` : ""}
        >
          <UndoIcon />
        </button>
      </div>
    </div>
  );
}

function ImagePlaceholder({ label, aspect }: { label: string; aspect: string }) {
  return (
    <div className={styles.imagePlaceholder} style={{ aspectRatio: aspect }}>
      <span>{label}</span>
    </div>
  );
}

function BlogImage({ src, alt, aspect }: { src: string; alt: string; aspect: string }) {
  return (
    <div className={styles.imageFrame} style={{ aspectRatio: aspect }}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={src} alt={alt} className={styles.image} crossOrigin="anonymous" draggable={false} />
    </div>
  );
}

function TrashIcon() {
  // SF Symbols-style trash: rounded body, lid, two ticks.
  return (
    <svg width="18" height="18" viewBox="0 0 18 18" fill="none" aria-hidden>
      <path
        d="M6.5 2.5h5M3 5h12M5 5l.6 9.1a1.4 1.4 0 0 0 1.4 1.3h4a1.4 1.4 0 0 0 1.4-1.3L13 5M7.5 8v4.5M10.5 8v4.5"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function UndoIcon() {
  // SF Symbols-style arrow.uturn.backward.
  return (
    <svg width="18" height="18" viewBox="0 0 18 18" fill="none" aria-hidden>
      <path
        d="M5.5 6.5h6.25a3.75 3.75 0 0 1 0 7.5H7"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M7.5 4 4 6.5 7.5 9"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
