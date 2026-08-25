// Test setup file for PanelTranslate
// This file runs before all tests and sets up the testing environment

// Mock Chrome extension APIs
const mockChrome = {
  runtime: {
    sendMessage: jest.fn(),
    onMessage: {
      addListener: jest.fn(),
      removeListener: jest.fn()
    },
    onStartup: {
      addListener: jest.fn()
    },
    onInstalled: {
      addListener: jest.fn()
    },
    getManifest: jest.fn(() => ({
      version: '0.1.0'
    })),
    openOptionsPage: jest.fn()
  },
  
  storage: {
    sync: {
      get: jest.fn(() => Promise.resolve({})),
      set: jest.fn(() => Promise.resolve()),
      remove: jest.fn(() => Promise.resolve())
    },
    local: {
      get: jest.fn(() => Promise.resolve({})),
      set: jest.fn(() => Promise.resolve()),
      remove: jest.fn(() => Promise.resolve())
    },
    onChanged: {
      addListener: jest.fn()
    }
  },
  
  tabs: {
    query: jest.fn(),
    sendMessage: jest.fn(),
    create: jest.fn(),
    onUpdated: {
      addListener: jest.fn()
    }
  },
  
  contextMenus: {
    create: jest.fn(),
    remove: jest.fn(),
    removeAll: jest.fn(),
    update: jest.fn(),
    onClicked: {
      addListener: jest.fn()
    }
  },
  
  commands: {
    onCommand: {
      addListener: jest.fn()
    }
  },
  
  notifications: {
    create: jest.fn(),
    clear: jest.fn(),
    update: jest.fn(),
    onClicked: {
      addListener: jest.fn()
    },
    onButtonClicked: {
      addListener: jest.fn()
    },
    onClosed: {
      addListener: jest.fn()
    }
  },
  
  scripting: {
    executeScript: jest.fn(),
    insertCSS: jest.fn()
  }
};

// Set up global chrome object
Object.defineProperty(global, 'chrome', {
  value: mockChrome,
  writable: true
});

// Mock Canvas API for testing
const mockCanvas = {
  getContext: jest.fn(() => ({
    drawImage: jest.fn(),
    getImageData: jest.fn(() => ({
      data: new Uint8ClampedArray(100 * 100 * 4),
      width: 100,
      height: 100
    })),
    putImageData: jest.fn(),
    fillText: jest.fn(),
    measureText: jest.fn(() => ({ width: 50 })),
    clearRect: jest.fn(),
    fillRect: jest.fn(),
    save: jest.fn(),
    restore: jest.fn()
  })),
  width: 100,
  height: 100,
  toBlob: jest.fn((callback) => {
    callback(new Blob(['mock'], { type: 'image/png' }));
  }),
  // jsdom implements neither OffscreenCanvas nor convertToBlob. Without this,
  // imageDataToBlob throws and every detectText test fails inside the catch
  // block before any OCR logic runs, which reads as a product failure.
  convertToBlob: jest.fn(async () => new Blob(['mock'], { type: 'image/png' }))
};

// Mock HTMLCanvasElement
Object.defineProperty(global, 'HTMLCanvasElement', {
  value: jest.fn(() => mockCanvas),
  writable: true
});

// Mock OffscreenCanvas
Object.defineProperty(global, 'OffscreenCanvas', {
  value: jest.fn(() => mockCanvas),
  writable: true
});

if (typeof global.ImageData === 'undefined') {
  class MockImageData {
    data: Uint8ClampedArray;
    width: number;
    height: number;

    constructor(data: Uint8ClampedArray | number, width?: number, height?: number) {
      if (data instanceof Uint8ClampedArray && typeof width === 'number' && typeof height === 'number') {
        this.data = data;
        this.width = width;
        this.height = height;
      } else if (typeof data === 'number' && typeof width === 'number') {
        this.width = data;
        this.height = width;
        this.data = new Uint8ClampedArray(this.width * this.height * 4);
      } else {
        throw new Error('Invalid ImageData arguments');
      }
    }
  }

  Object.defineProperty(global, 'ImageData', {
    value: MockImageData as unknown as typeof ImageData,
    writable: true
  });
}

// Mock DOM APIs
const jsdomWindow = (global.window || global) as typeof globalThis;
const jsdomDocument = global.document as Document;

if (jsdomDocument && typeof jsdomDocument.createElement === 'function') {
  const originalCreateElement = jsdomDocument.createElement.bind(jsdomDocument);
  jsdomDocument.createElement = ((tagName: string, options?: any) => {
    const element = originalCreateElement(tagName, options);
    if (typeof tagName === 'string' && tagName.toLowerCase() === 'canvas') {
      Object.assign(element, mockCanvas);
    }
    return element;
  }) as typeof jsdomDocument.createElement;
}

