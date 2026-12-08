import { createWorker, Worker as TesseractWorker, PSM } from 'tesseract.js';
import { TextRegion, BoundingBox, LayoutInfo, OCROptions, Language } from '../types';

interface OcrWord {
  bbox: { x0: number; y0: number; x1: number; y1: number };
}

export interface OCREngineConfig {
  /** chrome-extension:// URL of the bundled tesseract worker script */
  workerPath?: string;
  /** chrome-extension:// URL of the bundled tesseract core directory file */
  corePath?: string;
  /** Where traineddata files are fetched from (remote by default, cached in IndexedDB) */
  langPath?: string;
  /** Whether the langPath serves gzipped traineddata (default true) */
  gzip?: boolean;
  /** Tesseract language string, e.g. 'jpn+eng' */
  languages?: string;
}

export interface OCREngine {
  initialize(config?: OCREngineConfig): Promise<void>;
  detectText(imageData: ImageData, options?: OCROptions): Promise<TextRegion[]>;
  detectLanguage(text: string): Promise<Language>;
  analyzeLayout(regions: TextRegion[]): LayoutInfo;
  preprocessImage(imageData: ImageData): ImageData;
  cleanup(): Promise<void>;
}

export {
  DEFAULT_TESSDATA_URL,
  DEFAULT_OCR_LANGUAGES,
  AUTO_OCR_LANGUAGES,
  BUNDLED_TESSDATA_LANGS,
  isoToTesseractLanguages,
  isBundledLanguageSet,
  languagesCoveredBy,
} from './languages';
import { DEFAULT_TESSDATA_URL, DEFAULT_OCR_LANGUAGES } from './languages';

/**
 * Remote traineddata hosts, tried in order when the configured location
 * fails. The projectnaptha CDN is a community host with real outages (a dead
 * host used to kill classic mode outright with "Failed to fetch"); the
 * fallbacks mirror the official tessdata_fast models, served raw (no .gz).
 */
export const TESSDATA_FALLBACK_SOURCES: ReadonlyArray<{ langPath: string; gzip: boolean }> = [
  { langPath: DEFAULT_TESSDATA_URL, gzip: true },
  { langPath: 'https://cdn.jsdelivr.net/gh/tesseract-ocr/tessdata_fast@4.1.0', gzip: false },
  { langPath: 'https://raw.githubusercontent.com/tesseract-ocr/tessdata_fast/4.1.0', gzip: false },
];

export class TesseractOCREngine implements OCREngine {
  private worker: TesseractWorker | null = null;
  private initialized = false;
  private preprocessor: ImagePreprocessor;
  private config: OCREngineConfig = {};
  private activeLanguages = '';

  constructor(config: OCREngineConfig = {}) {
    this.preprocessor = new ImagePreprocessor();
    this.config = config;
  }

  async initialize(config?: OCREngineConfig): Promise<void> {
    if (config) {
      // A language change forces re-initialization with the new traineddata.
      const languagesChanged =
        config.languages && this.activeLanguages && config.languages !== this.activeLanguages;
      this.config = { ...this.config, ...config };
      if (languagesChanged) {
        await this.cleanup();
      }
    }

    if (this.initialized) return;

    const languages = this.config.languages ?? DEFAULT_OCR_LANGUAGES;

    // The configured source first (a chrome-extension:// bundle in personal
    // builds, the default CDN otherwise), then the remote fallback chain.
    const primary = {
      langPath: this.config.langPath ?? DEFAULT_TESSDATA_URL,
      gzip: this.config.gzip ?? true,
    };
    const sources = [
      primary,
      ...TESSDATA_FALLBACK_SOURCES.filter((s) => s.langPath !== primary.langPath),
    ];

    let lastError: unknown = null;

    for (const source of sources) {
      try {
        this.worker = await createWorker({
          workerPath: this.config.workerPath,
          corePath: this.config.corePath,
          langPath: source.langPath,
          gzip: source.gzip,
          // Blob-wrapped workers violate the extension CSP (script-src 'self');
          // load the bundled worker script by its chrome-extension:// URL instead.
          workerBlobURL: false,
          logger: (m) => {
            if (process.env.NODE_ENV === 'development') {
              console.log(`OCR: ${m.status} - ${m.progress * 100}%`);
            }
          },
        });

        await this.worker.loadLanguage(languages);
        await this.worker.initialize(languages);
        this.activeLanguages = languages;

        // Layout-aware segmentation reads manga bubbles far better than sparse
        // mode (measured on CJK panels: sparse found noise, AUTO found the text).
        await this.worker.setParameters({
          tessedit_pageseg_mode: PSM.AUTO,
          tessedit_char_whitelist: '',
          preserve_interword_spaces: '1',
          tessjs_create_hocr: '1',
          tessjs_create_tsv: '1',
        });

        if (source !== primary) {
          console.warn(`OCR traineddata loaded from fallback host: ${source.langPath}`);
        }
        this.initialized = true;
        return;
      } catch (error) {
        lastError = error;
        console.warn(`OCR init failed via ${source.langPath}:`, error);
        try {
          await this.worker?.terminate();
        } catch {
          // already dead
        }
        this.worker = null;
      }
    }

    console.error('Failed to initialize OCR engine:', lastError);
    const detail = lastError instanceof Error ? lastError.message : String(lastError);
    throw new Error(`OCR engine initialization failed: ${detail}`);
  }

