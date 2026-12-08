# PanelTranslate Architecture Documentation

> **Early design document.** It describes plans, not the extension as built. There is no hosted
> PanelTranslate API or `paneltranslate.com` service: the extension reads text with OCR on your computer
> and calls the translation or AI provider you choose directly, with your own key. For how it works
> today, see the [README](../README.md) and [BUILD.md](../BUILD.md).

## System Overview

PanelTranslate is designed as a distributed system with multiple components working together to provide seamless image translation capabilities. The architecture follows microservices principles with clear separation of concerns between OCR, translation, rendering, and user interface components.

## Architecture Diagram

```mermaid
graph TB
    subgraph "Browser Extension"
        UI[Popup UI]
        CS[Content Scripts]
        BG[Background Service Worker]
        
        UI --> BG
        CS --> BG
        BG --> CS
    end
    
    subgraph "Core Engine"
        OCR[OCR Engine]
        TRANS[Translation Engine]
        RENDER[Overlay Renderer]
        CACHE[Cache Manager]
        
        OCR --> TRANS
        TRANS --> RENDER
        OCR --> CACHE
        TRANS --> CACHE
    end
    
    subgraph "External APIs"
        GAPI[Google Translate API]
        DAPI[DeepL API]
        TESS[Tesseract.js]
        
        TRANS --> GAPI
        TRANS --> DAPI
        OCR --> TESS
    end
    
    subgraph "Storage"
        CHROME[Chrome Storage]
        IDB[IndexedDB]
        MEMORY[Memory Cache]
        
        BG --> CHROME
        CACHE --> IDB
        CACHE --> MEMORY
    end
    
    subgraph "Web Interface"
        WEB[Web Dashboard]
        API[Public API]
        DB[Database]
        
        WEB --> API
        API --> DB
    end
    
    BG --> OCR
    BG --> TRANS
    BG --> RENDER
    BG --> API
```

## Component Architecture

### 1. Browser Extension Layer

#### Extension Manifest Structure
```json
{
  "manifest_version": 3,
  "name": "PanelTranslate",
  "version": "1.0.0",
  "permissions": [
    "activeTab",
    "storage",
    "scripting",
    "contextMenus"
  ],
  "background": {
    "service_worker": "background.js"
  },
  "content_scripts": [{
    "matches": ["<all_urls>"],
    "js": ["content.js"]
  }],
  "action": {
    "default_popup": "popup.html"
  }
}
```

#### Component Responsibilities

**Background Service Worker (`src/extension/background/`)**
- Extension lifecycle management
- Message passing coordination
- API communication
- Storage management
- Context menu registration

**Content Scripts (`src/extension/content/`)**
- DOM manipulation and image detection
- Overlay rendering and positioning
- User interaction handling
- Page-specific adaptation

**Popup Interface (`src/extension/popup/`)**
- User settings and preferences
- Manual translation triggers
- Usage statistics display
- Account management

### 2. Core Processing Engine

#### OCR Engine Architecture

```typescript
// OCR Engine Component Structure
interface OCREngine {
  // Text detection pipeline
  detectText(imageData: ImageData): Promise<TextRegion[]>
  
  // Language detection
  detectLanguage(text: string): Promise<Language>
  
  // Layout analysis
  analyzeLayout(regions: TextRegion[]): LayoutInfo
  
  // Preprocessing pipeline
  preprocessImage(imageData: ImageData): ImageData
}

class OCREngineImpl implements OCREngine {
  private tesseractWorker: Tesseract.Worker
  private visionTransformer: VisionTransformer
  private preprocessor: ImagePreprocessor
  
  async detectText(imageData: ImageData): Promise<TextRegion[]> {
    // 1. Preprocess image for better OCR accuracy
    const processed = this.preprocessor.enhance(imageData)
    
    // 2. Run Tesseract OCR
    const tesseractResult = await this.tesseractWorker.recognize(processed)
    
    // 3. Run Vision Transformer for stylized text
    const vitResult = await this.visionTransformer.detect(processed)
    
    // 4. Combine and validate results
    return this.combineResults(tesseractResult, vitResult)
  }
}
```

#### Translation Engine Architecture

