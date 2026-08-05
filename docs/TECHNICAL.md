# Technical Documentation - PanelTranslate

## Architecture Overview

PanelTranslate is built as a modern browser extension using Manifest V3 with a modular architecture designed for performance, scalability, and maintainability.

## Core Modules

### 1. OCR Engine (`src/core/ocr/`)

The OCR (Optical Character Recognition) engine is the foundation of PanelTranslate, specifically optimized for comic and image text detection.

#### Components:
- **TextDetector**: Identifies text regions in images
- **FontAnalyzer**: Analyzes font styles and characteristics
- **LayoutProcessor**: Handles complex layouts (vertical text, speech bubbles)
- **LanguageDetector**: Automatically detects source language

#### Implementation:
```typescript
interface OCREngine {
  detectText(image: ImageData): Promise<TextRegion[]>
  analyzeLayout(regions: TextRegion[]): LayoutInfo
  detectLanguage(text: string): Language
}

interface TextRegion {
  text: string
  boundingBox: BoundingBox
  confidence: number
  orientation: 'horizontal' | 'vertical' | 'curved'
  fontSize: number
  fontFamily?: string
}
```

#### Technologies:
- **Tesseract.js**: Base OCR functionality
- **Vision Transformer (ViT)**: Enhanced accuracy for stylized fonts
- **Custom Training Data**: Comic-specific font recognition
- **WebAssembly**: High-performance processing in browser

### 2. Translation Engine (`src/core/translation/`)

Multi-provider translation system with intelligent fallback and caching.

#### Supported Providers:
- **Google Translate API**: Primary provider with broad language support
- **DeepL API**: Premium quality for supported languages
- **Custom LLMs**: Context-aware translation for specialized content
- **Offline Models**: Basic translation without internet

#### Features:
- **Smart Fallback**: Automatically switches providers on failure
- **Context Awareness**: Considers comic/manga context for better translations
- **Batch Processing**: Efficient handling of multiple text regions
- **Rate Limiting**: Respects API quotas and user limits

```typescript
interface TranslationEngine {
  translate(text: string, from: Language, to: Language): Promise<Translation>
  translateBatch(texts: string[], from: Language, to: Language): Promise<Translation[]>
  detectLanguage(text: string): Promise<Language>
  getSupportedLanguages(): Language[]
}

interface Translation {
  originalText: string
  translatedText: string
  confidence: number
  provider: TranslationProvider
  alternatives?: string[]
}
```

### 3. Overlay Renderer (`src/core/overlay/`)

Advanced rendering system that seamlessly integrates translations into original images.

#### Rendering Modes:
- **Canvas Overlay**: Direct drawing on HTML5 canvas
- **CSS Injection**: Lightweight overlay using CSS positioning
- **SVG Overlay**: Vector-based overlay for scalable text
- **Side-by-Side**: Comparison view with original and translated

#### Layout Preservation:
- **Bubble Detection**: Automatically identifies speech bubbles and text containers
- **Font Matching**: Attempts to match original font characteristics
- **Size Adaptation**: Scales text to fit available space
- **Flow Control**: Maintains natural reading flow and direction

```typescript
interface OverlayRenderer {
  renderOverlay(image: HTMLImageElement, translations: Translation[], regions: TextRegion[]): Promise<void>
  setRenderMode(mode: RenderMode): void
  customizeAppearance(options: AppearanceOptions): void
  exportTranslatedImage(): Promise<Blob>
}

interface AppearanceOptions {
  fontFamily?: string
  fontSize?: number
  color?: string
  backgroundColor?: string
  opacity?: number
  borderStyle?: BorderStyle
}
```

### 4. Extension Framework (`src/extension/`)

Browser extension components following Manifest V3 specifications.

#### Components:
- **Background Script**: Service worker handling core logic
- **Content Scripts**: Page interaction and DOM manipulation
- **Popup Interface**: User settings and controls
- **Options Page**: Advanced configuration

#### Permissions:
```json
{
  "permissions": [
    "activeTab",
    "storage",
    "scripting",
    "contextMenus"
  ],
  "host_permissions": [
    "https://*/*"
  ]
}
```

### 5. State Management (`src/store/`)

Centralized state management for extension settings and user preferences.

#### Storage Strategy:
- **Chrome Storage API**: Persistent user settings
- **IndexedDB**: Translation cache and history
- **Memory Cache**: Temporary processing data
- **Session Storage**: Per-tab state

```typescript
interface AppState {
  userSettings: UserSettings
  translationCache: Map<string, Translation>
  processingQueue: ProcessingTask[]
  activeTranslations: Map<string, TranslationSession>
}

interface UserSettings {
  defaultLanguage: Language
  autoTranslate: boolean
  preferredProvider: TranslationProvider
  overlaySettings: AppearanceOptions
  rateLimits: RateLimitConfig
}
```