  async detectText(imageData: ImageData, options: OCROptions = {}): Promise<TextRegion[]> {
    if (options.language) {
      await this.initialize({ languages: options.language });
    } else if (!this.initialized) {
      await this.initialize();
    }

    if (!this.worker) {
      throw new Error('OCR worker not initialized');
    }

    try {
      // Preprocess image for better OCR accuracy
      const processedImage = this.preprocessImage(imageData);

      // Set confidence threshold
      const minConfidence = options.minConfidence || 0.6;

      // Tesseract v4's worker cannot decode raw ImageData; hand it a PNG blob.
      const blob = await imageDataToBlob(processedImage);

      // Pass 1: layout-aware AUTO segmentation reads clean bubbles best.
      let regions = await this.recognizeToRegions(blob, minConfidence);

      // Pass 2: bubble rescue. Tesseract's layout analysis discards speech
      // bubbles that sit on artwork or carry thick borders (measured: bordered
      // bubbles read as nothing at page level but 82-96% once cropped to the
      // bubble interior). Find bubble-like white blobs ourselves and OCR the
      // interiors that pass 1 did not already cover. Detection runs on the
      // ORIGINAL frame (preprocessing pushes light backgrounds to white, which
      // would merge bubbles into one page-sized blob); crops still come from
      // the processed frame, which is crisper for the OCR itself.
      // Skip a bubble only when most of it has already been read, not merely
      // because one line was found inside it.
      const readBoxes = regions.map((existing) => existing.boundingBox);
      const candidates = findBubbleCandidates(imageData).filter(
        (box) => coveredFraction(box, readBoxes) < BUBBLE_RESCUE_COVERAGE
      );
      for (const box of candidates.slice(0, 8)) {
        const rescued = await this.ocrCrop(processedImage, box, minConfidence);
        regions = regions.concat(
          rescued.filter(
            (candidate) =>
              !regions.some((existing) => boxesOverlap(candidate.boundingBox, existing.boundingBox))
          )
        );
      }

      // Pass 3: single-panel images that defeat both approaches get one last
      // try as a single text block before giving up.
      if (regions.length === 0) {
        await this.worker.setParameters({ tessedit_pageseg_mode: PSM.SINGLE_BLOCK });
        try {
          regions = await this.recognizeToRegions(blob, minConfidence);
        } finally {
          await this.worker.setParameters({ tessedit_pageseg_mode: PSM.AUTO });
        }
      }

      // Group nearby lines into bubble-level regions
      return this.groupTextRegions(dropSparseOversizedRegions(regions, imageData));
    } catch (error) {
      console.error('OCR detection failed:', error);
      const detail = error instanceof Error ? error.message : String(error);
      throw new Error(`Text detection failed: ${detail}`);
    }
  }

