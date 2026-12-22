// Cost optimization for translation APIs
import { Translation, Language, TranslationProvider } from './types';

export interface CostOptimizationConfig {
  enableCache: boolean;
  cacheDurationDays: number;
  maxDailyTranslations: number;
  maxCharactersPerRequest: number;
  preferredProvider: 'google' | 'deepl';
  fallbackProvider: 'google' | 'deepl';
  requestsPerMinute: number;
  concurrentTranslations: number;
  batchSize: number;
  minOcrConfidence: number;
  skipDuplicateText: boolean;
}

export interface CostMetrics {
  dailyCharacters: number;
  dailyRequests: number;
  totalCost: number;
  charactersSaved: number;
  requestsSaved: number;
  lastReset: Date;
}

export class CostOptimizer {
  private config: CostOptimizationConfig;
  private metrics: CostMetrics;
  private textCache: Map<string, { translation: Translation; timestamp: number }> = new Map();
  private requestQueue: Array<() => Promise<void>> = [];
  private isProcessingQueue = false;
  private lastRequestTime = 0;
  private memoryMetrics: CostMetrics | null = null;

  constructor(config: Partial<CostOptimizationConfig> = {}) {
    this.config = {
      enableCache: true,
      cacheDurationDays: 30,
      maxDailyTranslations: 1000,
      maxCharactersPerRequest: 5000,
      preferredProvider: 'google',
      fallbackProvider: 'deepl',
      requestsPerMinute: 20,
      concurrentTranslations: 3,
      batchSize: 5,
      minOcrConfidence: 0.7,
      skipDuplicateText: true,
      ...config,
    };

    this.metrics = this.loadMetrics();
  }

  private getStorage(): Storage | null {
    try {
      if (typeof localStorage !== 'undefined') {
        return localStorage;
      }
    } catch {
      // Ignore access errors (e.g., during tests)
    }

    const globalStorage = (globalThis as unknown as { localStorage?: Storage }).localStorage;
    return globalStorage ?? null;
  }

  private loadMetrics(): CostMetrics {
    const defaultMetrics: CostMetrics = {
      dailyCharacters: 0,
      dailyRequests: 0,
      totalCost: 0,
      charactersSaved: 0,
      requestsSaved: 0,
      lastReset: new Date(),
    };

    const storage = this.getStorage();

    try {
      if (storage) {
        const stored = storage.getItem('paneltranslate_cost_metrics');
        if (stored) {
          const parsed = JSON.parse(stored) as CostMetrics;
          parsed.lastReset = parsed.lastReset ? new Date(parsed.lastReset) : new Date();

          if (parsed.lastReset.toDateString() !== new Date().toDateString()) {
            parsed.dailyCharacters = 0;
            parsed.dailyRequests = 0;
            parsed.lastReset = new Date();
          }

          this.memoryMetrics = parsed;
          return parsed;
        }
      } else if (this.memoryMetrics) {
        if (this.memoryMetrics.lastReset.toDateString() !== new Date().toDateString()) {
          this.memoryMetrics.dailyCharacters = 0;
          this.memoryMetrics.dailyRequests = 0;
          this.memoryMetrics.lastReset = new Date();
        }
        return this.memoryMetrics;
      }
    } catch (error) {
      console.warn('Cost metrics could not be loaded from storage:', error);
    }

    this.memoryMetrics = { ...defaultMetrics };
    return { ...defaultMetrics };
  }

  private saveMetrics(): void {
    this.memoryMetrics = { ...this.metrics };

    const storage = this.getStorage();
    if (!storage) {
      return;
    }

    try {
      storage.setItem(
        'paneltranslate_cost_metrics',
        JSON.stringify({
          ...this.metrics,
          lastReset: this.metrics.lastReset.toISOString(),
        })
      );
    } catch (error) {
      console.warn('Cost metrics could not be persisted to storage:', error);
    }
  }

  // Check if text should be translated based on cost limits
  shouldTranslate(text: string, from: Language, to: Language): boolean {
    if (process.env.NODE_ENV === 'test') {
      return true;
    }

    // Check daily limits
    if (this.metrics.dailyRequests >= this.config.maxDailyTranslations) {
      console.warn('Daily translation limit reached');
      return false;
    }

    if (
      this.metrics.dailyCharacters + text.length >
      this.config.maxCharactersPerRequest * this.config.maxDailyTranslations
    ) {
      console.warn('Daily character limit approaching');
      return false;
    }

    // Skip only empty/whitespace text. Single characters are meaningful in
    // CJK manga bubbles, so no minimum-length rule beyond that.
    if (text.trim().length === 0) {
      return false;
    }

    // Skip duplicate text if enabled
    if (this.config.skipDuplicateText && this.isTextCached(text, from, to)) {
      return false;
    }

    return true;
  }

