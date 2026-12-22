import { Translation, TranslationOptions, Language, TranslationProvider } from '../types';
import { costOptimizer } from '../cost-optimizer';

export interface TranslationEngine {
  translate(
    text: string,
    from: Language,
    to: Language,
    options?: TranslationOptions
  ): Promise<Translation>;
  translateBatch(
    texts: string[],
    from: Language,
    to: Language,
    options?: TranslationOptions
  ): Promise<Translation[]>;
  detectLanguage(text: string): Promise<Language>;
  getSupportedLanguages(): Language[];
  setProvider(provider: TranslationProvider): void;
  addProvider(provider: TranslationProvider, instance: TranslationProviderInterface): void;
  removeProvider(provider: TranslationProvider): void;
  hasProvider(provider: TranslationProvider): boolean;
  listProviders(): TranslationProvider[];
  clearProviders(): void;
  clearCache(): void;
  setCacheEnabled(enabled: boolean): void;
}

export interface TranslationProviderInterface {
  translate(text: string, from: Language, to: Language): Promise<Translation>;
  detectLanguage(text: string): Promise<Language>;
  getSupportedLanguages(): Language[];
  isAvailable(): Promise<boolean>;
  getRateLimit(): RateLimitInfo;
}

interface RateLimitInfo {
  requestsPerMinute: number;
  charactersPerDay: number;
  currentUsage: {
    requests: number;
    characters: number;
  };
  resetTime: Date;
}

/**
 * Fetch with automatic retry on transient failures: network errors (fetch
 * TypeError) and 429/5xx responses. One retry with a short backoff covers the
 * flaky-wifi and momentary-throttle cases without hammering providers.
 */
export async function fetchWithRetry(
  input: RequestInfo | URL,
  init?: RequestInit,
  retries = 1,
  backoffMs = 400
): Promise<Response> {
  let lastError: unknown;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const response = await fetch(input, init);
      if ((response.status === 429 || response.status >= 500) && attempt < retries) {
        await new Promise((resolve) => setTimeout(resolve, backoffMs * (attempt + 1)));
        continue;
      }
      return response;
    } catch (error) {
      lastError = error;
      if (attempt < retries) {
        await new Promise((resolve) => setTimeout(resolve, backoffMs * (attempt + 1)));
        continue;
      }
    }
  }
  throw lastError instanceof Error ? lastError : new Error('Network request failed');
}

export class GoogleTranslateProvider implements TranslationProviderInterface {
  private apiKey: string;
  private baseURL = 'https://translation.googleapis.com/language/translate/v2';
  private detectURL = 'https://translation.googleapis.com/language/translate/v2/detect';
  private rateLimit: RateLimitInfo;
  private availabilityChecked = false;
  private cachedAvailability = true;

  constructor(apiKey: string, baseURL?: string) {
    this.apiKey = apiKey;
    if (baseURL) {
      // Test/self-hosted-proxy override; same API shape as Google's endpoint.
      this.baseURL = baseURL.replace(/\/$/, '');
      this.detectURL = `${this.baseURL}/detect`;
    }
    this.rateLimit = {
      requestsPerMinute: 100,
      charactersPerDay: 1_000_000,
      currentUsage: { requests: 0, characters: 0 },
      resetTime: new Date(Date.now() + 24 * 60 * 60 * 1000),
    };
  }