  /**
   * Line-level extraction: for CJK text, tesseract's word boxes fragment into
   * per-character noise while line boxes map cleanly onto bubble text.
   */
  /** Crop a candidate bubble interior, OCR it as one block, map boxes back. */
  private async ocrCrop(
    processed: ImageData,
    box: BoundingBox,
    minConfidence: number
  ): Promise<TextRegion[]> {
    if (!this.worker) {
      throw new Error('OCR worker not initialized');
    }

    // Shrink slightly so anti-aliased border pixels stay out of frame.
    const insetX = Math.round(box.width * 0.05);
    const insetY = Math.round(box.height * 0.05);
    const sx = Math.max(0, Math.round(box.x) + insetX);
    const sy = Math.max(0, Math.round(box.y) + insetY);
    const sw = Math.min(processed.width - sx, Math.round(box.width) - insetX * 2);
    const sh = Math.min(processed.height - sy, Math.round(box.height) - insetY * 2);
    if (sw < 24 || sh < 16) {
      return [];
    }

    const source = new OffscreenCanvas(processed.width, processed.height);
    const sctx = source.getContext('2d');
    if (!sctx) return [];
    sctx.putImageData(processed, 0, 0);

    const crop = new OffscreenCanvas(sw, sh);
    const cctx = crop.getContext('2d');
    if (!cctx) return [];
    cctx.drawImage(source, sx, sy, sw, sh, 0, 0, sw, sh);
    const cropBlob = await crop.convertToBlob({ type: 'image/png' });

    await this.worker.setParameters({ tessedit_pageseg_mode: PSM.SINGLE_BLOCK });
    try {
      return await this.recognizeToRegions(cropBlob, minConfidence, sx, sy);
    } finally {
      await this.worker.setParameters({ tessedit_pageseg_mode: PSM.AUTO });
    }
  }

  private async recognizeToRegions(
    blob: Blob,
    minConfidence: number,
    offsetX = 0,
    offsetY = 0
  ): Promise<TextRegion[]> {
    if (!this.worker) {
      throw new Error('OCR worker not initialized');
    }

    const result = await this.worker.recognize(
      blob as unknown as Parameters<TesseractWorker['recognize']>[0]
    );

    const regions: TextRegion[] = [];
    interface OcrBox {
      x0: number;
      y0: number;
      x1: number;
      y1: number;
    }
    const lines = (result.data.lines ?? []) as Array<{
      text: string;
      confidence: number;
      bbox: OcrBox;
      words?: Array<{ text: string; bbox: OcrBox }>;
    }>;

    lines.forEach((line, i) => {
      const text = line.text
        .replace(/\s+/g, () => (/[\u3000-\u9fff]/.test(line.text) ? '' : ' '))
        .trim();
      if (!text) {
        return;
      }

      const confidence = line.confidence / 100;
      if (confidence < minConfidence) {
        return;
      }

      // Art shapes OCR into stray one/two-character "kana"; real short
      // exclamations on clean text read with high confidence, noise does not.
      const compactLength = text.replace(/\s/g, '').length;
      if (compactLength === 1 && confidence < 0.95) {
        return;
      }
      if (compactLength === 2 && confidence < 0.9) {
        return;
      }

      // Tesseract row boxes pad above the glyphs; the union of word boxes hugs
      // the visible text, which is what the overlay should cover.
      let bbox = line.bbox;
      const wordBoxes = (line.words ?? []).filter((w) => w.text.trim());
      if (wordBoxes.length > 0) {
        bbox = wordBoxes.reduce(
          (acc, w) => ({
            x0: Math.min(acc.x0, w.bbox.x0),
            y0: Math.min(acc.y0, w.bbox.y0),
            x1: Math.max(acc.x1, w.bbox.x1),
            y1: Math.max(acc.y1, w.bbox.y1),
          }),
          { x0: Infinity, y0: Infinity, x1: 0, y1: 0 }
        );
      }

      regions.push({
        id: `region_${Date.now()}_${offsetX}_${offsetY}_${i}`,
        text,
        boundingBox: {
          x: bbox.x0 + offsetX,
          y: bbox.y0 + offsetY,
          width: bbox.x1 - bbox.x0,
          height: bbox.y1 - bbox.y0,
        },
        confidence,
        orientation: this.detectOrientation({ bbox }),
        fontSize: this.estimateFontSize({ bbox }),
        language: this.detectLanguageFromText(text),
      });
    });

    return regions;
  }

  detectLanguage(text: string): Promise<Language> {
    return Promise.resolve(this.detectLanguageFromText(text));
  }

