import { Translation, TextRegion, RenderOptions } from '../types';
import { clampFontScale, fitHorizontalText } from '../render-utils';

/** Two pictures next to each other with a little space between, in widths of one. */
const PAIR_WIDTH = 2.02;

/**
 * How many pixels a translated picture may have, unless it is shown larger than
 * that. Enough to stay sharp on a dense screen; keeping every page of a chapter
 * at the size of a large scan would take gigabytes.
 */
const SHARP_PIXELS = 8_000_000;

export interface OverlayRenderer {
  renderOverlay(
    image: HTMLImageElement,
    translations: Translation[],
    regions: TextRegion[],
    options?: RenderOptions
  ): Promise<void>;

  clearOverlay(image: HTMLImageElement): void;
  setRenderMode(mode: RenderOptions['mode']): void;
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

const COLUMN_SCRIPT = /[\u3040-\u30ff\u3400-\u9fff\uf900-\ufaff]/g;

/**
 * Whether a translation can be set in vertical columns: only if it is written in
 * a script that is. The original's direction says nothing about the
 * translation's. English set in the columns of a Japanese bubble came out on its
 * side, cut mid-word, and wider than the bubble.
 */
export function readsInColumns(text: string): boolean {
  const letters = text.match(/\p{L}/gu)?.length ?? 0;
  const columnLetters = text.match(COLUMN_SCRIPT)?.length ?? 0;
  return columnLetters > letters / 2;
}

/** Marks that turn a quarter to the right when text runs down the page. */
const TURNED_IN_COLUMNS = /[ー―—–\-〜～…‥「」『』（）()【】〈〉《》〔〕[\]{}:：;；=＝|｜]/;
/** Marks that sit in the top right of their cell in a column, not the bottom left. */
const RAISED_IN_COLUMNS = /[、。，．]/;

/**
 * One image's translation on the page: a canvas that stays exactly over it.
 *
 * Whatever the display mode, the page keeps its own <img>, in its own place, and
 * the canvas lets clicks through to it. Side by Side and Replace used to take the
 * image out of the page. That broke layouts and click-to-turn, left nothing to
 * show for "show original", and made auto-translate pay again for the copies.
 */
class PlacedOverlay {
  private readonly canvas = document.createElement('canvas');
  private readonly layout = new ResizeObserver(() => this.follow());
  private visible = false;
  private drawnWidth = 0;
  private giveRoomBack: (() => void) | undefined;
  /** What cuts off the image, but not a canvas positioned against something outside it. */
  private panels: Element[] = [];

  constructor(
    private readonly image: HTMLImageElement,
    private readonly beside: boolean,
    private readonly draw: (canvas: HTMLCanvasElement) => void
  ) {
    const { style, classList } = this.canvas;
    classList.add('paneltranslate-overlay');
    style.position = 'absolute';
    style.top = '0px';
    style.left = '0px';
    style.display = 'none';
    style.pointerEvents = 'none';
    // Directly above the image, and below whatever the page keeps above it, such
    // as a menu bar that stays in place while the pictures scroll under it.
    style.zIndex = getComputedStyle(image).zIndex;

    // A panel that scrolls by itself does not tell the window, except on the way
    // down to it, hence `capture`. The observer covers what moves without any
    // scrolling: a picture further up that loads late, or a page being turned.
    window.addEventListener('scroll', this.follow, { passive: true, capture: true });
    window.addEventListener('resize', this.follow);
    this.layout.observe(image);
  }

  /** Show the translation, or the page as it was without it. */
  setVisible(visible: boolean): void {
    this.visible = visible;
    this.canvas.style.display = 'none';
    this.giveRoomBack?.();
    this.giveRoomBack = undefined;
    this.follow();
  }

  /**
   * Take everything out of the page again. Without this the listeners would
   * outlive the canvas, keep it and the image alive, and measure the layout on
   * every scroll for the rest of the visit.
   */
  remove(): void {
    window.removeEventListener('scroll', this.follow, { capture: true });
    window.removeEventListener('resize', this.follow);
    this.layout.disconnect();
    this.giveRoomBack?.();
    this.canvas.remove();
  }