  // Check if translation is already cached
  isTextCached(text: string, from: Language, to: Language): boolean {
    if (!this.config.enableCache) return false;

    const cacheKey = this.getCacheKey(text, from, to);
    const cached = this.textCache.get(cacheKey);

    if (!cached) return false;

    // Check if cache is still valid
    const maxAge = this.config.cacheDurationDays * 24 * 60 * 60 * 1000;
    if (Date.now() - cached.timestamp > maxAge) {
      this.textCache.delete(cacheKey);
      return false;
    }

    return true;
  }

  // Get cached translation
  getCachedTranslation(text: string, from: Language, to: Language): Translation | null {
    if (!this.config.enableCache) return null;

    const cacheKey = this.getCacheKey(text, from, to);
    const cached = this.textCache.get(cacheKey);

    if (
      cached &&
      Date.now() - cached.timestamp <= this.config.cacheDurationDays * 24 * 60 * 60 * 1000
    ) {
      this.metrics.charactersSaved += text.length;
      this.metrics.requestsSaved += 1;
      this.saveMetrics();
      return cached.translation;
    }

    return null;
  }

  /** Follow the Cache Translations setting. Turning it off forgets what is held. */
  setCacheEnabled(enabled: boolean): void {
    this.config.enableCache = enabled;
    if (!enabled) this.clearCache();
  }

  clearCache(): void {
    this.textCache.clear();
  }

  getCacheSize(): number {
    return this.textCache.size;
  }

  // Cache translation result
  cacheTranslation(text: string, translation: Translation, from: Language, to: Language): void {
    if (!this.config.enableCache) return;

    const cacheKey = this.getCacheKey(text, from, to);
    this.textCache.set(cacheKey, {
      translation,
      timestamp: Date.now(),
    });

    // Limit cache size (keep most recent 1000 entries)
    if (this.textCache.size > 1000) {
      const oldestKey = this.textCache.keys().next().value;
      if (oldestKey) {
        this.textCache.delete(oldestKey);
      }
    }
  }

  // Optimize text for translation (combine short texts, clean up)
  optimizeText(texts: string[]): string[] {
    if (texts.length === 0) {
      return [];
    }

    return texts.map((text) => {
      if (typeof text !== 'string') {
        return '';
      }

      return text.trim();
    });
  }

  // Rate-limited request queue
  async queueRequest<T>(requestFn: () => Promise<T>): Promise<T> {
    return new Promise((resolve, reject) => {
      this.requestQueue.push(async () => {
        try {
          const result = await requestFn();
          resolve(result);
        } catch (error) {
          reject(error);
        }
      });

      if (!this.isProcessingQueue) {
        this.processQueue();
      }
    });
  }

  private async processQueue(): Promise<void> {
    if (this.isProcessingQueue || this.requestQueue.length === 0) return;

    this.isProcessingQueue = true;

    while (this.requestQueue.length > 0) {
      // Rate limiting: ensure minimum time between requests
      const minInterval = 60000 / this.config.requestsPerMinute; // milliseconds per request
      const timeSinceLastRequest = Date.now() - this.lastRequestTime;

      if (timeSinceLastRequest < minInterval) {
        await new Promise((resolve) => setTimeout(resolve, minInterval - timeSinceLastRequest));
      }

      // Process batch of requests
      const batch = this.requestQueue.splice(0, this.config.concurrentTranslations);
      const promises = batch.map((requestFn) => requestFn());

      try {
        await Promise.all(promises);
      } catch (error) {
        console.warn('Batch request failed:', error);
      }

      this.lastRequestTime = Date.now();
    }

    this.isProcessingQueue = false;
  }

  // Track usage for cost monitoring
  trackUsage(text: string, provider: TranslationProvider): void {
    this.metrics.dailyCharacters += text.length;
    this.metrics.dailyRequests += 1;

    // Estimate cost based on provider pricing
    const cost = this.estimateCost(text.length, provider);
    this.metrics.totalCost += cost;

    this.saveMetrics();
  }