  analyzeLayout(regions: TextRegion[]): LayoutInfo {
    if (regions.length === 0) {
      return {
        regions,
        readingDirection: 'ltr',
        bubbleType: 'speech',
        layoutComplexity: 'simple',
      };
    }

    // Analyze reading direction based on text orientation and position
    const readingDirection = this.determineReadingDirection(regions);

    // Determine bubble type based on text characteristics
    const bubbleType = this.determineBubbleType(regions);

    // Assess layout complexity
    const layoutComplexity = this.assessLayoutComplexity(regions);

    return {
      regions,
      readingDirection,
      bubbleType,
      layoutComplexity,
    };
  }

  preprocessImage(imageData: ImageData): ImageData {
    return this.preprocessor.enhance(imageData);
  }

  async cleanup(): Promise<void> {
    if (this.worker) {
      await this.worker.terminate();
      this.worker = null;
    }
    this.initialized = false;
    this.activeLanguages = '';
  }

  private detectOrientation(word: OcrWord): 'horizontal' | 'vertical' | 'curved' {
    const bbox = word.bbox;
    const width = bbox.x1 - bbox.x0;
    const height = bbox.y1 - bbox.y0;

    // Simple heuristic: if height > width * 1.5, likely vertical
    if (height > width * 1.5) {
      return 'vertical';
    }

    return 'horizontal';
  }

  private estimateFontSize(word: OcrWord): number {
    const bbox = word.bbox;
    const height = bbox.y1 - bbox.y0;

    // Rough estimation of font size based on bounding box height
    return Math.round(height * 0.75);
  }

  private detectLanguageFromText(text: string): Language {
    // Kana and hangul are script-exclusive, so either one identifies its
    // language outright. Han characters are shared between Japanese and
    // Chinese, so they only imply Chinese once kana has been ruled out;
    // testing the Han range as part of the Japanese check (as this did
    // previously) makes 'zh' unreachable for text written purely in Han.
    const hasKana = /[\u3040-\u309f\u30a0-\u30ff]/.test(text);
    const hasKorean = /[\uac00-\ud7af]/.test(text);
    const hasHan = /[\u4e00-\u9fff]/.test(text);
    const hasLatin = /[a-zA-Z]/.test(text);

    if (hasKana) return 'ja';
    if (hasKorean) return 'ko';
    if (hasHan) return 'zh';
    if (hasLatin) return 'en';

    return 'auto';
  }

  private groupTextRegions(regions: TextRegion[]): TextRegion[] {
    if (regions.length <= 1) return regions;

    const grouped: TextRegion[] = [];
    const processed = new Set<number>();

    for (let i = 0; i < regions.length; i++) {
      if (processed.has(i)) continue;

      const group = [regions[i]];
      processed.add(i);

      // Find nearby regions
      for (let j = i + 1; j < regions.length; j++) {
        if (processed.has(j)) continue;

        if (this.areRegionsNearby(regions[i], regions[j])) {
          group.push(regions[j]);
          processed.add(j);
        }
      }

      // Merge group into single region
      const mergedRegion = this.mergeRegions(group);
      grouped.push(mergedRegion);
    }

    return grouped;
  }

  private areRegionsNearby(region1: TextRegion, region2: TextRegion): boolean {
    const box1 = region1.boundingBox;
    const box2 = region2.boundingBox;

    // Calculate distance between regions
    const centerX1 = box1.x + box1.width / 2;
    const centerY1 = box1.y + box1.height / 2;
    const centerX2 = box2.x + box2.width / 2;
    const centerY2 = box2.y + box2.height / 2;

    const distance = Math.sqrt((centerX2 - centerX1) ** 2 + (centerY2 - centerY1) ** 2);
    const avgHeight = (box1.height + box2.height) / 2;

    // If distance is less than 2x average height, consider nearby
    return distance < avgHeight * 2;
  }

  private mergeRegions(regions: TextRegion[]): TextRegion {
    if (regions.length === 1) return regions[0];

    // Calculate combined bounding box
    let minX = Infinity,
      minY = Infinity,
      maxX = 0,
      maxY = 0;
    let combinedText = '';
    let totalConfidence = 0;

    regions.forEach((region) => {
      const box = region.boundingBox;
      minX = Math.min(minX, box.x);
      minY = Math.min(minY, box.y);
      maxX = Math.max(maxX, box.x + box.width);
      maxY = Math.max(maxY, box.y + box.height);
      combinedText += (combinedText ? ' ' : '') + region.text;
      totalConfidence += region.confidence;
    });

    return {
      // Derived from the first member, which is already unique per line.
      // `merged_${Date.now()}` collided: groupTextRegions is a synchronous
      // loop, so every multi-line bubble on a page got the same millisecond.
      // Consumers that pair translations to regions by id (the local-file page
      // and the saved-image compositor) build a Map from those ids, and a Map
      // keeps only the last entry for a duplicate key, so two bubbles rendered
      // the same translation and one line was silently dropped.
      id: `merged_${regions[0].id}`,
      text: combinedText,
      boundingBox: {
        x: minX,
        y: minY,
        width: maxX - minX,
        height: maxY - minY,
      },
      confidence: totalConfidence / regions.length,
      orientation: regions[0].orientation,
      fontSize: Math.max(...regions.map((r) => r.fontSize)),
      language: regions[0].language,
    };
  }