  /**
   * Move the canvas to where the image is now.
   *
   * Which ancestor an absolutely positioned canvas is placed against is up to the
   * page. So it is measured: see how far the canvas is from the image, and shift
   * it by the difference.
   */
  private readonly follow = (): void => {
    const { image, canvas } = this;
    if (!this.visible) return;
    if (!image.isConnected) {
      // The page took the image away, as readers do when they turn the page.
      canvas.remove();
      return;
    }
    if (!canvas.isConnected) {
      image.after(canvas);
      for (let parent = image.parentElement; parent; parent = parent.parentElement) {
        this.layout.observe(parent);
      }
    }

    // Other readers keep every page of a chapter and hide all but one. Those
    // have no size to go by until it is their turn.
    if (!hasSize(image)) {
      canvas.style.display = 'none';
      return;
    }
    if (canvas.style.display === 'none') {
      canvas.style.display = '';
      this.appear();
    }

    const box = image.getBoundingClientRect();
    const width = this.beside ? box.width / PAIR_WIDTH : box.width;
    const left = box.right - width;

    const scale = pageScale(image);
    canvas.style.width = `${width / scale}px`;
    canvas.style.height = `${box.height / scale}px`;

    const landed = canvas.getBoundingClientRect();
    canvas.style.top = `${parseFloat(canvas.style.top) + (box.top - landed.top) / scale}px`;
    canvas.style.left = `${parseFloat(canvas.style.left) + (left - landed.left) / scale}px`;

    if (this.panels.length > 0) {
      const cut = { top: 0, right: 0, bottom: 0, left: 0 };
      for (const panel of this.panels) {
        const edge = panel.getBoundingClientRect();
        cut.top = Math.max(cut.top, edge.top - box.top);
        cut.right = Math.max(cut.right, box.right - edge.right);
        cut.bottom = Math.max(cut.bottom, box.bottom - edge.bottom);
        cut.left = Math.max(cut.left, edge.left - left);
      }
      const sides = [cut.top, cut.right, cut.bottom, cut.left];
      canvas.style.clipPath = `inset(${sides.map((side) => `${side / scale}px`).join(' ')})`;
    }

    // Drawn for the size it is shown at, and again for a much larger one, such as
    // the reader's "original size". Stretching the drawing would blur the text.
    if (width > this.drawnWidth * 1.5) {
      this.drawnWidth = width;
      this.draw(canvas);
    }
  };

  /** What depends on how the page shows the image, now that it does. */
  private appear(): void {
    const { image, canvas } = this;
    if (this.beside) this.giveRoomBack ??= makeRoomForTwo(image);

    const { objectFit, objectPosition } = getComputedStyle(image);
    canvas.style.objectFit = objectFit;
    canvas.style.objectPosition = objectPosition;
    this.panels = panelsBetween(image, canvas.offsetParent);
  }
}

/** Draws translations over the page's images. */
export class CanvasOverlayRenderer implements OverlayRenderer {
  private renderMode: RenderOptions['mode'] = 'overlay';
  private defaultOptions: RenderOptions = {
    mode: 'overlay',
    fontMatching: true,
    opacity: 0.9,
    backgroundColor: '#ffffff',
    textColor: '#000000',
  };
  private fontMatcher = new FontMatcher();
  private overlays: Map<HTMLImageElement, PlacedOverlay> = new Map();

  async renderOverlay(
    image: HTMLImageElement,
    translations: Translation[],
    regions: TextRegion[],
    options: RenderOptions = this.defaultOptions
  ): Promise<void> {
    const mergedOptions = { ...this.defaultOptions, ...options };

    // Clear any existing overlay
    this.clearOverlay(image);

    const overlay = new PlacedOverlay(image, mergedOptions.mode === 'side-by-side', (canvas) =>
      this.draw(canvas, image, translations, regions, mergedOptions)
    );
    this.overlays.set(image, overlay);
    try {
      overlay.setVisible(true);
    } catch (error) {
      this.clearOverlay(image);
      throw error;
    }
  }

  setOverlayVisible(image: HTMLImageElement, visible: boolean): void {
    this.overlays.get(image)?.setVisible(visible);
  }

  setAllOverlaysVisible(visible: boolean): void {
    this.overlays.forEach((overlay) => overlay.setVisible(visible));
  }

  hasOverlay(image: HTMLImageElement): boolean {
    return this.overlays.has(image);
  }

  clearOverlay(image: HTMLImageElement): void {
    this.overlays.get(image)?.remove();
    this.overlays.delete(image);

    // One that is not ours to know: the page can copy an image with its overlay.
    const stray = image.nextElementSibling;
    if (stray?.classList.contains('paneltranslate-overlay')) {
      stray.remove();
    }
  }

  setRenderMode(mode: RenderOptions['mode']): void {
    this.renderMode = mode;
    this.defaultOptions.mode = mode;
  }

  updateAppearance(options: Partial<RenderOptions>): void {
    this.defaultOptions = { ...this.defaultOptions, ...options };
  }