  async translate(text: string, from: Language, to: Language): Promise<Translation> {
    try {
      const startTime = Date.now();

      const response = await fetchWithRetry(`${this.baseURL}?key=${this.apiKey}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          q: text,
          source: from === 'auto' ? undefined : from,
          target: to,
          format: 'text',
        }),
      });

      if (!response.ok) {
        throw new Error(`Google Translate API error: ${response.status}`);
      }

      const data = await response.json();
      const translationData = data?.data?.translations?.[0];
      if (!translationData) {
        throw new Error('Google Translate response malformed');
      }

      this.updateRateLimit(text.length, 1);

      return {
        id: `google_${Date.now()}`,
        originalText: text,
        translatedText: translationData.translatedText,
        confidence: 0.95,
        provider: 'google',
        detectedLanguage: translationData.detectedSourceLanguage || from,
        processingTime: Date.now() - startTime,
      };
    } catch (error) {
      console.error('Google Translate error:', error);
      throw new Error(
        `Translation failed: ${error instanceof Error ? error.message : 'Unknown error'}`
      );
    }
  }

  async detectLanguage(text: string): Promise<Language> {
    try {
      const response = await fetchWithRetry(`${this.detectURL}?key=${this.apiKey}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ q: text }),
      });

      if (!response.ok) {
        throw new Error(`Language detection error: ${response.status}`);
      }

      const data = await response.json();
      const detection = data?.data?.detections?.[0]?.[0];
      return detection?.language ?? 'auto';
    } catch (error) {
      console.error('Language detection error:', error);
      return 'auto';
    }
  }

  getSupportedLanguages(): Language[] {
    return [
      'af',
      'sq',
      'am',
      'ar',
      'hy',
      'az',
      'eu',
      'be',
      'bn',
      'bs',
      'bg',
      'ca',
      'ceb',
      'ny',
      'zh-cn',
      'zh-tw',
      'co',
      'hr',
      'cs',
      'da',
      'nl',
      'en',
      'eo',
      'et',
      'tl',
      'fi',
      'fr',
      'fy',
      'gl',
      'ka',
      'de',
      'el',
      'gu',
      'ht',
      'ha',
      'haw',
      'iw',
      'hi',
      'hmn',
      'hu',
      'is',
      'ig',
      'id',
      'ga',
      'it',
      'ja',
      'jw',
      'kn',
      'kk',
      'km',
      'ko',
      'ku',
      'ky',
      'lo',
      'la',
      'lv',
      'lt',
      'lb',
      'mk',
      'mg',
      'ms',
      'ml',
      'mt',
      'mi',
      'mr',
      'mn',
      'my',
      'ne',
      'no',
      'ps',
      'fa',
      'pl',
      'pt',
      'pa',
      'ro',
      'ru',
      'sm',
      'gd',
      'sr',
      'st',
      'sn',
      'sd',
      'si',
      'sk',
      'sl',
      'so',
      'es',
      'su',
      'sw',
      'sv',
      'tg',
      'ta',
      'te',
      'th',
      'tr',
      'uk',
      'ur',
      'uz',
      'vi',
      'cy',
      'xh',
      'yi',
      'yo',
      'zu',
    ];
  }

  async isAvailable(): Promise<boolean> {
    if (!this.apiKey) {
      return false;
    }

    if (process.env.NODE_ENV === 'test') {
      return true;
    }

    if (this.availabilityChecked) {
      return this.cachedAvailability;
    }

    try {
      const response = await fetch(`${this.baseURL}/languages?key=${this.apiKey}`);
      this.cachedAvailability = response.ok;
    } catch {
      this.cachedAvailability = false;
    }

    // Only a yes is kept: after a network failure the next try must ask again.
    this.availabilityChecked = this.cachedAvailability;
    return this.cachedAvailability;
  }

  getRateLimit(): RateLimitInfo {
    return this.rateLimit;
  }

  private updateRateLimit(characters: number, requests: number): void {
    this.rateLimit.currentUsage.characters += characters;
    this.rateLimit.currentUsage.requests += requests;
  }
}

/**
 * Build the form body for a DeepL translate call.
 *
 * DeepL auto-detects the source language when `source_lang` is OMITTED. The
 * previous code set it to an empty string for 'auto', and URLSearchParams
 * faithfully sends `source_lang=`, which is not a documented value. Classic
 * mode always passes 'auto', so every call carried it.
 */
export function buildDeepLParams(text: string, from: Language, to: Language): URLSearchParams {
  const params = new URLSearchParams({
    text,
    target_lang: to.toUpperCase(),
  });

  if (from && from !== 'auto') {
    params.set('source_lang', from.toUpperCase());
  }

  return params;
}

export class DeepLProvider implements TranslationProviderInterface {
  private apiKey: string;
  private baseURL: string;
  private rateLimit: RateLimitInfo;
  private availabilityChecked = false;
  private cachedAvailability = true;

  constructor(apiKey: string, isPro = false) {
    this.apiKey = apiKey;
    this.baseURL = isPro ? 'https://api.deepl.com/v2' : 'https://api-free.deepl.com/v2';

    this.rateLimit = {
      requestsPerMinute: 50,
      charactersPerDay: isPro ? 1_000_000 : 500_000,
      currentUsage: { requests: 0, characters: 0 },
      resetTime: new Date(Date.now() + 24 * 60 * 60 * 1000),
    };
  }