  private determineReadingDirection(regions: TextRegion[]): 'ltr' | 'rtl' | 'ttb' {
    // Simple heuristic based on text orientation
    const verticalCount = regions.filter((r) => r.orientation === 'vertical').length;
    const horizontalCount = regions.filter((r) => r.orientation === 'horizontal').length;

    if (verticalCount > horizontalCount) {
      return 'ttb'; // top-to-bottom (common in Japanese manga)
    }

    return 'ltr'; // default to left-to-right
  }

  private determineBubbleType(
    regions: TextRegion[]
  ): 'speech' | 'thought' | 'narrative' | 'sound_effect' {
    // Basic heuristic - can be enhanced with ML models
    const avgFontSize = regions.reduce((sum, r) => sum + r.fontSize, 0) / regions.length;

    if (avgFontSize > 24) {
      return 'sound_effect';
    }

    return 'speech'; // default
  }

  private assessLayoutComplexity(regions: TextRegion[]): 'simple' | 'medium' | 'complex' {
    if (regions.length <= 2) return 'simple';
    if (regions.length <= 5) return 'medium';
    return 'complex';
  }
}

export class ImagePreprocessor {
  enhance(imageData: ImageData): ImageData {
    // Dark pages (night scenes, dark-mode readers) defeat Tesseract's global
    // binarization: light speech bubbles inside dark art get thresholded away.
    // Adaptive local binarization makes bubble text pop regardless of the
    // surrounding luminance. Light pages keep the gentler contrast+sharpen.
    if (this.meanLuminance(imageData) < 110) {
      return this.adaptiveBinarize(imageData);
    }

    const canvas = new OffscreenCanvas(imageData.width, imageData.height);
    const ctx = canvas.getContext('2d')!;

    // Put original image data
    ctx.putImageData(imageData, 0, 0);

    // Apply enhancements
    this.adjustContrast(ctx, imageData.width, imageData.height);
    this.sharpenImage(ctx, imageData.width, imageData.height);

    // Return enhanced image data
    return ctx.getImageData(0, 0, imageData.width, imageData.height);
  }

  private meanLuminance(imageData: ImageData): number {
    const { data } = imageData;
    let sum = 0;
    const stride = 16; // sample every 4th pixel; plenty for a mean
    for (let i = 0; i < data.length; i += 4 * stride) {
      sum += 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
    }
    return sum / (data.length / (4 * stride));
  }

  /** Sauvola-style local threshold via integral image: black where the pixel is
   *  clearly darker than its neighborhood, white elsewhere. */
  private adaptiveBinarize(imageData: ImageData): ImageData {
    const { width, height, data } = imageData;
    const lum = new Float32Array(width * height);
    for (let i = 0, p = 0; i < data.length; i += 4, p++) {
      lum[p] = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
    }

    // Integral image for O(1) window means
    const integral = new Float64Array((width + 1) * (height + 1));
    for (let y = 0; y < height; y++) {
      let rowSum = 0;
      for (let x = 0; x < width; x++) {
        rowSum += lum[y * width + x];
        integral[(y + 1) * (width + 1) + (x + 1)] = integral[y * (width + 1) + (x + 1)] + rowSum;
      }
    }

    const half = 15; // 31px window
    const C = 12; // "clearly darker" margin
    const out = new Uint8ClampedArray(data.length);
    for (let y = 0; y < height; y++) {
      const y0 = Math.max(0, y - half);
      const y1 = Math.min(height - 1, y + half);
      for (let x = 0; x < width; x++) {
        const x0 = Math.max(0, x - half);
        const x1 = Math.min(width - 1, x + half);
        const area = (x1 - x0 + 1) * (y1 - y0 + 1);
        const sum =
          integral[(y1 + 1) * (width + 1) + (x1 + 1)] -
          integral[y0 * (width + 1) + (x1 + 1)] -
          integral[(y1 + 1) * (width + 1) + x0] +
          integral[y0 * (width + 1) + x0];
        const mean = sum / area;
        const value = lum[y * width + x] < mean - C ? 0 : 255;
        const p = (y * width + x) * 4;
        out[p] = out[p + 1] = out[p + 2] = value;
        out[p + 3] = 255;
      }
    }

    return new ImageData(out, width, height);
  }