  /**
   * Overlay draws only the translated text. The other two modes draw the whole
   * picture with the translation in it, so that nothing of the original text is
   * left to show through.
   */
  private draw(
    canvas: HTMLCanvasElement,
    image: HTMLImageElement,
    translations: Translation[],
    regions: TextRegion[],
    options: RenderOptions
  ): void {
    const { width, height } = shownSize(image);
    const wholePicture = options.mode !== 'overlay';
    const enough = Math.sqrt(SHARP_PIXELS / (width * height));
    const density = wholePicture ? Math.max(1, Math.min(image.naturalWidth / width, enough)) : 1;
    canvas.width = Math.round(width * density);
    canvas.height = Math.round(height * density);

    const ctx = canvas.getContext('2d')!;
    ctx.scale(density, density);
    if (wholePicture) {
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(image, 0, 0, width, height);
    }

    const labelOptions = wholePicture ? { ...options, opacity: 1 } : options;
    for (let i = 0; i < Math.min(translations.length, regions.length); i++) {
      this.renderTextRegion(
        ctx,
        translations[i],
        regions[i],
        labelOptions,
        width / image.naturalWidth,
        height / image.naturalHeight
      );
    }
  }

  private renderTextRegion(
    ctx: CanvasRenderingContext2D,
    translation: Translation,
    region: TextRegion,
    options: RenderOptions,
    scaleX: number,
    scaleY: number
  ): void {
    const scaledBox = {
      x: region.boundingBox.x * scaleX,
      y: region.boundingBox.y * scaleY,
      width: region.boundingBox.width * scaleX,
      height: region.boundingBox.height * scaleY,
    };

    // A see-through plate must not show an earlier label that it overlaps.
    if ((options.opacity ?? 1) < 1) {
      ctx.clearRect(scaledBox.x, scaledBox.y, scaledBox.width, scaledBox.height);
    }

    // Determine font properties
    const fontInfo = options.fontMatching
      ? this.fontMatcher.matchFont(region, scaledBox, Math.max(1, scaleY))
      : this.getDefaultFont(scaledBox);

    const inColumns =
      region.orientation === 'vertical' && readsInColumns(translation.translatedText);

    // Fit text to region
    const fittedText = this.fitTextToRegion(
      ctx,
      translation.translatedText,
      scaledBox,
      fontInfo,
      inColumns
    );

    // Render background if needed
    if (options.backgroundColor && options.backgroundColor !== 'transparent') {
      this.renderBackground(ctx, scaledBox, options.backgroundColor, options.opacity || 1);
    }

    // Render the translated text
    this.renderText(ctx, fittedText, scaledBox, fontInfo, options, inColumns);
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
    inColumns: boolean
  ): FittedText {
    const setFont = (size: number): void => {
      ctx.font = `${fontInfo.weight} ${fontInfo.style} ${size}px ${fontInfo.family}`;
    };

    if (inColumns) {
      let fontSize = fontInfo.size;
      let lines = wrapVerticalText(text, box.height, fontSize);
      while (lines.length * fontSize * 1.2 > box.width && fontSize > 8) {
        fontSize -= 1;
        lines = wrapVerticalText(text, box.height, fontSize);
      }
      return { lines, fontSize };
    }

    return fitHorizontalText(
      (candidate, size) => {
        setFont(size);
        return ctx.measureText(candidate).width;
      },
      text,
      box.width,
      box.height,
      { startSize: fontInfo.size, minSize: 8, lineHeight: 1.2 }
    );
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
    inColumns: boolean
  ): void {
    ctx.save();

    // Set font and color, honoring the user's overlay text size preference
    const scaledSize = Math.round(fittedText.fontSize * clampFontScale(options.fontScale));
    ctx.font = `${fontInfo.weight} ${fontInfo.style} ${scaledSize}px ${fontInfo.family}`;
    ctx.fillStyle = options.textColor || '#000000';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    const lineHeight = scaledSize * 1.2;

    if (inColumns) {
      this.renderVerticalText(ctx, fittedText.lines, box, scaledSize);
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

  /** Letters upright and top to bottom, columns right to left, the block centred in the box. */
  private renderVerticalText(
    ctx: CanvasRenderingContext2D,
    columns: string[],
    box: { x: number; y: number; width: number; height: number },
    fontSize: number
  ): void {
    const cell = fontSize * 1.2;
    const longest = Math.max(...columns.map((column) => [...column].length));
    const firstX = box.x + (box.width + columns.length * cell) / 2 - cell / 2;
    const firstY = box.y + (box.height - longest * cell) / 2 + cell / 2;

    columns.forEach((column, columnIndex) => {
      const x = firstX - columnIndex * cell;
      [...column].forEach((letter, row) => {
        const y = firstY + row * cell;
        if (TURNED_IN_COLUMNS.test(letter)) {
          ctx.save();
          ctx.translate(x, y);
          ctx.rotate(Math.PI / 2);
          ctx.fillText(letter, 0, 0);
          ctx.restore();
        } else if (RAISED_IN_COLUMNS.test(letter)) {
          ctx.fillText(letter, x + fontSize * 0.6, y - fontSize * 0.6);
        } else {
          ctx.fillText(letter, x, y);
        }
      });
    });
  }
}

/** Whether the page shows the image at all, rather than keeping it hidden. */
function hasSize(image: HTMLImageElement): boolean {
  const { width, height } = image.getBoundingClientRect();
  return width > 0 && height > 0;
}

/** How many pixels on screen one of the image's CSS pixels takes, when the page scales it. */
function pageScale(image: HTMLImageElement): number {
  const { width } = image.getBoundingClientRect();
  // offsetWidth is rounded, so a difference below 1 says nothing.
  return image.offsetWidth && Math.abs(width - image.offsetWidth) >= 1
    ? width / image.offsetWidth
    : 1;
}

/** How large the page shows the picture, which can be smaller than the <img> around it. */
function shownSize(image: HTMLImageElement): { width: number; height: number } {
  const box = image.getBoundingClientRect();
  const byWidth = box.width / image.naturalWidth;
  const byHeight = box.height / image.naturalHeight;
  const scaleFor: Record<string, number> = {
    contain: Math.min(byWidth, byHeight),
    'scale-down': Math.min(byWidth, byHeight, 1),
    cover: Math.max(byWidth, byHeight),
    none: 1,
  };
  const scale = scaleFor[getComputedStyle(image).objectFit];

  return scale
    ? { width: image.naturalWidth * scale, height: image.naturalHeight * scale }
    : { width: box.width, height: box.height };
}

/**
 * Give the page's image the shape of two pictures side by side, itself in the
 * left half. Neither is shown larger than the image was, and both shrink when the
 * page has no room for that. Returns how to undo it.
 */
function makeRoomForTwo(image: HTMLImageElement): () => void {
  const box = image.getBoundingClientRect();
  const shown = shownSize(image);
  return overrideStyles(image, {
    width: `${(shown.width / pageScale(image)) * PAIR_WIDTH}px`,
    'min-width': '0',
    'max-width': '100%',
    height: 'auto',
    'min-height': '0',
    'aspect-ratio': `${image.naturalWidth * PAIR_WIDTH} / ${image.naturalHeight}`,
    // Or a row of pages would stretch it to the height of the row.
    'align-self': 'center',
    'object-fit': 'contain',
    'object-position': 'left top',
    // An image that is wider than the picture in it shows that in the middle.
    ...(box.width - shown.width > 1 && { 'margin-left': 'auto', 'margin-right': 'auto' }),
  });
}

/** Set styles that win over the page's own. Returns how to put back what was there. */
function overrideStyles({ style }: HTMLElement, changes: Record<string, string>): () => void {
  const undo = Object.entries(changes).map(([name, value]) => {
    const before = style.getPropertyValue(name);
    const priority = style.getPropertyPriority(name);
    style.setProperty(name, value, 'important');
    const ours = style.getPropertyValue(name);
    return () => {
      // The page may have changed it since, for a zoom button for example.
      if (style.getPropertyValue(name) === ours) style.setProperty(name, before, priority);
    };
  });
  return () => undo.forEach((restore) => restore());
}

/** The panels that cut off what is inside them, from an element up to `outer`. */
function panelsBetween(element: Element, outer: Element | null): Element[] {
  const panels: Element[] = [];
  let parent = element.parentElement;
  // The overflow of <body> is the window's, which cuts off everything anyway.
  while (parent && parent !== outer && parent !== document.body) {
    if (/auto|scroll|hidden|clip/.test(getComputedStyle(parent).overflow)) panels.push(parent);
    parent = parent.parentElement;
  }
  return panels;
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
}

class FontMatcher {
  /** `zoom`: how much larger than its natural size the image is shown. */
  matchFont(region: TextRegion, box: { width: number; height: number }, zoom: number): FontInfo {
    const estimatedSize = Math.min(box.height * 0.7, (region.fontSize || 16) * zoom);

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

// Factory function
export function createOverlayRenderer(): OverlayRenderer {
  return new CanvasOverlayRenderer();
}
