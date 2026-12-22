// Core type definitions for PanelTranslate

export interface BoundingBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface TextRegion {
  id: string;
  text: string;
  boundingBox: BoundingBox;
  confidence: number;
  orientation: 'horizontal' | 'vertical' | 'curved';
  fontSize: number;
  fontFamily?: string;
  backgroundColor?: string;
  textColor?: string;
  language?: string;
}

export interface LayoutInfo {
  regions: TextRegion[];
  readingDirection: 'ltr' | 'rtl' | 'ttb';
  bubbleType: 'speech' | 'thought' | 'narrative' | 'sound_effect';
  layoutComplexity: 'simple' | 'medium' | 'complex';
}

export type Language = string; // ISO 639-1 codes (e.g., 'en', 'ja', 'ko')

export type TranslationProvider =
  'google' | 'deepl' | 'gemini' | 'openai' | 'anthropic' | 'test' | 'custom_llm' | 'offline';

export type EngineMode = 'classic' | 'ai';

/** Where the pixels for a translation request come from. Never raw pixel data:
 *  pixels do not survive chrome message serialization and bloat the channel. */
export type ImageSource = { kind: 'url'; url: string } | { kind: 'dataUrl'; dataUrl: string };

export interface HistoryEntry {
  id: string;
  time: number;
  pageUrl: string;
  imageUrl: string;
  sourceLanguage: string;
  targetLanguage: string;
  provider: TranslationProvider;
  engineMode: EngineMode;
  pairs: Array<{ original: string; translated: string }>;
}

export interface OcrRegionResult {
  regions: TextRegion[];
  width: number;
  height: number;
}

export interface Translation {
  id: string;
  originalText: string;
  translatedText: string;
  confidence: number;
  /**
   * Set when every provider failed for this item. Such a result carries the
   * ORIGINAL text in translatedText to keep the shape intact, so callers must
   * check this before rendering, or they will overlay the source on itself and
   * present a total failure as a success.
   */
  failed?: boolean;
  /** Why it failed, in the provider's words where it gave any. */
  error?: string;
  provider: TranslationProvider;
  alternatives?: string[];
  detectedLanguage?: string;
  processingTime?: number;
}

export interface OCROptions {
  language?: string;
  minConfidence?: number;
  preserveInterwordSpaces?: boolean;
  tesseractOptions?: {
    tessjs_create_hocr?: '0' | '1';
    tessjs_create_tsv?: '0' | '1';
    preserve_interword_spaces?: '0' | '1';
  };
}

export interface TranslationOptions {
  sourceLanguage?: Language;
  targetLanguage: Language;
  provider?: TranslationProvider;
  contextAware?: boolean;
  preserveFormatting?: boolean;
  fallbackProviders?: TranslationProvider[];
  concurrency?: number;
}

export interface RenderOptions {
  mode: 'overlay' | 'side-by-side' | 'replace';
  fontMatching?: boolean;
  opacity?: number;
  backgroundColor?: string;
  textColor?: string;
  /** Overlay text size multiplier chosen by the user (0.6-1.6, 1 = auto fit). */
  fontScale?: number;
}

export interface ProcessingTask {
  id: string;
  type: 'ocr' | 'translation' | 'rendering';
  priority: 'low' | 'normal' | 'high';
  status: 'pending' | 'processing' | 'completed' | 'failed';
  imageData?: ImageData;
  textRegions?: TextRegion[];
  translations?: Translation[];
  options?: OCROptions | TranslationOptions | RenderOptions;
  startTime?: Date;
  endTime?: Date;
  error?: string;
}

export interface TranslationSession {
  sessionId: string;
  tabId: number;
  url: string;
  imageElements: Map<string, HTMLImageElement>;
  translations: Map<string, Translation[]>;
  status: 'active' | 'paused' | 'completed';
  startTime: Date;
  settings: SessionSettings;
}

export interface SessionStats {
  sessionId: string;
  /** Seconds since the session started. */
  duration: number;
  imagesProcessed: number;
  translationsCompleted: number;
  status: TranslationSession['status'];
  url: string;
}

/** What GET_USAGE_STATS returns to the popup. */
export interface UsageSummary {
  sessionsToday: number;
  translationsToday: number;
  /** Images translated today (UTC day), kept in storage so it survives the service worker sleeping. */
  imagesTranslatedToday: number;
  processingQueue: number;
}

export interface SessionSettings {
  autoTranslate: boolean;
  targetLanguage: Language;
  provider: TranslationProvider;
  renderMode: RenderOptions['mode'];
}

export interface UserSettings {
  defaultLanguage: Language;
  preferredProvider: TranslationProvider;
  engineMode: EngineMode;
  geminiModel: string;
  openaiModel: string;
  anthropicModel: string;
  /** Automatically save a PNG of each translated page to Downloads/PanelTranslate. */
  saveTranslatedImages: boolean;
  overlaySettings: RenderOptions;
  rateLimits: RateLimitSettings;
  privacySettings: PrivacySettings;
  autoTranslateSites: string[];
  /** Per-site overrides of the session defaults, keyed by hostname. */
  siteSpecificSettings: Record<string, Partial<SessionSettings>>;
  performance: PerformanceStats;
}

/** ErrorMessage code used when a Settings > Usage Limits limit stops a translation. Not retried. */
export const LIMIT_REACHED_CODE = 'LIMIT_REACHED';