  private adjustContrast(
    ctx: OffscreenCanvasRenderingContext2D,
    width: number,
    height: number
  ): void {
    const imageData = ctx.getImageData(0, 0, width, height);
    const data = imageData.data;

    // +20% contrast. The standard formula takes C in [-255, 255]; the old code
    // fed it 1.2 * 255, making the factor negative and inverting every image.
    const C = 51;
    const factor = (259 * (C + 255)) / (255 * (259 - C));

    for (let i = 0; i < data.length; i += 4) {
      data[i] = factor * (data[i] - 128) + 128; // Red
      data[i + 1] = factor * (data[i + 1] - 128) + 128; // Green
      data[i + 2] = factor * (data[i + 2] - 128) + 128; // Blue
      // Alpha channel (data[i + 3]) remains unchanged
    }

    ctx.putImageData(imageData, 0, 0);
  }

  private sharpenImage(
    ctx: OffscreenCanvasRenderingContext2D,
    width: number,
    height: number
  ): void {
    // Simple sharpening filter
    const imageData = ctx.getImageData(0, 0, width, height);
    const data = imageData.data;
    const newData = new Uint8ClampedArray(data);

    const kernel = [0, -1, 0, -1, 5, -1, 0, -1, 0];

    for (let y = 1; y < height - 1; y++) {
      for (let x = 1; x < width - 1; x++) {
        for (let c = 0; c < 3; c++) {
          // RGB channels only
          let sum = 0;
          for (let ky = -1; ky <= 1; ky++) {
            for (let kx = -1; kx <= 1; kx++) {
              const pixel = ((y + ky) * width + (x + kx)) * 4 + c;
              sum += data[pixel] * kernel[(ky + 1) * 3 + (kx + 1)];
            }
          }
          newData[(y * width + x) * 4 + c] = Math.max(0, Math.min(255, sum));
        }
      }
    }

    ctx.putImageData(new ImageData(newData, width, height), 0, 0);
  }
}

/**
 * Find speech-bubble candidates: solid near-white connected blobs of plausible
 * size and shape. Works on the preprocessed image (binarized for dark pages),
 * so "white" is dependable. Returns interior boxes largest-first.
 */
export function findBubbleCandidates(image: ImageData): BoundingBox[] {
  const { width, height, data } = image;
  const total = width * height;
  const labels = new Int32Array(total); // 0 = unvisited, -1 = not white, >0 = component id
  const isWhite = (p: number) =>
    data[p * 4] >= 220 && data[p * 4 + 1] >= 220 && data[p * 4 + 2] >= 220;

  const boxes: BoundingBox[] = [];
  const stack = new Int32Array(total);
  let nextLabel = 1;

  for (let start = 0; start < total; start++) {
    if (labels[start] !== 0) continue;
    if (!isWhite(start)) {
      labels[start] = -1;
      continue;
    }

    // BFS this white component
    const label = nextLabel++;
    let top = 0;
    stack[top++] = start;
    labels[start] = label;
    let area = 0;
    let minX = width,
      minY = height,
      maxX = 0,
      maxY = 0;

    while (top > 0) {
      const p = stack[--top];
      area++;
      const x = p % width;
      const y = (p / width) | 0;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;

      // 4-neighbours
      if (x > 0 && labels[p - 1] === 0) {
        if (isWhite(p - 1)) {
          labels[p - 1] = label;
          stack[top++] = p - 1;
        } else labels[p - 1] = -1;
      }
      if (x < width - 1 && labels[p + 1] === 0) {
        if (isWhite(p + 1)) {
          labels[p + 1] = label;
          stack[top++] = p + 1;
        } else labels[p + 1] = -1;
      }
      if (y > 0 && labels[p - width] === 0) {
        if (isWhite(p - width)) {
          labels[p - width] = label;
          stack[top++] = p - width;
        } else labels[p - width] = -1;
      }
      if (y < height - 1 && labels[p + width] === 0) {
        if (isWhite(p + width)) {
          labels[p + width] = label;
          stack[top++] = p + width;
        } else labels[p + width] = -1;
      }
    }

    const boxW = maxX - minX + 1;
    const boxH = maxY - minY + 1;
    const boxArea = boxW * boxH;
    const fillRatio = area / boxArea;
    const areaRatio = area / total;
    const aspect = boxW / boxH;

    // Bubble-shaped: solid, meaningfully sized, not a sliver, not the page.
    if (
      areaRatio >= 0.002 &&
      areaRatio <= 0.3 &&
      fillRatio >= 0.55 &&
      aspect >= 0.2 &&
      aspect <= 10 &&
      boxW >= 48 &&
      boxH >= 26
    ) {
      boxes.push({ x: minX, y: minY, width: boxW, height: boxH });
    }
  }

  return boxes.sort((a, b) => b.width * b.height - a.width * a.height).slice(0, 12);
}

