import { TesseractOCREngine, ImagePreprocessor } from '@core/ocr';

// Mock Tesseract
const line = (text, confidence, bbox) => ({
  text,
  confidence,
  bbox,
  words: [{ text, bbox }],
});

// One shared worker, not a fresh object per createWorker() call. The engine
// holds a single worker, so a per-test mockRejectedValueOnce on a throwaway
// object never reached the code under test.
const mockWorker = {
  loadLanguage: jest.fn(),
  initialize: jest.fn(),
  setParameters: jest.fn(),
  // The engine reads data.lines, not data.words: it moved to line-level
  // extraction because word boxes fragment into per-character noise on CJK.
  recognize: jest.fn(),
  terminate: jest.fn(),
};

const DEFAULT_LINES = {
  data: {
    lines: [
      line('Hello', 85, { x0: 10, y0: 10, x1: 60, y1: 30 }),
      line('World', 90, { x0: 200, y0: 200, x1: 260, y1: 220 }),
    ],
  },
};

jest.mock('tesseract.js', () => ({
  createWorker: jest.fn(() => mockWorker),
  PSM: {
    SPARSE_TEXT: 11,
    AUTO: 3,
    SINGLE_BLOCK: 6,
  },
}));

describe('TesseractOCREngine', () => {
  let ocrEngine: TesseractOCREngine;
  let mockImageData: ImageData;

  beforeEach(() => {
    ocrEngine = new TesseractOCREngine();
    mockImageData = global.TestUtils.createMockImageData(200, 100);
  });

  afterEach(async () => {
    await ocrEngine.cleanup();
  });

  describe('initialization', () => {
    it('should initialize successfully', async () => {
      await expect(ocrEngine.initialize()).resolves.not.toThrow();
    });

    it('should handle initialization errors', async () => {
      const failingEngine = new TesseractOCREngine();
      // Mock worker creation to fail
      const createWorker = jest.mocked(require('tesseract.js').createWorker);
      // Not Once: initialize() walks a tessdata fallback chain, so a single
      // throw is retried against the next source and quietly succeeds.
      createWorker.mockImplementation(() => {
        throw new Error('Worker creation failed');
      });

      await expect(failingEngine.initialize()).rejects.toThrow('OCR engine initialization failed');

      createWorker.mockImplementation(() => mockWorker);
    });
  });

  describe('detectText', () => {
    beforeEach(async () => {
      mockWorker.recognize.mockReset();
      mockWorker.recognize.mockResolvedValue(DEFAULT_LINES);
      await ocrEngine.initialize();
    });

    it('should detect text regions in image', async () => {
      const regions = await ocrEngine.detectText(mockImageData);

      expect(regions).toHaveLength(2);
      expect(regions[0]).toMatchObject({
        text: expect.any(String),
        boundingBox: expect.objectContaining({
          x: expect.any(Number),
          y: expect.any(Number),
          width: expect.any(Number),
          height: expect.any(Number)
        }),
        confidence: expect.any(Number),
        orientation: expect.any(String)
      });
    });

    it('should filter out low confidence text', async () => {
      // Mock low confidence result
      // Persistent, not Once: detectText makes several recognize calls
      // (bubble rescue, then a single-block retry when nothing was found).
      mockWorker.recognize.mockResolvedValue({
        data: {
          lines: [line('Low confidence', 30, { x0: 10, y0: 10, x1: 100, y1: 30 })],
        },
      });

      const regions = await ocrEngine.detectText(mockImageData);
      expect(regions).toHaveLength(0);
    });

    it('should handle empty image', async () => {
      mockWorker.recognize.mockResolvedValue({ data: { lines: [] } });

      const regions = await ocrEngine.detectText(mockImageData);
      expect(regions).toHaveLength(0);
    });

    it('should respect minimum confidence option', async () => {
      const regions = await ocrEngine.detectText(mockImageData, { minConfidence: 0.95 });
      // Should filter out words with confidence < 95%
      expect(regions.length).toBeLessThanOrEqual(1);
    });

    // The regression: mergeRegions minted `merged_${Date.now()}` inside a
    // synchronous grouping loop, so every multi-line bubble on a page shared
    // one millisecond. Consumers that pair translations to regions by id build
    // a Map from them, and a Map keeps only the last entry per key, so two
    // bubbles rendered the same translation.
    it('gives each merged bubble its own id', async () => {
      mockWorker.recognize.mockResolvedValue({
        data: {
          lines: [
            // Bubble one: two stacked lines near the top.
            line('Hello', 85, { x0: 10, y0: 10, x1: 60, y1: 30 }),
            line('there', 88, { x0: 10, y0: 32, x1: 60, y1: 52 }),
            // Bubble two: two stacked lines far below, so they group separately.
            line('Second', 85, { x0: 10, y0: 400, x1: 60, y1: 420 }),
            line('bubble', 88, { x0: 10, y0: 422, x1: 60, y1: 442 }),
          ],
        },
      });

      const regions = await ocrEngine.detectText(mockImageData);
      const ids = regions.map((r) => r.id);

      expect(regions.length).toBeGreaterThan(1);
      expect(new Set(ids).size).toBe(ids.length);
    });

    it('should group nearby text regions', async () => {
      // Two lines stacked inside one speech bubble, which is what line-level
      // grouping is for. The old fixture placed them side by side, spacing
      // written for word boxes: 47.5px apart against a 40px threshold (two
      // times the average height), so it could never have merged.
      mockWorker.recognize.mockResolvedValue({
        data: {
          lines: [
            line('Hello', 85, { x0: 10, y0: 10, x1: 60, y1: 30 }),
            line('there', 88, { x0: 10, y0: 32, x1: 60, y1: 52 }),
          ],
        },
      });

      const regions = await ocrEngine.detectText(mockImageData);
      expect(regions).toHaveLength(1); // Should be grouped into one region
      expect(regions[0].text).toContain('Hello there');
    });
  });

  describe('language of a region', () => {
    // The last two: no letters means nothing to go on, and Latin letters mean
    // English even among punctuation.
    it.each([
      ['こんにちは', 'ja'],
      ['안녕하세요', 'ko'],
      ['你好', 'zh'],
      ['Hello', 'en'],
      ['123 !@# ...', 'auto'],
      ['xyz123!@#', 'en'],
    ])('reads %s as %s', async (text, language) => {
      mockWorker.recognize.mockResolvedValue({
        data: { lines: [line(text, 90, { x0: 10, y0: 10, x1: 100, y1: 30 })] },
      });

      const regions = await ocrEngine.detectText(mockImageData);

      expect(regions).toMatchObject([{ text, language }]);
    });
  });

  describe('preprocessImage', () => {
    it('should preprocess image data', () => {
      const processedImage = ocrEngine.preprocessImage(mockImageData);
      
      expect(processedImage).toBeInstanceOf(ImageData);
      expect(processedImage.width).toBe(mockImageData.width);
      expect(processedImage.height).toBe(mockImageData.height);
    });
  });
});