```typescript
interface TranslationEngine {
  translate(text: string, from: Language, to: Language): Promise<Translation>
  translateBatch(texts: string[], from: Language, to: Language): Promise<Translation[]>
  detectLanguage(text: string): Promise<Language>
}

class TranslationEngineImpl implements TranslationEngine {
  private providers: TranslationProvider[]
  private fallbackChain: ProviderChain
  private rateLimiter: RateLimiter
  
  async translate(text: string, from: Language, to: Language): Promise<Translation> {
    // 1. Check cache first
    const cached = await this.cache.get(text, from, to)
    if (cached) return cached
    
    // 2. Try providers in order of preference
    for (const provider of this.providers) {
      try {
        const result = await provider.translate(text, from, to)
        await this.cache.set(text, from, to, result)
        return result
      } catch (error) {
        // Continue to next provider
        continue
      }
    }
    
    throw new Error('All translation providers failed')
  }
}
```

#### Overlay Renderer Architecture

```typescript
interface OverlayRenderer {
  renderOverlay(
    image: HTMLImageElement, 
    translations: Translation[], 
    regions: TextRegion[]
  ): Promise<void>
  
  setRenderMode(mode: RenderMode): void
  exportTranslatedImage(): Promise<Blob>
}

class CanvasOverlayRenderer implements OverlayRenderer {
  private canvas: HTMLCanvasElement
  private context: CanvasRenderingContext2D
  private fontMatcher: FontMatcher
  
  async renderOverlay(
    image: HTMLImageElement,
    translations: Translation[],
    regions: TextRegion[]
  ): Promise<void> {
    // 1. Set up canvas with image
    this.setupCanvas(image)
    
    // 2. For each text region
    for (let i = 0; i < regions.length; i++) {
      const region = regions[i]
      const translation = translations[i]
      
      // 3. Clear original text area
      this.clearTextArea(region.boundingBox)
      
      // 4. Render translated text with matching style
      await this.renderTranslatedText(translation, region)
    }
  }
  
  private async renderTranslatedText(
    translation: Translation, 
    region: TextRegion
  ): Promise<void> {
    // Font matching algorithm
    const font = await this.fontMatcher.matchFont(region)
    this.context.font = font
    
    // Text fitting algorithm
    const fittedText = this.fitTextToRegion(translation.translatedText, region)
    
    // Render with proper styling
    this.context.fillStyle = region.textColor || '#000000'
    this.context.fillText(fittedText, region.boundingBox.x, region.boundingBox.y)
  }
}
```

### 3. State Management Architecture

#### Application State Structure

```typescript
interface AppState {
  // User preferences
  userSettings: UserSettings
  
  // Active translation sessions
  activeSessions: Map<string, TranslationSession>
  
  // Translation cache
  translationCache: LRUCache<string, Translation>
  
  // Processing queue
  processingQueue: ProcessingQueue
  
  // Extension state
  extensionState: ExtensionState
}

interface UserSettings {
  defaultLanguage: Language
  autoTranslateEnabled: boolean
  preferredProvider: TranslationProvider
  overlaySettings: OverlaySettings
  rateLimits: RateLimitSettings
  privacySettings: PrivacySettings
}

interface TranslationSession {
  sessionId: string
  tabId: number
  imageElements: Map<string, HTMLImageElement>
  translations: Map<string, Translation[]>
  status: SessionStatus
  startTime: Date
}
```

#### State Management Implementation

```typescript
class StateManager {
  private state: AppState
  private eventEmitter: EventEmitter
  private persistenceLayer: PersistenceLayer
  
  constructor() {
    this.state = this.initializeState()
    this.setupPersistence()
  }
  
  // State updates with immutability
  updateUserSettings(settings: Partial<UserSettings>): void {
    this.state = {
      ...this.state,
      userSettings: {
        ...this.state.userSettings,
        ...settings
      }
    }
    
    this.eventEmitter.emit('stateChanged', this.state)
    this.persistenceLayer.save(this.state)
  }
  
  // Session management
  createTranslationSession(tabId: number): string {
    const sessionId = this.generateSessionId()
    const session: TranslationSession = {
      sessionId,
      tabId,
      imageElements: new Map(),
      translations: new Map(),
      status: 'active',
      startTime: new Date()
    }
    
    this.state.activeSessions.set(sessionId, session)
    return sessionId
  }
}
```

### 4. Communication Architecture

#### Message Passing System

