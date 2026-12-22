import { Translation, Language, TranslationProvider } from '../types';
import { TranslationCache } from './cache';

/** How many texts of a batch are translated at the same time. */
const TEXTS_AT_ONCE = 3;

export interface TranslationEngine {
  translateBatch(texts: string[], from: Language, to: Language): Promise<Translation[]>;
  setProvider(provider: TranslationProvider): void;
  addProvider(provider: TranslationProvider, instance: TranslationProviderInterface): void;
  listProviders(): TranslationProvider[];
  clearProviders(): void;
  clearCache(): void;
  setCacheEnabled(enabled: boolean): void;
}

export interface TranslationProviderInterface {
  translate(text: string, from: Language, to: Language): Promise<Translation>;
  isAvailable(): Promise<boolean>;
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
  private availabilityChecked = false;
  private cachedAvailability = true;

  constructor(apiKey: string, baseURL?: string) {
    this.apiKey = apiKey;
    if (baseURL) {
      // Test/self-hosted-proxy override; same API shape as Google's endpoint.
      this.baseURL = baseURL.replace(/\/$/, '');
    }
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
  private availabilityChecked = false;
  private cachedAvailability = true;

  constructor(apiKey: string, isPro = false) {
    this.apiKey = apiKey;
    this.baseURL = isPro ? 'https://api.deepl.com/v2' : 'https://api-free.deepl.com/v2';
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
}

export class TranslationEngineImpl implements TranslationEngine {
  private providers = new Map<TranslationProvider, TranslationProviderInterface>();
  private currentProvider: TranslationProvider = 'google';
  private fallbackOrder: TranslationProvider[] = [];
  private cache = new TranslationCache();

  addProvider(type: TranslationProvider, provider: TranslationProviderInterface): void {
    this.providers.set(type, provider);
    if (!this.fallbackOrder.includes(type)) {
      this.fallbackOrder.push(type);
    }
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
    this.cache.clear();
  }

  setCacheEnabled(enabled: boolean): void {
    this.cache.setEnabled(enabled);
  }

  /** `checks` holds which providers can be used, so that a batch asks each of them once. */
  private async translateOne(
    text: string,
    from: Language,
    to: Language,
    checks: Map<TranslationProvider, Promise<boolean>>
  ): Promise<Translation> {
    if (!text.trim()) {
      throw new Error('There is no text to translate');
    }

    const cachedTranslation = this.cache.get(text, from, to);
    if (cachedTranslation) {
      return cachedTranslation;
    }

    const providersToTry = this.buildProviderPriority();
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
        this.cache.set(text, from, to, translation);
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

  async translateBatch(texts: string[], from: Language, to: Language): Promise<Translation[]> {
    if (texts.length === 0) {
      return [];
    }

    const results: Translation[] = new Array(texts.length);
    const checks = new Map<TranslationProvider, Promise<boolean>>();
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
          results[index] = await this.translateOne(text, from, to, checks);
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

    const workerCount = Math.min(TEXTS_AT_ONCE, texts.length);
    await Promise.all(Array.from({ length: workerCount }, () => worker()));

    return results;
  }

  /** The chosen provider first, then the others in the order they were added. */
  private buildProviderPriority(): TranslationProvider[] {
    const priority = new Set<TranslationProvider>();
    const addIfConfigured = (provider: TranslationProvider) => {
      if (this.providers.has(provider)) {
        priority.add(provider);
      }
    };

    addIfConfigured(this.currentProvider);
    this.fallbackOrder.forEach(addIfConfigured);

    return Array.from(priority);
  }
}

// Factory function for creating translation engine
export function createTranslationEngine(): TranslationEngine {
  return new TranslationEngineImpl();
}