describe('ImagePreprocessor', () => {
  let preprocessor: ImagePreprocessor;
  let mockImageData: ImageData;

  beforeEach(() => {
    preprocessor = new ImagePreprocessor();
    mockImageData = global.TestUtils.createMockImageData(100, 100);
  });

  describe('enhance', () => {
    it('should enhance image data', () => {
      const enhanced = preprocessor.enhance(mockImageData);
      
      expect(enhanced).toBeInstanceOf(ImageData);
      expect(enhanced.width).toBe(mockImageData.width);
      expect(enhanced.height).toBe(mockImageData.height);
    });

    it('should not modify original image data', () => {
      const originalData = new Uint8ClampedArray(mockImageData.data);
      
      preprocessor.enhance(mockImageData);
      
      expect(mockImageData.data).toEqual(originalData);
    });
  });
});

describe('OCR Integration Tests', () => {
  let ocrEngine: TesseractOCREngine;

  beforeEach(() => {
    ocrEngine = new TesseractOCREngine();
  });

  afterEach(async () => {
    await ocrEngine.cleanup();
  });

  it('should handle the complete OCR workflow', async () => {
    await ocrEngine.initialize();
    
    const mockImageData = global.TestUtils.createMockImageData(200, 100);
    const regions = await ocrEngine.detectText(mockImageData);
    
    expect(regions).toBeDefined();
    expect(Array.isArray(regions)).toBe(true);
  });

  it('should handle OCR errors gracefully', async () => {
    await ocrEngine.initialize();
    
    // Mock worker to throw error
    mockWorker.recognize.mockRejectedValueOnce(new Error('OCR failed'));

    const mockImageData = global.TestUtils.createMockImageData();
    
    await expect(ocrEngine.detectText(mockImageData))
      .rejects.toThrow('Text detection failed');
  });
});