```typescript
// Message types for inter-component communication
type Message = 
  | TranslateImageMessage
  | TranslationCompleteMessage
  | SettingsUpdateMessage
  | ErrorMessage

interface TranslateImageMessage {
  type: 'TRANSLATE_IMAGE'
  payload: {
    imageData: ImageData
    targetLanguage: Language
    options: TranslationOptions
  }
}

// Message router
class MessageRouter {
  private handlers: Map<string, MessageHandler[]>
  
  register(messageType: string, handler: MessageHandler): void {
    if (!this.handlers.has(messageType)) {
      this.handlers.set(messageType, [])
    }
    this.handlers.get(messageType)!.push(handler)
  }
  
  async route(message: Message): Promise<any> {
    const handlers = this.handlers.get(message.type) || []
    
    // Execute handlers in parallel where possible
    const results = await Promise.allSettled(
      handlers.map(handler => handler(message))
    )
    
    return this.combineResults(results)
  }
}
```

#### Extension Communication Flow

```mermaid
sequenceDiagram
    participant User
    participant ContentScript
    participant Background
    participant OCREngine
    participant TranslationAPI
    participant OverlayRenderer
    
    User->>ContentScript: Right-click image
    ContentScript->>Background: TRANSLATE_IMAGE message
    Background->>OCREngine: Extract text from image
    OCREngine-->>Background: Text regions detected
    Background->>TranslationAPI: Translate text
    TranslationAPI-->>Background: Translations received
    Background->>ContentScript: TRANSLATION_COMPLETE message
    ContentScript->>OverlayRenderer: Render overlay
    OverlayRenderer-->>User: Translated image displayed
```

### 5. Performance Architecture

#### Caching Strategy

```typescript
// Multi-tier caching system
class CacheManager {
  private l1Cache: MemoryCache     // Fast, session-scoped
  private l2Cache: IndexedDBCache  // Persistent, user-scoped
  private l3Cache: ServerCache     // Shared, global
  
  async get(key: string): Promise<any> {
    // Try L1 first (fastest)
    let value = await this.l1Cache.get(key)
    if (value) return value
    
    // Try L2 (persistent)
    value = await this.l2Cache.get(key)
    if (value) {
      this.l1Cache.set(key, value) // Promote to L1
      return value
    }
    
    // Try L3 (shared)
    value = await this.l3Cache.get(key)
    if (value) {
      this.l2Cache.set(key, value) // Promote to L2
      this.l1Cache.set(key, value) // Promote to L1
      return value
    }
    
    return null
  }
}
```

#### Processing Pipeline Optimization

```typescript
// Batch processing with worker pools
class ProcessingPipeline {
  private ocrWorkerPool: WorkerPool
  private translationQueue: Queue<TranslationTask>
  private renderingScheduler: Scheduler
  
  async processImages(images: HTMLImageElement[]): Promise<void> {
    // 1. Batch OCR processing
    const ocrPromises = images.map(image => 
      this.ocrWorkerPool.submit(new OCRTask(image))
    )
    
    // 2. Process OCR results as they complete
    for await (const ocrResult of this.ocrPromises) {
      this.translationQueue.enqueue(new TranslationTask(ocrResult))
    }
    
    // 3. Schedule rendering when translations complete
    this.translationQueue.onComplete((translation) => {
      this.renderingScheduler.schedule(new RenderingTask(translation))
    })
  }
}
```

### 6. Security Architecture

#### Content Security Policy

```json
{
  "content_security_policy": {
    "extension_pages": "script-src 'self' 'wasm-unsafe-eval'; object-src 'self'; img-src 'self' data: https:; connect-src 'self' https://api.paneltranslate.com https://translate.googleapis.com https://api-free.deepl.com"
  }
}
```

#### API Security

```typescript
// Secure API communication
class SecureAPIClient {
  private apiKey: string
  private rateLimiter: RateLimiter
  private encryptionService: EncryptionService
  
  async makeRequest(endpoint: string, data: any): Promise<any> {
    // Rate limiting
    await this.rateLimiter.checkLimit()
    
    // Encrypt sensitive data
    const encryptedData = await this.encryptionService.encrypt(data)
    
    // Add authentication headers
    const headers = {
      'Authorization': `Bearer ${this.apiKey}`,
      'Content-Type': 'application/json',
      'X-Request-ID': this.generateRequestId()
    }
    
    return fetch(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify(encryptedData)
    })
  }
}
```

#### Privacy Protection

