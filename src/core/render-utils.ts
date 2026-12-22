import { RenderOptions, TextRegion, Translation } from './types';

/**
 * Shared translated-text drawing used by the local-file page, the offscreen
 * compositor (save-translated-page feature), and any future export surface.
 * Draws a rounded plate over each region and fits the translated text inside,
 * in the colors, opacity and text size of the user's overlay settings, so an
 * image looks the same saved as it does on the page.
 */

/** The overlay settings that apply here. Settings can be passed as they are. */
export type DrawOptions = Partial<
  Pick<RenderOptions, 'opacity' | 'backgroundColor' | 'textColor' | 'fontScale'>
>;

export function drawTranslationsOnCanvas(
  canvas: HTMLCanvasElement | OffscreenCanvas,
  regions: TextRegion[],
  translations: Translation[],
  options: DrawOptions = {}
): void {
  const ctx = canvas.getContext('2d') as
    CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null;
  if (!ctx) return;

  const fontScale = clampFontScale(options.fontScale);
  const byId = new Map(translations.map((t) => [t.id, t]));

  regions.forEach((region, index) => {
    const translation = byId.get(region.id) ?? translations[index];
    if (!translation) return;

    const { x, y, width, height } = region.boundingBox;

    // Only the plate is see-through; the text on it stays solid.
    ctx.globalAlpha = options.opacity || 1;
    ctx.fillStyle = options.backgroundColor ?? '#ffffff';
    roundRectPath(ctx, x, y, width, height, 6);
    ctx.fill();
    ctx.globalAlpha = 1;

    ctx.fillStyle = options.textColor ?? '#000000';
    drawWrappedText(ctx, translation.translatedText, x, y, width, height, fontScale);
  });
}

export function clampFontScale(scale: number | undefined): number {
  if (!scale || !Number.isFinite(scale)) return 1;
  return Math.min(1.6, Math.max(0.6, scale));
}

export function roundRectPath(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
): void {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

/** Scripts that may break between any two letters, so no single word sets a minimum width. */
const BREAKS_ANYWHERE =
  /[\u0e00-\u0eff\u1000-\u109f\u1780-\u17ff\u3040-\u30ff\u3400-\u9fff\uf900-\ufaff\uff00-\uffef]/;

/** Below this size, cutting a long word in two reads better than shrinking everything further. */
const SMALLEST_WHOLE_WORDS = 10;

/**
 * Wrap to a width, falling back to character breaks.
 *
 * Splitting on spaces cannot wrap a language that does not use them: a Japanese
 * or Chinese translation arrives as one enormous "word" and the old
 * `&& currentLine` guard meant it never broke at all. A long URL does the same
 * in any language. `measure` is injected so this stays testable without a
 * canvas context.
 */
export function wrapHorizontalText(
  text: string,
  maxWidth: number,
  measure: (candidate: string) => number
): string[] {
  const lines: string[] = [];

  const breakByCharacter = (chunk: string): void => {
    let line = '';
    for (const char of chunk) {
      const test = line + char;
      if (line && measure(test) > maxWidth) {
        lines.push(line);
        line = char;
      } else {
        line = test;
      }
    }
    if (line) {
      lines.push(line);
    }
  };

  let currentLine = '';

  for (const word of text.split(' ')) {
    const testLine = currentLine + (currentLine ? ' ' : '') + word;

    if (measure(testLine) <= maxWidth) {
      currentLine = testLine;
      continue;
    }

    if (currentLine) {
      lines.push(currentLine);
      currentLine = '';
    }

    if (measure(word) > maxWidth) {
      breakByCharacter(word);
    } else {
      currentLine = word;
    }
  }

  if (currentLine) {
    lines.push(currentLine);
  }

  return lines;
}

/**
 * Lines for `text`, at the largest size from `startSize` down that fits the box.
 *
 * Fitting the height is not enough. A bubble of vertical Japanese is tall and
 * narrow: text that fits its height at a large size still has words wider than
 * the box, which then came out cut in the middle or drawn past the edge.
 */
export function fitHorizontalText(
  measure: (text: string, fontPx: number) => number,
  text: string,
  maxWidth: number,
  maxHeight: number,
  { startSize, minSize, lineHeight }: { startSize: number; minSize: number; lineHeight: number }
): { lines: string[]; fontSize: number } {
  const words = text.split(/\s+/).filter((word) => word && !BREAKS_ANYWHERE.test(word));
  let fontSize = startSize;
  while (
    fontSize > SMALLEST_WHOLE_WORDS &&
    words.some((word) => measure(word, fontSize) > maxWidth)
  ) {
    fontSize -= 1;
  }

  const layout = (): string[] =>
    wrapHorizontalText(text, maxWidth, (candidate) => measure(candidate, fontSize));
  let lines = layout();
  while (fontSize > minSize && lines.length * fontSize * lineHeight > maxHeight) {
    fontSize -= 1;
    lines = layout();
  }
  return { lines, fontSize };
}

/** Word-wrap and vertically center text in a box, shrinking to fit, then
 *  applying the user's font scale. Exported for unit tests. */
export function layoutWrappedText(
  measure: (text: string, fontPx: number) => number,
  text: string,
  maxWidth: number,
  maxHeight: number,
  fontScale = 1
): { lines: string[]; fontSize: number } {
  const padding = 4;
  const { lines, fontSize } = fitHorizontalText(
    measure,
    text.trim().replace(/\s+/g, ' '),
    maxWidth - padding * 2,
    maxHeight - padding * 2,
    {
      startSize: Math.max(11, Math.min(28, Math.floor(maxHeight * 0.3))),
      minSize: 10,
      lineHeight: 1.25,
    }
  );

  return { lines, fontSize: Math.round(fontSize * clampFontScale(fontScale)) };
}

function drawWrappedText(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  maxWidth: number,
  maxHeight: number,
  fontScale: number
): void {
  const padding = 4;
  const { lines, fontSize } = layoutWrappedText(
    (t, size) => {
      ctx.font = `${size}px system-ui, sans-serif`;
      return ctx.measureText(t).width;
    },
    text,
    maxWidth,
    maxHeight,
    fontScale
  );

  ctx.font = `${fontSize}px system-ui, sans-serif`;
  ctx.textBaseline = 'top';
  const lineHeight = fontSize * 1.25;
  const blockHeight = lines.length * lineHeight;
  let cursorY = y + Math.max(padding, (maxHeight - blockHeight) / 2);
  for (const line of lines) {
    const lineWidth = ctx.measureText(line).width;
    const cursorX = x + Math.max(padding, (maxWidth - lineWidth) / 2);
    ctx.fillText(line, cursorX, cursorY);
    cursorY += lineHeight;
  }
}
