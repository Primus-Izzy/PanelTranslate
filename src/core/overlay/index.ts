import { Translation, TextRegion, RenderOptions } from '../types';
import { clampFontScale } from '../render-utils';

export interface OverlayRenderer {
  renderOverlay(
    image: HTMLImageElement,
    translations: Translation[],
    regions: TextRegion[],
    options?: RenderOptions
  ): Promise<void>;

  clearOverlay(image: HTMLImageElement): void;
  setRenderMode(mode: RenderOptions['mode']): void;
  exportTranslatedImage(image: HTMLImageElement): Promise<Blob>;
  updateAppearance(options: Partial<RenderOptions>): void;
  /** Show or hide one image's overlay without destroying it (view toggle). */
  setOverlayVisible(image: HTMLImageElement, visible: boolean): void;
  /** Show or hide every overlay this renderer manages. */
  setAllOverlaysVisible(visible: boolean): void;
  hasOverlay(image: HTMLImageElement): boolean;
}

/**
 * Lay vertical text out as columns of characters running top to bottom.
 *
 * The previous implementation tested `lines.length * lineHeight > maxHeight`
 * while only appending to `lines` inside that same branch, so its length never
 * left zero, the test never became true, and the whole translation rendered as
 * one rotated line spilling out of the bubble. Column capacity follows from the
 * box height, so compute it directly.
 */
export function wrapVerticalText(text: string, maxHeight: number, fontSize: number): string[] {
  const charHeight = fontSize * 1.2;
  const maxPerColumn = Math.max(1, Math.floor(maxHeight / charHeight));

  const columns: string[] = [];
  let column = '';

  for (const char of text) {
    if (column.length >= maxPerColumn) {
      columns.push(column);
      column = '';
    }
    column += char;
  }

  if (column) {
    columns.push(column);
  }

  return columns;
}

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

export class CanvasOverlayRenderer implements OverlayRenderer {
  private renderMode: RenderOptions['mode'] = 'overlay';
  private defaultOptions: RenderOptions = {
    mode: 'overlay',
    preserveOriginal: false,
    fontMatching: true,
    bubbleDetection: true,
    opacity: 0.9,
    backgroundColor: '#ffffff',
    textColor: '#000000',
  };
  private fontMatcher: FontMatcher;
  private bubbleDetector: BubbleDetector;
  private overlayElements: Map<HTMLImageElement, HTMLElement> = new Map();
  /**
   * Detaches the scroll/resize listeners for one image's overlay.
   *
   * Without this the listeners outlived the canvas: clearOverlay removed the
   * element but nothing removed the handlers, so every translated panel left
   * two live listeners behind. They leak the canvas and image they close over,
   * and each one still measures layout on every scroll tick, so a long chapter
   * degrades scrolling in proportion to the number of panels translated.
   */
  private overlayCleanups: Map<HTMLImageElement, () => void> = new Map();

  constructor() {
    this.fontMatcher = new FontMatcher();
    this.bubbleDetector = new BubbleDetector();
  }

  async renderOverlay(
    image: HTMLImageElement,
    translations: Translation[],
    regions: TextRegion[],
    options: RenderOptions = this.defaultOptions
  ): Promise<void> {
    const mergedOptions = { ...this.defaultOptions, ...options };

    // Clear any existing overlay
    this.clearOverlay(image);

    switch (mergedOptions.mode) {
      case 'overlay':
        await this.renderCanvasOverlay(image, translations, regions, mergedOptions);
        break;
      case 'side-by-side':
        await this.renderSideBySide(image, translations, regions, mergedOptions);
        break;
      case 'replace':
        await this.renderReplace(image, translations, regions, mergedOptions);
        break;
    }
  }

  setOverlayVisible(image: HTMLImageElement, visible: boolean): void {
    const overlay = this.overlayElements.get(image);
    if (overlay) {
      overlay.style.display = visible ? '' : 'none';
    }
  }

  setAllOverlaysVisible(visible: boolean): void {
    this.overlayElements.forEach((overlay) => {
      overlay.style.display = visible ? '' : 'none';
    });
  }

  hasOverlay(image: HTMLImageElement): boolean {
    return this.overlayElements.has(image);
  }

  clearOverlay(image: HTMLImageElement): void {
    // Detach the position listeners before dropping the canvas, or they stay
    // bound to a detached element for the life of the page.
    this.overlayCleanups.get(image)?.();
    this.overlayCleanups.delete(image);

    const existingOverlay = this.overlayElements.get(image);
    if (existingOverlay) {
      // 'replace' and 'side-by-side' swap the original <img> out of the DOM, so
      // removing the overlay alone would leave the page with neither the
      // translation nor the original image. Swap the image back in first.
      if (
        existingOverlay.classList.contains('paneltranslate-replaced') ||
        existingOverlay.classList.contains('paneltranslate-sidebyside')
      ) {
        existingOverlay.parentNode?.replaceChild(image, existingOverlay);
      } else {
        existingOverlay.remove();
      }
      this.overlayElements.delete(image);
    }

    // Also clear any canvas overlays
    const canvas = image.nextElementSibling;
    if (canvas && canvas.classList.contains('paneltranslate-overlay')) {
      canvas.remove();
    }
  }