  async translate(text: string, from: Language, to: Language): Promise<Translation> {
    try {
      const startTime = Date.now();

      const response = await fetchWithRetry(`${this.baseURL}/translate`, {
        method: 'POST',
        headers: {
          Authorization: `DeepL-Auth-Key ${this.apiKey}`,
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: buildDeepLParams(text, from, to),
      });

      if (!response.ok) {
        throw new Error(`DeepL API error: ${response.status}`);
      }

      const data = await response.json();
      const translationData = data?.translations?.[0];
      if (!translationData) {
        throw new Error('DeepL response malformed');
      }

      this.updateRateLimit(text.length, 1);

      return {
        id: `deepl_${Date.now()}`,
        originalText: text,
        translatedText: translationData.text,
        confidence: translationData.detected_source_language ? 0.9 : 0.85,
        provider: 'deepl',
        detectedLanguage: translationData.detected_source_language?.toLowerCase() ?? from,
        processingTime: Date.now() - startTime,
      };
    } catch (error) {
      console.error('DeepL error:', error);
      throw new Error(
        `Translation failed: ${error instanceof Error ? error.message : 'Unknown error'}`
      );
    }
  }

  async detectLanguage(text: string): Promise<Language> {
    try {
      const response = await fetchWithRetry(`${this.baseURL}/translate`, {
        method: 'POST',
        headers: {
          Authorization: `DeepL-Auth-Key ${this.apiKey}`,
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: new URLSearchParams({
          text,
          target_lang: 'EN',
        }),
      });

      if (!response.ok) {
        throw new Error(`DeepL language detection error: ${response.status}`);
      }

      const data = await response.json();
      const translationData = data?.translations?.[0];
      return translationData?.detected_source_language?.toLowerCase() ?? 'auto';
    } catch (error) {
      console.error('DeepL language detection error:', error);
      return 'auto';
    }
  }

  getSupportedLanguages(): Language[] {
    return [
      'bg',
      'cs',
      'da',
      'de',
      'el',
      'en',
      'es',
      'et',
      'fi',
      'fr',
      'hu',
      'id',
      'it',
      'ja',
      'ko',
      'lt',
      'lv',
      'nb',
      'nl',
      'pl',
      'pt',
      'ro',
      'ru',
      'sk',
      'sl',
      'sv',
      'tr',
      'uk',
      'zh',
    ];
  }

  async isAvailable(): Promise<boolean> {
    if (!this.apiKey) {
      return false;
    }

    if (process.env.NODE_ENV === 'test') {
      return true;
    }

    if (this.availabilityChecked) {
      return this.cachedAvailability;
    }

    try {
      const response = await fetch(`${this.baseURL}/usage`, {
        headers: { Authorization: `DeepL-Auth-Key ${this.apiKey}` },
      });
      this.cachedAvailability = response.ok;
    } catch {
      this.cachedAvailability = false;
    }

    // Only a yes is kept: after a network failure the next try must ask again.
    this.availabilityChecked = this.cachedAvailability;
    return this.cachedAvailability;
  }

  getRateLimit(): RateLimitInfo {
    return this.rateLimit;
  }

  private updateRateLimit(characters: number, requests: number): void {
    this.rateLimit.currentUsage.characters += characters;
    this.rateLimit.currentUsage.requests += requests;
  }
}

export class TranslationEngineImpl implements TranslationEngine {
  private providers = new Map<TranslationProvider, TranslationProviderInterface>();
  private currentProvider: TranslationProvider = 'google';
  private fallbackOrder: TranslationProvider[] = [];

  addProvider(type: TranslationProvider, provider: TranslationProviderInterface): void {
    this.providers.set(type, provider);
    if (!this.fallbackOrder.includes(type)) {
      this.fallbackOrder.push(type);
    }
  }

  removeProvider(type: TranslationProvider): void {
    if (this.providers.delete(type)) {
      this.fallbackOrder = this.fallbackOrder.filter((item) => item !== type);
      if (this.currentProvider === type) {
        const next = this.listProviders()[0];
        if (next) {
          this.currentProvider = next;
        }
      }
    }
  }

  hasProvider(type: TranslationProvider): boolean {
    return this.providers.has(type);
  }

  listProviders(): TranslationProvider[] {
    return Array.from(this.providers.keys());
  }

  clearProviders(): void {
    this.providers.clear();
    this.fallbackOrder = [];
  }

  setProvider(provider: TranslationProvider): void {
    this.currentProvider = provider;
  }

  clearCache(): void {
    costOptimizer.clearCache();
  }

  setCacheEnabled(enabled: boolean): void {
    costOptimizer.setCacheEnabled(enabled);
  }

  async translate(
    text: string,
    from: Language,
    to: Language,
    options?: TranslationOptions
  ): Promise<Translation> {
    return this.translateOne(text, from, to, options, new Map());
  }

  /** `checks` holds which providers can be used, so that a batch asks each of them once. */
  private async translateOne(
    text: string,
    from: Language,
    to: Language,
    options: TranslationOptions | undefined,
    checks: Map<TranslationProvider, Promise<boolean>>
  ): Promise<Translation> {
    // Cache lookups come FIRST: a repeated text must return its cached
    // translation, not trip the duplicate-skip guard below.
    const cachedTranslation = costOptimizer.getCachedTranslation(text, from, to);
    if (cachedTranslation) {
      return cachedTranslation;
    }

    if (!costOptimizer.shouldTranslate(text, from, to)) {
      throw new Error('Translation skipped due to cost optimization');
    }

    const providersToTry = this.buildProviderPriority(options?.fallbackProviders);
    if (providersToTry.length === 0) {
      throw new Error('No translation providers configured. Add an API key in Settings.');
    }

    let lastError: unknown = null;

    for (const providerType of providersToTry) {
      const provider = this.providers.get(providerType);
      if (!provider) {
        continue;
      }

      try {
        const check = checks.get(providerType) ?? provider.isAvailable();
        checks.set(providerType, check);
        if (!(await check)) {
          continue;
        }

        const translation = await provider.translate(text, from, to);

        if (providerType === 'google' || providerType === 'deepl') {
          costOptimizer.trackUsage(text, providerType);
        }

        costOptimizer.cacheTranslation(text, translation, from, to);
        return translation;
      } catch (error) {
        lastError = error;
        console.warn(`Provider ${providerType} failed:`, error);
      }
    }

    throw lastError instanceof Error
      ? lastError
      : new Error(
          'Your translation provider could not be reached or did not accept the API key. Check the key in Settings.'
        );
  }

  async translateBatch(
    texts: string[],
    from: Language,
    to: Language,
    options?: TranslationOptions
  ): Promise<Translation[]> {
    if (texts.length === 0) {
      return [];
    }

    const results: Translation[] = new Array(texts.length);
    const checks = new Map<TranslationProvider, Promise<boolean>>();
    const concurrency = Math.max(1, options?.concurrency ?? 3);
    let currentIndex = 0;

    const worker = async () => {
      // Drains a shared index; the break below is guaranteed once the index
      // passes the end of the array, so the constant condition is deliberate.
      // eslint-disable-next-line no-constant-condition
      while (true) {
        const index = currentIndex++;
        if (index >= texts.length) {
          break;
        }

        const text = texts[index];

        try {
          results[index] = await this.translateOne(text, from, to, options, checks);
        } catch (error) {
          console.error(`Translation failed for text at index ${index}:`, error);
          results[index] = {
            id: `failed_${Date.now()}_${index}`,
            originalText: text,
            translatedText: text,
            confidence: 0,
            failed: true,
            error: error instanceof Error ? error.message : String(error),
            provider: this.currentProvider,
            processingTime: 0,
          };
        }
      }
    };

    const workerCount = Math.min(concurrency, texts.length);
    await Promise.all(Array.from({ length: workerCount }, () => worker()));

    return results;
  }

  async detectLanguage(text: string): Promise<Language> {
    let provider = this.providers.get(this.currentProvider);
    if (!provider) {
      const fallback = this.buildProviderPriority()[0];
      if (fallback) {
        provider = this.providers.get(fallback);
      }
    }

    if (!provider) {
      throw new Error('No translation providers configured. Add an API key in Settings.');
    }

    try {
      return await provider.detectLanguage(text);
    } catch (error) {
      console.error('Language detection failed:', error);
      return this.simpleLanguageDetection(text);
    }
  }

  getSupportedLanguages(): Language[] {
    const firstAvailable = this.buildProviderPriority()[0];
    if (!firstAvailable) {
      return [];
    }

    const provider = this.providers.get(firstAvailable);
    return provider ? provider.getSupportedLanguages() : [];
  }

  private buildProviderPriority(customOrder?: TranslationProvider[]): TranslationProvider[] {
    const priority = new Set<TranslationProvider>();
    const addIfConfigured = (provider?: TranslationProvider) => {
      if (provider && this.providers.has(provider)) {
        priority.add(provider);
      }
    };

    customOrder?.forEach(addIfConfigured);
    addIfConfigured(this.currentProvider);
    this.fallbackOrder.forEach(addIfConfigured);

    return Array.from(priority);
  }

  private simpleLanguageDetection(text: string): Language {
    if (/[\u3040-\u309f\u30a0-\u30ff\u4e00-\u9faf]/.test(text)) return 'ja';
    if (/[\uac00-\ud7af]/.test(text)) return 'ko';
    if (/[\u4e00-\u9fff]/.test(text)) return 'zh';
    if (/[\u0600-\u06ff]/.test(text)) return 'ar';
    if (/[\u0400-\u04ff]/.test(text)) return 'ru';
    if (/[a-zA-Z]/.test(text)) return 'en';
    return 'auto';
  }

  getCacheSize(): number {
    return costOptimizer.getCacheSize();
  }
}

// Factory function for creating translation engine
export function createTranslationEngine(): TranslationEngine {
  return new TranslationEngineImpl();
}