/**
 * Fraction of `box` already covered by `regions`, relative to the box's own area.
 *
 * The bubble-rescue filter must not use boxesOverlap, which normalises by the
 * SMALLER of the two boxes. A bubble candidate is large and a single OCR'd line
 * inside it is small and fully contained, so that ratio is ~1.0 and a single
 * line found anywhere inside a bubble removed the entire bubble from the rescue
 * list. Bordered bubbles usually read partially rather than not at all, so that
 * skipped exactly the rescues pass 2 exists to perform.
 *
 * Overlapping regions are double counted, which only makes the estimate more
 * conservative; the result is clamped to 1.
 */
export function coveredFraction(box: BoundingBox, regions: BoundingBox[]): number {
  const area = box.width * box.height;
  if (area <= 0) return 1;

  let covered = 0;
  for (const region of regions) {
    const ix = Math.max(
      0,
      Math.min(box.x + box.width, region.x + region.width) - Math.max(box.x, region.x)
    );
    const iy = Math.max(
      0,
      Math.min(box.y + box.height, region.y + region.height) - Math.max(box.y, region.y)
    );
    covered += ix * iy;
  }

  return Math.min(1, covered / area);
}

/** A bubble is considered already read once this much of it is covered. */
export const BUBBLE_RESCUE_COVERAGE = 0.6;

/** True when two boxes overlap by more than a sliver (>25% of the smaller box). */
export function boxesOverlap(a: BoundingBox, b: BoundingBox): boolean {
  const ix = Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x));
  const iy = Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y));
  const intersection = ix * iy;
  if (intersection === 0) return false;
  const smaller = Math.min(a.width * a.height, b.width * b.height);
  return smaller > 0 && intersection / smaller > 0.25;
}

/** A region with more non-whitespace characters than this is never oversized-noise. */
const SPARSE_TEXT_MAX_CHARS = 3;

/**
 * Drop page-spanning boxes that hold almost no text. Tesseract occasionally
 * returns a region covering a whole panel for a stray character or two, which
 * renders as an overlay smeared across the artwork. A region carrying real
 * text is kept regardless of how large its box is.
 */
export function dropSparseOversizedRegions(
  regions: TextRegion[],
  imageSize: { width: number; height: number }
): TextRegion[] {
  return regions.filter((region) => {
    if (region.text.replace(/\s/g, '').length > SPARSE_TEXT_MAX_CHARS) return true;
    const tall = region.boundingBox.height > 0.3 * imageSize.height;
    const wide = region.boundingBox.width > 0.5 * imageSize.width;
    return !tall && !wide;
  });
}

/** Encode ImageData as a PNG blob (works in pages and offscreen documents). */
export async function imageDataToBlob(imageData: ImageData): Promise<Blob> {
  const canvas = new OffscreenCanvas(imageData.width, imageData.height);
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Failed to acquire 2d context for encoding');
  }
  ctx.putImageData(imageData, 0, 0);
  return canvas.convertToBlob({ type: 'image/png' });
}

// Factory function for creating OCR engine instances
export function createOCREngine(config?: OCREngineConfig): OCREngine {
  return new TesseractOCREngine(config);
}