  setRenderMode(mode: RenderOptions['mode']): void {
    this.renderMode = mode;
    this.defaultOptions.mode = mode;
  }

  async exportTranslatedImage(image: HTMLImageElement): Promise<Blob> {
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d')!;

    canvas.width = image.naturalWidth;
    canvas.height = image.naturalHeight;

    // Draw the original image
    ctx.drawImage(image, 0, 0);

    // Find the overlay canvas
    const overlayCanvas = image.nextElementSibling as HTMLCanvasElement;
    if (overlayCanvas && overlayCanvas.classList.contains('paneltranslate-overlay')) {
      ctx.drawImage(overlayCanvas, 0, 0);
    }

    return new Promise((resolve) => {
      canvas.toBlob((blob) => {
        resolve(blob!);
      }, 'image/png');
    });
  }

  updateAppearance(options: Partial<RenderOptions>): void {
    this.defaultOptions = { ...this.defaultOptions, ...options };
  }

  private async renderCanvasOverlay(
    image: HTMLImageElement,
    translations: Translation[],
    regions: TextRegion[],
    options: RenderOptions
  ): Promise<void> {
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d')!;

    // Position canvas over the image
    this.setupOverlayCanvas(canvas, image);

    // Set canvas size to match image display size
    const rect = image.getBoundingClientRect();
    canvas.width = rect.width;
    canvas.height = rect.height;

    // Calculate scale factors
    const scaleX = rect.width / image.naturalWidth;
    const scaleY = rect.height / image.naturalHeight;

    // Render each translation
    for (let i = 0; i < Math.min(translations.length, regions.length); i++) {
      const translation = translations[i];
      const region = regions[i];

      await this.renderTextRegion(ctx, translation, region, options, scaleX, scaleY);
    }

    // Store reference for cleanup
    this.overlayElements.set(image, canvas);
  }

  private setupOverlayCanvas(canvas: HTMLCanvasElement, image: HTMLImageElement): void {
    canvas.classList.add('paneltranslate-overlay');
    canvas.style.position = 'absolute';
    canvas.style.top = '0';
    canvas.style.left = '0';
    canvas.style.pointerEvents = 'none';
    canvas.style.zIndex = '10';

    // Insert canvas after the image
    image.parentNode!.insertBefore(canvas, image.nextSibling);

    // Reposition only. Reassigning canvas.width/height clears the bitmap, so
    // scrolling must never touch the buffer; CSS size tracks the image instead.
    // Positioning is self-correcting: after placing the canvas, measure how far
    // it actually landed from the image and shift by the difference. This works
    // whatever containing block the host page gives absolutely positioned
    // elements (positioned ancestors, transforms, margins, all of it).
    const updatePosition = () => {
      const imgRect = image.getBoundingClientRect();
      canvas.style.width = `${imgRect.width}px`;
      canvas.style.height = `${imgRect.height}px`;

      const canvasRect = canvas.getBoundingClientRect();
      const currentTop = parseFloat(canvas.style.top || '0') || 0;
      const currentLeft = parseFloat(canvas.style.left || '0') || 0;
      canvas.style.top = `${currentTop + (imgRect.top - canvasRect.top)}px`;
      canvas.style.left = `${currentLeft + (imgRect.left - canvasRect.left)}px`;
    };

    // Initial position
    updatePosition();

    // Update on scroll and resize, and keep a way to detach them again.
    window.addEventListener('scroll', updatePosition, { passive: true });
    window.addEventListener('resize', updatePosition);

    this.overlayCleanups.get(image)?.();
    this.overlayCleanups.set(image, () => {
      window.removeEventListener('scroll', updatePosition);
      window.removeEventListener('resize', updatePosition);
    });
  }

  private async renderTextRegion(
    ctx: CanvasRenderingContext2D,
    translation: Translation,
    region: TextRegion,
    options: RenderOptions,
    scaleX: number,
    scaleY: number
  ): Promise<void> {
    const scaledBox = {
      x: region.boundingBox.x * scaleX,
      y: region.boundingBox.y * scaleY,
      width: region.boundingBox.width * scaleX,
      height: region.boundingBox.height * scaleY,
    };

    // Clear the original text area if bubble detection is enabled
    if (options.bubbleDetection) {
      await this.clearTextArea(ctx, scaledBox, region);
    }

    // Determine font properties
    const fontInfo = options.fontMatching
      ? await this.fontMatcher.matchFont(region, scaledBox)
      : this.getDefaultFont(scaledBox);

    // Fit text to region
    const fittedText = this.fitTextToRegion(
      ctx,
      translation.translatedText,
      scaledBox,
      fontInfo,
      region.orientation
    );

    // Render background if needed
    if (options.backgroundColor && options.backgroundColor !== 'transparent') {
      this.renderBackground(ctx, scaledBox, options.backgroundColor, options.opacity || 1);
    }

    // Render the translated text
    this.renderText(ctx, fittedText, scaledBox, fontInfo, options, region.orientation);
  }

