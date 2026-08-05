import { TesseractOCREngine, ImagePreprocessor } from '@core/ocr';
import { TextRegion } from '@core/types';

// Mock Tesseract
jest.mock('tesseract.js', () => ({
  createWorker: jest.fn(() => ({
    loadLanguage: jest.fn(),
    initialize: jest.fn(),
    setParameters: jest.fn(),
    recognize: jest.fn(() => ({
      data: {
        words: [
          {
            text: 'Hello',
            confidence: 85,
            bbox: { x0: 10, y0: 10, x1: 60, y1: 30 }
          },
          {
            text: 'World',
            confidence: 90,
            bbox: { x0: 70, y0: 10, x1: 120, y1: 30 }
          }
        ]
      }
    })),
    terminate: jest.fn()
  })),
  PSM: {
    SPARSE_TEXT: 11
  }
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
      jest.mocked(require('tesseract.js').createWorker).mockImplementationOnce(() => {
        throw new Error('Worker creation failed');
      });

      await expect(failingEngine.initialize()).rejects.toThrow('OCR engine initialization failed');
    });
  });

  describe('detectText', () => {
    beforeEach(async () => {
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
      const mockWorker = require('tesseract.js').createWorker();
      mockWorker.recognize.mockResolvedValueOnce({
        data: {
          words: [
            {
              text: 'Low confidence',
              confidence: 30, // Below default threshold of 60
              bbox: { x0: 10, y0: 10, x1: 100, y1: 30 }
            }
          ]
        }
      });

      const regions = await ocrEngine.detectText(mockImageData);
      expect(regions).toHaveLength(0);
    });

    it('should handle empty image', async () => {
      const mockWorker = require('tesseract.js').createWorker();
      mockWorker.recognize.mockResolvedValueOnce({
        data: { words: [] }
      });

      const regions = await ocrEngine.detectText(mockImageData);
      expect(regions).toHaveLength(0);
    });

    it('should respect minimum confidence option', async () => {
      const regions = await ocrEngine.detectText(mockImageData, { minConfidence: 0.95 });
      // Should filter out words with confidence < 95%
      expect(regions.length).toBeLessThanOrEqual(1);
    });

    it('should group nearby text regions', async () => {
      // Mock closely positioned words
      const mockWorker = require('tesseract.js').createWorker();
      mockWorker.recognize.mockResolvedValueOnce({
        data: {
          words: [
            {
              text: 'Hello',
              confidence: 85,
              bbox: { x0: 10, y0: 10, x1: 60, y1: 30 }
            },
            {
              text: 'there',
              confidence: 88,
              bbox: { x0: 65, y0: 10, x1: 100, y1: 30 } // Close to first word
            }
          ]
        }
      });

      const regions = await ocrEngine.detectText(mockImageData);
      expect(regions).toHaveLength(1); // Should be grouped into one region
      expect(regions[0].text).toContain('Hello there');
    });
  });

  describe('detectLanguage', () => {
    it('should detect Japanese text', async () => {
      const language = await ocrEngine.detectLanguage('こんにちは');
      expect(language).toBe('ja');
    });

    it('should detect Korean text', async () => {
      const language = await ocrEngine.detectLanguage('안녕하세요');
      expect(language).toBe('ko');
    });

    it('should detect Chinese text', async () => {
      const language = await ocrEngine.detectLanguage('你好');
      expect(language).toBe('zh');
    });

    it('should detect English text', async () => {
      const language = await ocrEngine.detectLanguage('Hello');
      expect(language).toBe('en');
    });

    it('should default to auto for unknown text', async () => {
      const language = await ocrEngine.detectLanguage('xyz123!@#');
      expect(language).toBe('auto');
    });
  });

  describe('analyzeLayout', () => {
    it('should analyze empty regions', () => {
      const layout = ocrEngine.analyzeLayout([]);
      
      expect(layout).toMatchObject({
        regions: [],
        readingDirection: 'ltr',
        bubbleType: 'speech',
        layoutComplexity: 'simple'
      });
    });

    it('should detect vertical text layout', () => {
      const verticalRegions: TextRegion[] = [
        global.TestUtils.createMockTextRegion('縦', 10, 10, 20, 100),
        global.TestUtils.createMockTextRegion('書', 10, 120, 20, 100)
      ];
      
      verticalRegions.forEach(region => {
        region.orientation = 'vertical';
      });

      const layout = ocrEngine.analyzeLayout(verticalRegions);
      expect(layout.readingDirection).toBe('ttb');
    });

    it('should assess layout complexity', () => {
      // Simple layout (1-2 regions)
      const simpleRegions = [global.TestUtils.createMockTextRegion()];
      const simpleLayout = ocrEngine.analyzeLayout(simpleRegions);
      expect(simpleLayout.layoutComplexity).toBe('simple');

      // Medium layout (3-5 regions)
      const mediumRegions = Array(4).fill(null).map(() => 
        global.TestUtils.createMockTextRegion()
      );
      const mediumLayout = ocrEngine.analyzeLayout(mediumRegions);
      expect(mediumLayout.layoutComplexity).toBe('medium');

      // Complex layout (6+ regions)
      const complexRegions = Array(7).fill(null).map(() => 
        global.TestUtils.createMockTextRegion()
      );
      const complexLayout = ocrEngine.analyzeLayout(complexRegions);
      expect(complexLayout.layoutComplexity).toBe('complex');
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
    
    if (regions.length > 0) {
      const layout = ocrEngine.analyzeLayout(regions);
      expect(layout).toMatchObject({
        regions: expect.any(Array),
        readingDirection: expect.any(String),
        bubbleType: expect.any(String),
        layoutComplexity: expect.any(String)
      });
    }
  });

  it('should handle OCR errors gracefully', async () => {
    await ocrEngine.initialize();
    
    // Mock worker to throw error
    const mockWorker = require('tesseract.js').createWorker();
    mockWorker.recognize.mockRejectedValueOnce(new Error('OCR failed'));

    const mockImageData = global.TestUtils.createMockImageData();
    
    await expect(ocrEngine.detectText(mockImageData))
      .rejects.toThrow('Text detection failed');
  });
});