## Performance Optimizations

### 1. Image Processing Pipeline

```mermaid
graph LR
    A[Image Detection] --> B[Pre-processing]
    B --> C[OCR Analysis]
    C --> D[Text Extraction]
    D --> E[Translation]
    E --> F[Overlay Rendering]
    F --> G[Cache Storage]
```

### 2. Caching Strategy

- **L1 Cache**: In-memory translation results (session-based)
- **L2 Cache**: IndexedDB persistent cache (30-day TTL)
- **L3 Cache**: Server-side cache for common translations

### 3. Lazy Loading

- Images processed only when visible in viewport
- Translation requests batched and debounced
- Background processing for large image sets

### 4. Worker Threads

```typescript
// Background OCR processing
const ocrWorker = new Worker('/workers/ocr-worker.js')
ocrWorker.postMessage({
  imageData: canvas.getImageData(0, 0, width, height),
  options: ocrOptions
})
```

## API Integration

### Translation Providers

#### Google Translate API
```typescript
const googleTranslate = new GoogleTranslateAPI({
  apiKey: process.env.GOOGLE_API_KEY,
  rateLimits: {
    requestsPerMinute: 100,
    charactersPerDay: 1000000
  }
})
```

#### DeepL API
```typescript
const deepL = new DeepLAPI({
  apiKey: process.env.DEEPL_API_KEY,
  tier: 'pro', // or 'free'
  rateLimits: {
    requestsPerMinute: 50,
    charactersPerMonth: 500000
  }
})
```

## Security Considerations

### 1. Content Security Policy
```json
{
  "content_security_policy": {
    "extension_pages": "script-src 'self' 'wasm-unsafe-eval'; object-src 'self'"
  }
}
```

### 2. API Key Management
- Keys stored securely using Chrome Storage API
- Environment-specific configuration
- Rate limiting to prevent abuse
- Secure transmission over HTTPS only

### 3. Privacy Protection
- No user data transmitted to servers except for translation
- Local OCR processing when possible
- Opt-in telemetry and analytics
- GDPR compliance for EU users

## Development Workflow

### 1. Build Process
```bash
# Development build with hot reload
npm run dev

# Production build with optimization
npm run build

# Extension packaging
npm run package
```

### 2. Testing Strategy
```typescript
// Unit tests for core modules
describe('OCREngine', () => {
  it('should detect text regions accurately', async () => {
    const engine = new OCREngine()
    const result = await engine.detectText(testImage)
    expect(result).toHaveLength(expectedRegions)
  })
})

// Integration tests for extension
describe('Extension Integration', () => {
  it('should translate manga panel correctly', async () => {
    await loadExtension()
    const result = await translateImage(mangaPanel)
    expect(result.translations).toBeDefined()
  })
})
```

### 3. Debugging Tools
- Chrome DevTools extension debugging
- OCR accuracy visualization
- Translation quality metrics
- Performance profiling

## Browser Compatibility

| Feature | Chrome | Firefox | Edge | Safari |
|---------|--------|---------|------|--------|
| Manifest V3 | ✅ | ✅ | ✅ | ❌ |
| WebAssembly | ✅ | ✅ | ✅ | ✅ |
| Canvas API | ✅ | ✅ | ✅ | ✅ |
| IndexedDB | ✅ | ✅ | ✅ | ✅ |
| Service Workers | ✅ | ✅ | ✅ | ⚠️ |

## Deployment Pipeline

### 1. Automated Testing
```yaml
# GitHub Actions workflow
name: Extension CI/CD
on: [push, pull_request]
jobs:
  test:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v3
      - name: Run tests
        run: npm test
      - name: Build extension
        run: npm run build
```

### 2. Store Submission
- Chrome Web Store automated publishing
- Firefox Add-ons manual review process
- Edge Add-ons automated submission

### 3. Update Mechanism
- Background update checks
- Graceful migration for settings
- Version compatibility management

## Monitoring & Analytics

### 1. Error Tracking
```typescript
// Sentry integration for error monitoring
import * as Sentry from '@sentry/browser'

Sentry.captureException(error, {
  tags: {
    component: 'OCREngine',
    version: chrome.runtime.getManifest().version
  }
})
```

### 2. Performance Metrics
- Translation accuracy rates
- Processing time analytics
- User engagement tracking
- API usage monitoring

### 3. User Feedback
- In-extension feedback forms
- Translation quality ratings
- Feature usage analytics
- Error reporting system