  private async clearTextArea(
    ctx: CanvasRenderingContext2D,
    box: { x: number; y: number; width: number; height: number },
    region: TextRegion
  ): Promise<void> {
    // Detect if text is in a speech bubble or panel
    const bubbleInfo = await this.bubbleDetector.detectBubble(region);

    if (bubbleInfo.hasBubble) {
      // Clear with bubble-aware algorithm
      this.clearBubbleArea(ctx, box, bubbleInfo);
    } else {
      // Simple rectangular clear
      ctx.clearRect(box.x, box.y, box.width, box.height);
    }
  }

  private clearBubbleArea(
    ctx: CanvasRenderingContext2D,
    box: { x: number; y: number; width: number; height: number },
    _bubbleInfo: { hasBubble: boolean; bubbleType?: string }
  ): void {
    // For now, use simple clear - can be enhanced with actual bubble detection
    const padding = 2;
    ctx.clearRect(
      box.x - padding,
      box.y - padding,
      box.width + padding * 2,
      box.height + padding * 2
    );
  }

  private getDefaultFont(box: { width: number; height: number }): FontInfo {
    const fontSize = Math.min(box.height * 0.7, 16);
    return {
      family: 'Arial, sans-serif',
      size: fontSize,
      weight: 'normal',
      style: 'normal',
    };
  }

  private fitTextToRegion(
    ctx: CanvasRenderingContext2D,
    text: string,
    box: { x: number; y: number; width: number; height: number },
    fontInfo: FontInfo,
    orientation: 'horizontal' | 'vertical' | 'curved'
  ): FittedText {
    // Set initial font
    ctx.font = `${fontInfo.weight} ${fontInfo.style} ${fontInfo.size}px ${fontInfo.family}`;

    let fontSize = fontInfo.size;
    let lines: string[] = [];

    // Text wrapping algorithm
    if (orientation === 'vertical') {
      lines = this.wrapTextVertical(ctx, text, box.height, fontSize);
    } else {
      lines = this.wrapTextHorizontal(ctx, text, box.width, fontSize);
    }

    // Adjust font size if text doesn't fit
    while (lines.length * fontSize * 1.2 > box.height && fontSize > 8) {
      fontSize -= 1;
      ctx.font = `${fontInfo.weight} ${fontInfo.style} ${fontSize}px ${fontInfo.family}`;

      if (orientation === 'vertical') {
        lines = this.wrapTextVertical(ctx, text, box.height, fontSize);
      } else {
        lines = this.wrapTextHorizontal(ctx, text, box.width, fontSize);
      }
    }

    return {
      lines,
      fontSize,
      fontInfo: { ...fontInfo, size: fontSize },
    };
  }

  private wrapTextHorizontal(
    ctx: CanvasRenderingContext2D,
    text: string,
    maxWidth: number,
    _fontSize: number
  ): string[] {
    return wrapHorizontalText(text, maxWidth, (candidate) => ctx.measureText(candidate).width);
  }

  private wrapTextVertical(
    _ctx: CanvasRenderingContext2D,
    text: string,
    maxHeight: number,
    fontSize: number
  ): string[] {
    return wrapVerticalText(text, maxHeight, fontSize);
  }

  private renderBackground(
    ctx: CanvasRenderingContext2D,
    box: { x: number; y: number; width: number; height: number },
    backgroundColor: string,
    opacity: number
  ): void {
    ctx.save();
    ctx.globalAlpha = opacity;
    ctx.fillStyle = backgroundColor;
    ctx.fillRect(box.x, box.y, box.width, box.height);
    ctx.restore();
  }

  private renderText(
    ctx: CanvasRenderingContext2D,
    fittedText: FittedText,
    box: { x: number; y: number; width: number; height: number },
    fontInfo: FontInfo,
    options: RenderOptions,
    orientation: 'horizontal' | 'vertical' | 'curved'
  ): void {
    ctx.save();

    // Set font and color, honoring the user's overlay text size preference
    const scaledSize = Math.round(fittedText.fontSize * clampFontScale(options.fontScale));
    ctx.font = `${fontInfo.weight} ${fontInfo.style} ${scaledSize}px ${fontInfo.family}`;
    ctx.fillStyle = options.textColor || '#000000';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    const lineHeight = scaledSize * 1.2;

    if (orientation === 'vertical') {
      this.renderVerticalText(ctx, fittedText.lines, box, lineHeight);
    } else {
      this.renderHorizontalText(ctx, fittedText.lines, box, lineHeight);
    }

    ctx.restore();
  }