if (jsdomWindow && !jsdomWindow.scrollTo) {
  jsdomWindow.scrollTo = jest.fn();
}

if (jsdomWindow && !jsdomWindow.matchMedia) {
  const matchMediaMock = jest.fn((query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addListener: jest.fn(),
    removeListener: jest.fn(),
    addEventListener: jest.fn(),
    removeEventListener: jest.fn(),
    dispatchEvent: jest.fn()
  }));
  jsdomWindow.matchMedia = matchMediaMock as unknown as typeof window.matchMedia;
}

// Mock fetch for API calls
global.fetch = jest.fn(() =>
  Promise.resolve({
    ok: true,
    status: 200,
    json: () => Promise.resolve({
      data: {
        translations: [{
          translatedText: 'Hello',
          detectedSourceLanguage: 'ja'
        }]
      }
    }),
    text: () => Promise.resolve('Hello')
  })
) as jest.Mock;

// Mock URL constructor
Object.defineProperty(global, 'URL', {
  value: jest.fn((url) => ({
    hostname: 'example.com',
    href: url,
    toString: () => url
  })),
  writable: true
});

// Mock Blob
Object.defineProperty(global, 'Blob', {
  value: jest.fn((content, options) => ({
    size: content ? content[0].length : 0,
    type: options?.type || 'text/plain'
  })),
  writable: true
});

// Mock FileReader
Object.defineProperty(global, 'FileReader', {
  value: jest.fn(() => ({
    readAsText: jest.fn(function(file) {
      // Simulate async file reading
      setTimeout(() => {
        this.result = '{"test": "data"}';
        if (this.onload) this.onload();
      }, 0);
    }),
    result: null,
    onload: null,
    onerror: null
  })),
  writable: true
});

// Mock Image constructor
Object.defineProperty(global, 'Image', {
  value: jest.fn(() => ({
    addEventListener: jest.fn(),
    removeEventListener: jest.fn(),
    src: '',
    width: 100,
    height: 100,
    naturalWidth: 100,
    naturalHeight: 100,
    complete: true,
    onload: null,
    onerror: null
  })),
  writable: true
});

// Mock IntersectionObserver
Object.defineProperty(global, 'IntersectionObserver', {
  value: jest.fn(() => ({
    observe: jest.fn(),
    unobserve: jest.fn(),
    disconnect: jest.fn()
  })),
  writable: true
});

// Mock MutationObserver
Object.defineProperty(global, 'MutationObserver', {
  value: jest.fn(() => ({
    observe: jest.fn(),
    disconnect: jest.fn()
  })),
  writable: true
});

// Mock ResizeObserver
Object.defineProperty(global, 'ResizeObserver', {
  value: jest.fn(() => ({
    observe: jest.fn(),
    unobserve: jest.fn(),
    disconnect: jest.fn()
  })),
  writable: true
});

// Mock console methods
global.console = {
  ...console,
  log: jest.fn(),
  error: jest.fn(),
  warn: jest.fn(),
  info: jest.fn(),
  debug: jest.fn()
};

// Set up test environment variables
process.env.NODE_ENV = 'test';

// Global test utilities
global.TestUtils = {
  // Create mock ImageData
  createMockImageData: (width = 100, height = 100) => ({
    data: new Uint8ClampedArray(width * height * 4),
    width,
    height
  }),
  
  // Create mock HTMLImageElement
  createMockImage: (src = 'test.jpg', width = 100, height = 100) => ({
    src,
    width,
    height,
    naturalWidth: width,
    naturalHeight: height,
    complete: true,
    addEventListener: jest.fn(),
    removeEventListener: jest.fn(),
    getBoundingClientRect: jest.fn(() => ({
      top: 0,
      left: 0,
      width,
      height,
      right: width,
      bottom: height
    }))
  }),
  
  // Create mock chrome response
  createMockChromeResponse: (data = {}) => ({
    success: true,
    data
  }),
  
  // Wait for async operations
  waitFor: (ms = 0) => new Promise(resolve => setTimeout(resolve, ms)),
  
  // Mock translation result
  createMockTranslation: (originalText = 'テスト', translatedText = 'Test') => ({
    id: `mock_${Date.now()}`,
    originalText,
    translatedText,
    confidence: 0.95,
    provider: 'google' as const,
    processingTime: 100
  }),
  
  // Mock text region
  createMockTextRegion: (text = 'テスト', x = 10, y = 10, width = 50, height = 20) => ({
    id: `region_${Date.now()}`,
    text,
    boundingBox: { x, y, width, height },
    confidence: 0.9,
    orientation: 'horizontal' as const,
    fontSize: 16,
    language: 'ja'
  })
};

// Configure Jest timeout
jest.setTimeout(10000);

// Clean up after each test
afterEach(() => {
  jest.clearAllMocks();
});