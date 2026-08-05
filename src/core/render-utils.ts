import { TextRegion, Translation } from './types';

/**
 * Shared translated-text drawing used by the local-file page, the offscreen
 * compositor (save-translated-page feature), and any future export surface.
 * Draws white rounded plates over each region and fits the translated text
 * inside, honoring the user's font scale preference.
 */

export interface DrawOptions {
  fontScale?: number; // 1 = automatic fit; 1.2 = 20% larger, etc.
  backgroundColor?: string;
  textColor?: string;
}

export function drawTranslationsOnCanvas(
  canvas: HTMLCanvasElement | OffscreenCanvas,
  regions: TextRegion[],
  translations: Translation[],
  options: DrawOptions = {}
): void {
  const ctx = canvas.getContext('2d') as
    | CanvasRenderingContext2D
    | OffscreenCanvasRenderingContext2D
    | null;
  if (!ctx) return;

  const fontScale = clampFontScale(options.fontScale);
  const byId = new Map(translations.map((t) => [t.id, t]));

  regions.forEach((region, index) => {
    const translation = byId.get(region.id) ?? translations[index];
    if (!translation) return;

    const { x, y, width, height } = region.boundingBox;

    ctx.fillStyle = options.backgroundColor ?? 'rgba(255, 255, 255, 0.92)';
    ctx.strokeStyle = 'rgba(0, 0, 0, 0.25)';
    ctx.lineWidth = 1;
    roundRectPath(ctx, x, y, width, height, 6);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = options.textColor ?? '#111';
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
  let fontSize = Math.max(11, Math.min(28, Math.floor(maxHeight * 0.3)));

  const layout = (size: number): string[] => {
    const words = text.split(/\s+/);
    const lines: string[] = [];
    let line = '';
    for (const word of words) {
      const attempt = line ? `${line} ${word}` : word;
      if (measure(attempt, size) > maxWidth - padding * 2 && line) {
        lines.push(line);
        line = word;
      } else {
        line = attempt;
      }
    }
    if (line) lines.push(line);
    return lines;
  };

  let lines = layout(fontSize);
  while (fontSize > 10 && lines.length * fontSize * 1.25 > maxHeight - padding * 2) {
    fontSize -= 1;
    lines = layout(fontSize);
  }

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