export interface RateLimitSettings {
  dailyLimit: number;
  monthlyLimit: number;
  requestsPerMinute: number;
  charactersPerDay: number;
}

export interface PrivacySettings {
  saveTranslationHistory: boolean;
  shareUsageData: boolean;
  enableTelemetry: boolean;
  /** Reuse the translation of a repeated text. The cache lives in memory only. */
  cacheTranslations: boolean;
}

export interface ExtensionMessage {
  type: string;
  payload?: unknown;
  tabId?: number;
  timestamp?: number;
}

export interface TranslateImageMessage extends ExtensionMessage {
  type: 'TRANSLATE_IMAGE';
  payload: {
    imageId: string;
    source: ImageSource;
    naturalWidth: number;
    naturalHeight: number;
    targetLanguage: Language;
    options: TranslationOptions;
  };
}

export interface TranslationCompleteMessage extends ExtensionMessage {
  type: 'TRANSLATION_COMPLETE';
  payload: {
    sessionId: string;
    imageId: string;
    translations: Translation[];
    regions: TextRegion[];
  };
}

export interface SettingsUpdateMessage extends ExtensionMessage {
  type: 'SETTINGS_UPDATE';
  payload: {
    settings: Partial<UserSettings>;
  };
}

export interface ErrorMessage extends ExtensionMessage {
  type: 'ERROR';
  payload: {
    error: string;
    code: string;
    details?: Record<string, unknown>;
  };
}

export interface ApiKeysRequestMessage extends ExtensionMessage {
  type: 'GET_API_KEYS';
}

/** Every provider that takes a key. Kept in one place so adding one is a single edit. */
export type ApiKeyProvider = 'google' | 'deepl' | 'gemini' | 'openai' | 'anthropic';

export interface ApiKeysSaveMessage extends ExtensionMessage {
  type: 'SAVE_API_KEYS';
  payload: Partial<Record<ApiKeyProvider, string | null>>;
}

export interface ApiKeyTestMessage extends ExtensionMessage {
  type: 'TEST_API_KEY';
  payload: {
    provider: ApiKeyProvider;
    /**
     * Test this value instead of the stored key, so the options page can
     * validate what is typed in the field before it is saved. Never persisted.
     */
    keyOverride?: string;
    /** Look for this model on the key instead of the saved one. Never persisted. */
    modelOverride?: string;
  };
}

export interface TranslateTextsMessage extends ExtensionMessage {
  type: 'TRANSLATE_TEXTS';
  payload: {
    texts: string[];
    sourceLanguage: Language;
    targetLanguage: Language;
  };
}

export interface OffscreenOcrRequest extends ExtensionMessage {
  type: 'OFFSCREEN_OCR';
  payload: {
    source: ImageSource;
    languages: string; // tesseract language string, e.g. 'jpn+eng'
    minConfidence: number;
    langPath?: string;
  };
}

export interface OffscreenComposeRequest extends ExtensionMessage {
  type: 'OFFSCREEN_COMPOSE';
  payload: {
    source: ImageSource;
    regions: TextRegion[];
    translations: Translation[];
    overlay?: RenderOptions;
  };
}

export interface SaveTranslatedImageMessage extends ExtensionMessage {
  type: 'SAVE_TRANSLATED_IMAGE';
  payload: {
    source: ImageSource;
    regions: TextRegion[];
    translations: Translation[];
    pageUrl?: string;
  };
}

export interface CacheEntry<T> {
  key: string;
  value: T;
  timestamp: number;
  ttl: number; // time to live in milliseconds
  size?: number; // for memory management
}

export interface ProcessingMetrics {
  ocrAccuracy: number;
  translationTime: number;
  renderingTime: number;
  totalProcessingTime: number;
  memoryUsage: number;
  cacheHitRate: number;
}

export interface PerformanceStats {
  session: ProcessingMetrics;
  overall: ProcessingMetrics;
  lastUpdated: Date;
}

// Event types for the extension
export type ExtensionEventType =
  | 'TRANSLATE_IMAGE'
  | 'TRANSLATION_COMPLETE'
  | 'SETTINGS_UPDATE'
  | 'ERROR'
  | 'GET_API_KEYS'
  | 'SAVE_API_KEYS'
  | 'TEST_API_KEY'
  | 'SESSION_START'
  | 'SESSION_END'
  | 'OCR_COMPLETE'
  | 'OVERLAY_RENDERED'
  | 'CACHE_UPDATED';

// API Response types
export interface APIResponse<T = unknown> {
  success: boolean;
  data?: T;
  error?: {
    code: string;
    message: string;
    details?: unknown;
  };
  meta?: {
    requestId: string;
    timestamp: number;
    processingTime: number;
  };
}

export interface TranslationAPIResponse extends APIResponse<Translation[]> {
  data: Translation[];
}

export interface LanguageDetectionResponse extends APIResponse<Language> {
  data: Language;
  confidence: number;
}

export interface UsageStatsResponse extends APIResponse {
  data: {
    currentPeriod: {
      imagesTranslated: number;
      charactersTranslated: number;
      apiCalls: number;
    };
    limits: RateLimitSettings;
    remaining: {
      images: number;
      characters: number;
      apiCallsToday: number;
    };
  };
}