```typescript
// Privacy-first data handling
class PrivacyManager {
  private dataRetentionPolicy: DataRetentionPolicy
  private consentManager: ConsentManager
  
  async processUserData(data: UserData): Promise<ProcessedData> {
    // Check user consent
    if (!await this.consentManager.hasConsent('data_processing')) {
      throw new Error('User consent required')
    }
    
    // Apply data minimization
    const minimizedData = this.minimizeData(data)
    
    // Set retention period
    this.dataRetentionPolicy.setRetention(minimizedData, '30_days')
    
    return this.processData(minimizedData)
  }
}
```

### 7. Scalability Architecture

#### Horizontal Scaling Strategy

```typescript
// Load balancing for translation services
class LoadBalancer {
  private providers: TranslationProvider[]
  private healthChecker: HealthChecker
  private metrics: MetricsCollector
  
  async selectProvider(): Promise<TranslationProvider> {
    // Filter healthy providers
    const healthyProviders = await this.healthChecker.getHealthyProviders()
    
    // Select based on current load and response time
    const metrics = await this.metrics.getCurrentMetrics()
    
    return this.selectOptimalProvider(healthyProviders, metrics)
  }
}
```

#### Resource Management

```typescript
// Adaptive resource allocation
class ResourceManager {
  private cpuMonitor: CPUMonitor
  private memoryMonitor: MemoryMonitor
  private adaptiveScheduler: AdaptiveScheduler
  
  async allocateResources(task: ProcessingTask): Promise<ResourceAllocation> {
    const currentLoad = {
      cpu: await this.cpuMonitor.getCurrentUsage(),
      memory: await this.memoryMonitor.getCurrentUsage()
    }
    
    // Adjust processing parameters based on current load
    return this.adaptiveScheduler.allocate(task, currentLoad)
  }
}
```

## Deployment Architecture

### Extension Distribution

```mermaid
graph LR
    DEV[Development] --> TEST[Testing]
    TEST --> STAGE[Staging]
    STAGE --> CHROME[Chrome Web Store]
    STAGE --> FIREFOX[Firefox Add-ons]
    STAGE --> EDGE[Edge Add-ons]
    
    subgraph "CI/CD Pipeline"
        BUILD[Build]
        LINT[Lint]
        TEST_AUTO[Automated Tests]
        PACKAGE[Package]
        
        BUILD --> LINT
        LINT --> TEST_AUTO
        TEST_AUTO --> PACKAGE
    end
```

### Infrastructure Components

```yaml
# Docker Compose for development
version: '3.8'
services:
  api-server:
    build: ./api
    ports:
      - "3000:3000"
    environment:
      - NODE_ENV=development
      - REDIS_URL=redis://redis:6379
    
  redis:
    image: redis:alpine
    ports:
      - "6379:6379"
    
  postgres:
    image: postgres:14
    environment:
      - POSTGRES_DB=paneltranslate
      - POSTGRES_USER=dev
      - POSTGRES_PASSWORD=dev
    
  nginx:
    image: nginx:alpine
    ports:
      - "80:80"
    volumes:
      - ./nginx.conf:/etc/nginx/nginx.conf
```

## Quality Assurance Architecture

### Testing Strategy

```typescript
// Test architecture
interface TestSuite {
  unitTests: UnitTestRunner
  integrationTests: IntegrationTestRunner
  e2eTests: E2ETestRunner
  performanceTests: PerformanceTestRunner
}

// Test automation
class TestRunner {
  async runFullSuite(): Promise<TestResults> {
    const results = await Promise.all([
      this.runUnitTests(),
      this.runIntegrationTests(),
      this.runE2ETests(),
      this.runPerformanceTests()
    ])
    
    return this.aggregateResults(results)
  }
}
```

### Monitoring and Observability

```typescript
// Application monitoring
class MonitoringSystem {
  private errorTracker: ErrorTracker
  private performanceMonitor: PerformanceMonitor
  private userAnalytics: UserAnalytics
  
  setupMonitoring(): void {
    // Error tracking
    this.errorTracker.initialize({
      dsn: process.env.SENTRY_DSN,
      environment: process.env.NODE_ENV
    })
    
    // Performance monitoring
    this.performanceMonitor.track([
      'translation_time',
      'ocr_accuracy',
      'render_performance'
    ])
    
    // User analytics (privacy-compliant)
    this.userAnalytics.track([
      'feature_usage',
      'error_rates',
      'performance_metrics'
    ])
  }
}
```

This architecture provides a solid foundation for PanelTranslate's growth while maintaining performance, security, and scalability requirements.