  private renderHorizontalText(
    ctx: CanvasRenderingContext2D,
    lines: string[],
    box: { x: number; y: number; width: number; height: number },
    lineHeight: number
  ): void {
    const totalHeight = lines.length * lineHeight;
    const startY = box.y + (box.height - totalHeight) / 2 + lineHeight / 2;

    lines.forEach((line, index) => {
      const x = box.x + box.width / 2;
      const y = startY + index * lineHeight;
      ctx.fillText(line, x, y);
    });
  }

  private renderVerticalText(
    ctx: CanvasRenderingContext2D,
    lines: string[],
    box: { x: number; y: number; width: number; height: number },
    lineHeight: number
  ): void {
    // For vertical text, render from right to left
    const startX = box.x + box.width - lineHeight / 2;

    lines.forEach((line, index) => {
      const x = startX - index * lineHeight;
      const y = box.y + box.height / 2;

      // Rotate context for vertical text
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(-Math.PI / 2);
      ctx.fillText(line, 0, 0);
      ctx.restore();
    });
  }

  private async renderSideBySide(
    image: HTMLImageElement,
    translations: Translation[],
    regions: TextRegion[],
    options: RenderOptions
  ): Promise<void> {
    // Create side-by-side container
    const container = document.createElement('div');
    container.classList.add('paneltranslate-sidebyside');
    container.style.display = 'flex';
    container.style.gap = '10px';

    // Clone original image
    const originalImage = image.cloneNode() as HTMLImageElement;
    originalImage.style.width = '50%';

    // Create translated image
    const translatedImage = image.cloneNode() as HTMLImageElement;
    translatedImage.style.width = '50%';

    container.appendChild(originalImage);
    container.appendChild(translatedImage);

    // Replace original image with container
    image.parentNode!.replaceChild(container, image);

    // Render overlay on translated image
    await this.renderCanvasOverlay(translatedImage, translations, regions, options);

    this.overlayElements.set(image, container);
  }

  private async renderReplace(
    image: HTMLImageElement,
    translations: Translation[],
    regions: TextRegion[],
    options: RenderOptions
  ): Promise<void> {
    // For replace mode, render directly onto a canvas that replaces the image
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d')!;

    canvas.width = image.naturalWidth;
    canvas.height = image.naturalHeight;

    // Draw original image
    ctx.drawImage(image, 0, 0);

    // Render translations with scale factor 1 (natural size)
    for (let i = 0; i < Math.min(translations.length, regions.length); i++) {
      await this.renderTextRegion(ctx, translations[i], regions[i], options, 1, 1);
    }

    // Replace image with canvas
    canvas.style.width = image.style.width || '100%';
    canvas.style.height = image.style.height || 'auto';
    canvas.classList.add('paneltranslate-replaced');

    image.parentNode!.replaceChild(canvas, image);
    this.overlayElements.set(image, canvas);
  }
}

interface FontInfo {
  family: string;
  size: number;
  weight: string;
  style: string;
}

interface FittedText {
  lines: string[];
  fontSize: number;
  fontInfo: FontInfo;
}

class FontMatcher {
  async matchFont(region: TextRegion, box: { width: number; height: number }): Promise<FontInfo> {
    // Basic font matching - can be enhanced with ML models
    const estimatedSize = Math.min(box.height * 0.7, region.fontSize || 16);

    // Choose font based on detected language
    let fontFamily = 'Arial, sans-serif';

    if (region.language === 'ja') {
      fontFamily = '"Noto Sans JP", "Yu Gothic", "Meiryo", sans-serif';
    } else if (region.language === 'ko') {
      fontFamily = '"Noto Sans KR", "Malgun Gothic", sans-serif';
    } else if (region.language === 'zh') {
      fontFamily = '"Noto Sans SC", "Microsoft YaHei", sans-serif';
    }

    return {
      family: fontFamily,
      size: estimatedSize,
      weight: 'normal',
      style: 'normal',
    };
  }
}

class BubbleDetector {
  async detectBubble(region: TextRegion): Promise<{ hasBubble: boolean; bubbleType?: string }> {
    // Simple bubble detection - can be enhanced with computer vision
    const area = region.boundingBox.width * region.boundingBox.height;

    // Heuristic: larger regions might be in bubbles
    const hasBubble = area > 1000;

    return {
      hasBubble,
      bubbleType: hasBubble ? 'speech' : undefined,
    };
  }
}

// Factory function
export function createOverlayRenderer(): OverlayRenderer {
  return new CanvasOverlayRenderer();
}