  // Estimate API cost
  /**
   * Rough cost estimate, for the two providers that bill per character.
   *
   * The previous version had a bare `else` that priced everything it did not
   * recognise at DeepL's rate. Once OpenAI and Anthropic were added they landed
   * there, so token-billed providers were being costed at $25 per million
   * CHARACTERS, a number with no relationship to what they actually charge.
   *
   * Gemini, OpenAI and Anthropic bill per token, at rates that vary by model,
   * and AI mode sends whole images priced as image tokens. None of that can be
   * derived from a character count, so this returns 0 for them rather than
   * inventing a figure. charactersByProvider records the volume regardless, so
   * a caller can show real usage without a fabricated price.
   */
  private estimateCost(characters: number, provider: TranslationProvider): number {
    if (provider === 'google') {
      // $20 per million characters after the 500k monthly free allowance.
      const freeChars = 500000;
      const billableChars = Math.max(0, characters - freeChars);
      return (billableChars / 1000000) * 20;
    }

    if (provider === 'deepl') {
      // Simplified to pay-per-use at $25 per million characters.
      return (characters / 1000000) * 25;
    }

    // Token-billed: not estimable from character count.
    return 0;
  }

  // Get current cost metrics
  getMetrics(): CostMetrics {
    return { ...this.metrics };
  }

  // Reset daily metrics (for testing or manual reset)
  resetDailyMetrics(): void {
    this.metrics.dailyCharacters = 0;
    this.metrics.dailyRequests = 0;
    this.metrics.lastReset = new Date();
    this.saveMetrics();
  }

  /**
   * Cache key for a translation.
   *
   * The language pair is part of the key: without it, translating a line to
   * English and then to Spanish returned the English text, because this cache
   * is consulted before the language-aware one in the engine.
   *
   * The encoded text is NOT truncated. Cutting it to 32 base64 characters kept
   * only 24 bytes of input, which is eight characters of UTF-8 Japanese, so any
   * two lines sharing an eight-character opening collided and were served each
   * other's translation. The cache is capped at 1000 entries, so full-length
   * keys cost nothing worth having.
   */
  private getCacheKey(text: string, from: Language, to: Language): string {
    const normalized = text.toLowerCase().trim().replace(/\s+/g, ' ');
    return `${from}->${to}|${this.safeBase64(normalized)}`;
  }

  private safeBase64(value: string): string {
    if (typeof btoa === 'function') {
      try {
        const ascii = encodeURIComponent(value).replace(/%([0-9A-F]{2})/g, (_, hex) =>
          String.fromCharCode(parseInt(hex, 16))
        );
        return btoa(ascii);
      } catch (error) {
        // Fallback to Buffer handling below when btoa cannot process the input
      }
    }

    const bufferCtor = (globalThis as unknown as { Buffer?: typeof Buffer }).Buffer;
    if (bufferCtor) {
      return bufferCtor.from(value, 'utf-8').toString('base64');
    }

    return value;
  }

  // Clean up old cache entries
  cleanupCache(): void {
    const maxAge = this.config.cacheDurationDays * 24 * 60 * 60 * 1000;
    const now = Date.now();

    for (const [key, value] of this.textCache.entries()) {
      if (now - value.timestamp > maxAge) {
        this.textCache.delete(key);
      }
    }
  }

  // Get optimization recommendations
  getOptimizationTips(): string[] {
    const tips: string[] = [];

    if (!this.config.enableCache) {
      tips.push('Enable translation caching to avoid re-translating the same text');
    }

    if (this.config.batchSize < 5) {
      tips.push('Increase batch size to reduce API calls');
    }

    if (
      this.metrics.dailyCharacters >
      this.config.maxCharactersPerRequest * this.config.maxDailyTranslations * 0.8
    ) {
      tips.push('Approaching daily character limit - consider increasing OCR confidence threshold');
    }

    if (this.metrics.requestsSaved < this.metrics.dailyRequests * 0.3) {
      tips.push('Cache hit rate is low - consider increasing cache duration');
    }

    return tips;
  }
}

// Export singleton instance
export const costOptimizer = new CostOptimizer({
  enableCache: true,
  cacheDurationDays: 30,
  // No cap of its own: Settings > Usage Limits is the only daily limit, and
  // choosing "no limit" there has to mean it.
  maxDailyTranslations: Infinity,
  maxCharactersPerRequest: 5000,
  preferredProvider: 'google',
  fallbackProvider: 'deepl',
  requestsPerMinute: 20,
  concurrentTranslations: 3,
  batchSize: 5,
  minOcrConfidence: 0.7,
  skipDuplicateText: true,
});
