// Minimal DOM-to-canvas snapshotter for the blog's specific block types:
// paragraphs, headings, figures (image + figcaption). No third-party library —
// only Canvas 2D drawImage + fillText, reading the element's computed style.
//
// Strategy: walk the element. For each text node found inside it, use Range.getClientRects()
// to discover exactly where the browser laid out each line, and render that line with
// fillText at the same position using the same computed font. For each <img> descendant,
// drawImage at its position. This sidesteps full layout replication — we trust the browser
// for layout and only re-render the content into a canvas.

type Box = { x: number; y: number; w: number; h: number };

export async function snapshotBlock(element: HTMLElement): Promise<{
  canvas: HTMLCanvasElement;
  rect: { left: number; top: number; width: number; height: number };
}> {
  // Make sure web fonts are loaded so fillText matches the on-screen layout.
  if ((document as any).fonts?.ready) {
    await (document as any).fonts.ready;
  }

  const elRect = element.getBoundingClientRect();
  const dpr = Math.min(window.devicePixelRatio || 1, 3);
  const w = Math.max(1, Math.round(elRect.width));
  const h = Math.max(1, Math.round(elRect.height));

  const canvas = document.createElement("canvas");
  canvas.width = w * dpr;
  canvas.height = h * dpr;
  const ctx = canvas.getContext("2d")!;
  ctx.scale(dpr, dpr);

  // Walk and render.
  renderElement(element, ctx, elRect);

  return {
    canvas,
    rect: { left: elRect.left, top: elRect.top, width: elRect.width, height: elRect.height },
  };
}

function renderElement(el: Element, ctx: CanvasRenderingContext2D, base: DOMRect) {
  // Optional: paint the element's own background if it has one (rounded rect not needed
  // for our blog — blocks are transparent and sit on the page bg).
  const cs = getComputedStyle(el);
  const bg = cs.backgroundColor;
  if (bg && bg !== "rgba(0, 0, 0, 0)" && bg !== "transparent") {
    const r = el.getBoundingClientRect();
    ctx.fillStyle = bg;
    ctx.fillRect(r.left - base.left, r.top - base.top, r.width, r.height);
  }

  // Render images directly.
  if (el.tagName === "IMG") {
    const img = el as HTMLImageElement;
    if (img.complete && img.naturalWidth > 0) {
      const r = img.getBoundingClientRect();
      ctx.drawImage(img, r.left - base.left, r.top - base.top, r.width, r.height);
    }
    return;
  }

  // For each child node: text nodes get drawn line-by-line via getClientRects;
  // element children recurse.
  for (const child of Array.from(el.childNodes)) {
    if (child.nodeType === Node.TEXT_NODE) {
      drawTextNode(child as Text, el as HTMLElement, ctx, base);
    } else if (child.nodeType === Node.ELEMENT_NODE) {
      renderElement(child as Element, ctx, base);
    }
  }
}

function drawTextNode(
  node: Text,
  parentEl: HTMLElement,
  ctx: CanvasRenderingContext2D,
  base: DOMRect,
) {
  const text = node.textContent ?? "";
  if (!text.trim()) return;

  const cs = getComputedStyle(parentEl);
  const fontSize = parseFloat(cs.fontSize);
  const lineHeight = parseFloat(cs.lineHeight) || fontSize * 1.4;
  ctx.fillStyle = cs.color;
  ctx.font = `${cs.fontStyle} ${cs.fontVariant} ${cs.fontWeight} ${cs.fontSize}/${cs.lineHeight} ${cs.fontFamily}`;
  ctx.textBaseline = "alphabetic";

  // Use Range.getClientRects() to get the actual laid-out line rects for this text node.
  // Each rect is one visual line (or fragment thereof).
  const range = document.createRange();
  range.selectNodeContents(node);
  const rects = range.getClientRects();

  if (rects.length === 0) return;

  // Build the per-line text by walking the rects and slicing the text content to match.
  // Each rect corresponds to a contiguous run of characters laid out on one line.
  // We approximate the split points using character-by-character width measurement.
  const chars = Array.from(text);
  let charIndex = 0;
  for (let li = 0; li < rects.length; li++) {
    const r = rects[li];
    const x = r.left - base.left;
    const yBaseline = r.bottom - base.top - (lineHeight - fontSize) * 0.15;
    // Greedy: keep adding chars until ctx.measureText width exceeds r.width.
    let line = "";
    while (charIndex < chars.length) {
      const tryLine = line + chars[charIndex];
      const tw = ctx.measureText(tryLine).width;
      if (tw > r.width + 0.5 && line.length > 0) break;
      line = tryLine;
      charIndex++;
      // Stop after the last char in this line if there's a natural break (space at end).
      if (line.endsWith(" ") && ctx.measureText(line).width >= r.width * 0.97) break;
    }
    // Trim trailing whitespace inserted at line break.
    ctx.fillText(line.replace(/\s+$/, ""), x, yBaseline);
  }
}
