import {
  TranslationEngineImpl,
  GoogleTranslateProvider,
  DeepLProvider,
  TranslationProviderInterface,
} from '@core/translation';
import { costOptimizer } from '@core/cost-optimizer';
import { Translation, Language } from '@core/types';

const mockFetch = global.fetch as jest.Mock;

const withNodeEnv = async (value: string, fn: () => Promise<void>) => {
  const originalEnv = process.env.NODE_ENV;
  process.env.NODE_ENV = value;
  try {
    await fn();
  } finally {
    if (originalEnv === undefined) {
      delete process.env.NODE_ENV;
    } else {
      process.env.NODE_ENV = originalEnv;
    }
  }
};

const resetCostOptimizer = () => {
  const optimizer = costOptimizer as any;
  if (optimizer.textCache?.clear) {
    optimizer.textCache.clear();
  }
  optimizer.requestQueue = [];
  optimizer.isProcessingQueue = false;
  costOptimizer.resetDailyMetrics();
};

const createMockProvider = (
  name: Translation['provider'],
): jest.Mocked<TranslationProviderInterface> => {
  const mock: Partial<jest.Mocked<TranslationProviderInterface>> = {
    translate: jest.fn(async (text, from, to) => ({
      id: `${name}-${text}-${to}`,
      originalText: text,
      translatedText: `${text}-${to}-${name}`,
      confidence: 0.9,
      provider: name,
      detectedLanguage: from,
      processingTime: 5,
    })),
    detectLanguage: jest.fn(async () => 'ja'),
    getSupportedLanguages: jest.fn(() => ['en', 'ja']),
    isAvailable: jest.fn(async () => true),
    getRateLimit: jest.fn(() => ({
      requestsPerMinute: 60,
      charactersPerDay: 100000,
      currentUsage: { requests: 0, characters: 0 },
      resetTime: new Date(),
    })),
  };

  return mock as jest.Mocked<TranslationProviderInterface>;
};

describe('GoogleTranslateProvider', () => {
  let provider: GoogleTranslateProvider;
  const mockApiKey = 'test-google-api-key';

  beforeEach(() => {
    provider = new GoogleTranslateProvider(mockApiKey);
    jest.clearAllMocks();
  });

  describe('translate', () => {
    it('should translate text successfully', async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: jest.fn().mockResolvedValue({
          data: {
            translations: [{
              translatedText: 'Hello',
              detectedSourceLanguage: 'ja',
            }],
          },
        }),
      } as any);

      const result = await provider.translate('こんにちは', 'ja', 'en');

      expect(result).toMatchObject({
        originalText: 'こんにちは',
        translatedText: 'Hello',
        confidence: 0.95,
        provider: 'google',
        detectedLanguage: 'ja',
      });

      expect(mockFetch).toHaveBeenCalledWith(
        expect.stringContaining('googleapis.com'),
        expect.objectContaining({
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
        }),
      );
    });

    it('should handle API errors', async () => {
      mockFetch.mockResolvedValueOnce({
        ok: false,
        status: 400,
      } as any);

      await expect(provider.translate('test', 'en', 'ja')).rejects.toThrow(
        'Google Translate API error: 400',
      );
    });

    it('should handle network errors', async () => {
      // fetchWithRetry retries a network error once (added in 1.1.0), so a
      // single rejection is recovered from and the call succeeds. Both
      // attempts have to fail for translate() to surface the error.
      // Both attempts must fail: a single rejection is recovered by the retry.
      // Once-scoped so the rejection does not leak into later tests.
      mockFetch
        .mockRejectedValueOnce(new Error('Network error'))
        .mockRejectedValueOnce(new Error('Network error'));

      await expect(provider.translate('test', 'en', 'ja')).rejects.toThrow(
        'Translation failed: Network error',
      );
    });

    it('recovers when a transient network error clears on retry', async () => {
      mockFetch.mockRejectedValueOnce(new Error('Network error'));

      const result = await provider.translate('test', 'en', 'ja');
      expect(result.translatedText).toBeTruthy();
    });

    it('should handle auto language detection', async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: jest.fn().mockResolvedValue({
          data: {
            translations: [{
              translatedText: 'Hello',
              detectedSourceLanguage: 'ja',
            }],
          },
        }),
      } as any);

      await provider.translate('テスト', 'auto', 'en');

      expect(mockFetch).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({
          body: expect.not.stringContaining('"source"'),
        }),
      );
    });
  });

  describe('detectLanguage', () => {
    it('should detect language successfully', async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: jest.fn().mockResolvedValue({
          data: {
            detections: [[{ language: 'ja' }]],
          },
        }),
      } as any);

      const language = await provider.detectLanguage('こんにちは');
      expect(language).toBe('ja');
    });

    it('should handle detection errors gracefully', async () => {
      mockFetch.mockResolvedValueOnce({
        ok: false,
        status: 400,
      } as any);

      const language = await provider.detectLanguage('test');
      expect(language).toBe('auto');
    });
  });

  describe('getSupportedLanguages', () => {
    it('should return list of supported languages', () => {
      const languages = provider.getSupportedLanguages();

      expect(Array.isArray(languages)).toBe(true);
      expect(languages.length).toBeGreaterThan(0);
      expect(languages).toContain('en');
      expect(languages).toContain('ja');
    });
  });

  describe('isAvailable', () => {
    it('should return false when API is unavailable', async () => {
      await withNodeEnv('production', async () => {
        mockFetch.mockResolvedValueOnce({
          ok: false,
          status: 503,
        } as any);

        const available = await provider.isAvailable();
        expect(available).toBe(false);
      });
    });

    it('should return false on network error', async () => {
      await withNodeEnv('production', async () => {
        mockFetch.mockRejectedValueOnce(new Error('Network error'));

        const available = await provider.isAvailable();
        expect(available).toBe(false);
      });
    });
  });
});

describe('DeepLProvider', () => {
  let provider: DeepLProvider;
  const mockApiKey = 'test-deepl-api-key';

  beforeEach(() => {
    provider = new DeepLProvider(mockApiKey, false);
    jest.clearAllMocks();
  });

  describe('translate', () => {
    it('should translate text successfully', async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: jest.fn().mockResolvedValue({
          translations: [{
            text: 'Hello',
            detected_source_language: 'JA',
          }],
        }),
      } as any);

      const result = await provider.translate('こんにちは', 'ja', 'en');

      expect(result.provider).toBe('deepl');
      expect(result.translatedText).toBe('Hello');
      expect(result.detectedLanguage).toBe('ja');
      expect(result.confidence).toBeCloseTo(0.9, 5);
    });

    it('should use pro endpoint for pro accounts', () => {
      const proProvider = new DeepLProvider(mockApiKey, true);
      expect(proProvider).toBeDefined();
    });

    it('should handle API errors', async () => {
      mockFetch.mockResolvedValueOnce({
        ok: false,
        status: 400,
      } as any);

      await expect(provider.translate('test', 'en', 'ja')).rejects.toThrow(
        'Translation failed: DeepL API error: 400',
      );
    });
  });

  describe('detectLanguage', () => {
    it('should detect language using dummy translation', async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: jest.fn().mockResolvedValue({
          translations: [{
            text: 'Hello',
            detected_source_language: 'JA',
          }],
        }),
      } as any);

      const language = await provider.detectLanguage('こんにちは');
      expect(language).toBe('ja');
    });
  });
});

describe.each([
  ['Google', () => new GoogleTranslateProvider('test-key')],
  ['DeepL', () => new DeepLProvider('test-key')],
])('%s key check', (_name, makeProvider) => {
  it('remembers a key that passed, and asks again after a network failure', async () => {
    await withNodeEnv('production', async () => {
      mockFetch.mockClear();
      mockFetch
        .mockRejectedValueOnce(new Error('Network error'))
        .mockResolvedValueOnce({ ok: true, status: 200 } as any);
      const provider = makeProvider();

      expect(await provider.isAvailable()).toBe(false);
      expect(await provider.isAvailable()).toBe(true);
      expect(await provider.isAvailable()).toBe(true);
      expect(mockFetch).toHaveBeenCalledTimes(2);
    });
  });
});

describe('TranslationEngineImpl', () => {
  let engine: TranslationEngineImpl;
  let googleProvider: jest.Mocked<TranslationProviderInterface>;
  let deeplProvider: jest.Mocked<TranslationProviderInterface>;

  beforeEach(() => {
    engine = new TranslationEngineImpl();
    googleProvider = createMockProvider('google');
    deeplProvider = createMockProvider('deepl');

    engine.addProvider('google', googleProvider);
    engine.addProvider('deepl', deeplProvider);
    engine.setProvider('google');

    resetCostOptimizer();
    jest.clearAllMocks();
  });

  describe('translate', () => {
    it('should translate using current provider', async () => {
      const translation: Translation = {
        id: 'google-1',
        originalText: 'こんにちは',
        translatedText: 'Hello',
        confidence: 0.95,
        provider: 'google',
        detectedLanguage: 'ja',
        processingTime: 10,
      };

      googleProvider.translate.mockResolvedValueOnce(translation);

      const result = await engine.translate('こんにちは', 'ja', 'en');

      expect(googleProvider.translate).toHaveBeenCalledTimes(1);
      expect(result).toEqual(translation);
    });

    it('should use cache for repeated translations', async () => {
      const translation: Translation = {
        id: 'google-2',
        originalText: 'テスト',
        translatedText: 'Test',
        confidence: 0.95,
        provider: 'google',
        detectedLanguage: 'ja',
        processingTime: 8,
      };

      googleProvider.translate.mockResolvedValueOnce(translation);

      const first = await engine.translate('テスト', 'ja', 'en');
      const second = await engine.translate('テスト', 'ja', 'en');

      expect(googleProvider.translate).toHaveBeenCalledTimes(1);
      expect(second).toEqual(first);
    });

    it('should fallback to secondary provider on error', async () => {
      googleProvider.translate.mockRejectedValueOnce(new Error('primary unavailable'));

      const fallbackTranslation: Translation = {
        id: 'deepl-1',
        originalText: 'こんにちは',
        translatedText: 'Hello',
        confidence: 0.9,
        provider: 'deepl',
        detectedLanguage: 'ja',
        processingTime: 12,
      };

      deeplProvider.translate.mockResolvedValueOnce(fallbackTranslation);

      const result = await engine.translate('こんにちは', 'ja', 'en', {
        fallbackProviders: ['google', 'deepl'],
      });

      expect(googleProvider.translate).toHaveBeenCalled();
      expect(deeplProvider.translate).toHaveBeenCalled();
      expect(result).toEqual(fallbackTranslation);
    });

    it('should throw error when all providers fail', async () => {
      googleProvider.translate.mockRejectedValue(new Error('primary unavailable'));
      deeplProvider.translate.mockRejectedValue(new Error('secondary unavailable'));

      await expect(engine.translate('fail', 'en', 'ja')).rejects.toThrow('secondary unavailable');
    });
  });

  describe('translateBatch', () => {
    it('should translate multiple texts', async () => {
      googleProvider.translate.mockImplementation(async (text: string) => ({
        id: `google-${text}`,
        originalText: text,
        translatedText: `translated-${text}`,
        confidence: 0.9,
        provider: 'google',
        detectedLanguage: 'ja',
        processingTime: 5,
      }));

      const texts = ['A', 'B', 'C'];
      const results = await engine.translateBatch(texts, 'ja', 'en');

      expect(results).toHaveLength(3);
      results.forEach((result, index) => {
        expect(result.provider).toBe('google');
        expect(result.originalText).toBe(texts[index]);
        expect(result.translatedText).toBe(`translated-${texts[index]}`);
      });
    });

    it('should handle partial failures in batch', async () => {
      const texts = ['success', 'fail', 'later'];

      googleProvider.translate
        .mockResolvedValueOnce({
          id: 'google-success',
          originalText: 'success',
          translatedText: 'OK',
          confidence: 0.95,
          provider: 'google',
          detectedLanguage: 'ja',
          processingTime: 5,
        })
        .mockRejectedValueOnce(new Error('primary unavailable'))
        .mockResolvedValueOnce({
          id: 'google-later',
          originalText: 'later',
          translatedText: 'Done',
          confidence: 0.95,
          provider: 'google',
          detectedLanguage: 'ja',
          processingTime: 5,
        });

      deeplProvider.translate.mockRejectedValueOnce(new Error('secondary unavailable'));

      const results = await engine.translateBatch(texts, 'ja', 'en');

      expect(results).toHaveLength(3);
      expect(results[0].translatedText).toBe('OK');
      expect(results[1].translatedText).toBe('fail');
      expect(results[1].confidence).toBe(0);
      expect(results[2].translatedText).toBe('Done');
    });
  });

  describe('detectLanguage', () => {
    it('should detect language using current provider', async () => {
      googleProvider.detectLanguage.mockResolvedValueOnce('ja');

      const language = await engine.detectLanguage('こんにちは');

      expect(googleProvider.detectLanguage).toHaveBeenCalledTimes(1);
      expect(language).toBe('ja');
    });

    it('should fallback to simple detection on API failure', async () => {
      googleProvider.detectLanguage.mockRejectedValueOnce(new Error('fail'));

      const language = await engine.detectLanguage('こんにちは');
      expect(language).toBe('ja');
    });
  });

  describe('cache management', () => {
    it('should clear cache', async () => {
      googleProvider.translate.mockResolvedValueOnce({
        id: 'google-cache',
        originalText: 'cache',
        translatedText: 'Cached',
        confidence: 0.95,
        provider: 'google',
        detectedLanguage: 'en',
        processingTime: 5,
      });

      await engine.translate('cache', 'en', 'ja');
      engine.clearCache();

      expect(engine.getCacheSize()).toBe(0);

      // and the provider is asked again, rather than some other copy answering
      await engine.translate('cache', 'en', 'ja');
      expect(googleProvider.translate).toHaveBeenCalledTimes(2);
    });

    it('asks the provider every time while the cache is off', async () => {
      engine.setCacheEnabled(false);
      try {
        await engine.translate('again', 'en', 'ja');
        await engine.translate('again', 'en', 'ja');
        expect(googleProvider.translate).toHaveBeenCalledTimes(2);
      } finally {
        engine.setCacheEnabled(true);
      }
    });

    it('should limit cache size', async () => {
      googleProvider.translate.mockImplementation(async (text: string) => ({
        id: `google-${text}`,
        originalText: text,
        translatedText: `translated-${text}`,
        confidence: 0.9,
        provider: 'google',
        detectedLanguage: 'en',
        processingTime: 2,
      }));

      const texts = Array.from({ length: 1200 }, (_, i) => `text-${i}`);
      await Promise.all(texts.map((text) => engine.translate(text, 'en', 'ja')));

      expect(engine.getCacheSize()).toBeLessThanOrEqual(1000);
    });
  });

  describe('provider management', () => {
    it('should set provider', () => {
      expect(() => engine.setProvider('deepl')).not.toThrow();
    });

    it('should fall back when setting unknown provider', async () => {
      engine.setProvider('unknown' as Translation['provider']);

      const translation: Translation = {
        id: 'google-fallback',
        originalText: 'hello',
        translatedText: 'hello-google',
        confidence: 0.95,
        provider: 'google',
        detectedLanguage: 'en',
        processingTime: 5,
      };

      googleProvider.translate.mockResolvedValueOnce(translation);

      const result = await engine.translate('hello', 'en', 'ja');
      expect(result.provider).toBe('google');
    });

    it('should get supported languages from current provider', () => {
      googleProvider.getSupportedLanguages.mockReturnValue(['en', 'ja']);

      const languages = engine.getSupportedLanguages();
      expect(languages).toEqual(['en', 'ja']);
    });
  });
});

describe('Translation Integration Tests', () => {
  let engine: TranslationEngineImpl;
  let googleProvider: jest.Mocked<TranslationProviderInterface>;

  beforeEach(() => {
    engine = new TranslationEngineImpl();
    googleProvider = createMockProvider('google');

    engine.addProvider('google', googleProvider);
    engine.setProvider('google');

    resetCostOptimizer();
  });

  it('should handle complete translation workflow', async () => {
    const text = 'こんにちは世界';
    const other = 'ありがとう';

    googleProvider.detectLanguage.mockResolvedValueOnce('ja');
    googleProvider.translate.mockImplementation(async (input: string) => ({
      id: `google-${input}`,
      originalText: input,
      translatedText: input === text ? 'Hello World' : 'Thank you',
      confidence: 0.95,
      provider: 'google',
      detectedLanguage: 'ja',
      processingTime: 6,
    }));

    const detectedLang = await engine.detectLanguage(text);
    expect(detectedLang).toBe('ja');

    const result = await engine.translate(text, detectedLang, 'en');
    expect(result.translatedText).toBe('Hello World');

    const batchResults = await engine.translateBatch([text, other], detectedLang, 'en');
    expect(batchResults).toHaveLength(2);
    expect(batchResults[0].translatedText).toBe('Hello World');
    expect(batchResults[1].translatedText).toBe('Thank you');
  });

  it('should surface availability errors', async () => {
    googleProvider.isAvailable.mockResolvedValueOnce(false);

    await expect(engine.translate('test', 'en', 'ja')).rejects.toThrow(
      'Your translation provider could not be reached or did not accept the API key. Check the key in Settings.',
    );
  });

  it('says for each failed text why it failed', async () => {
    googleProvider.translate.mockRejectedValue(new Error('Google Translate API error: 403'));

    const results = await engine.translateBatch(['a', 'b'], 'en', 'ja');

    expect(results.map(({ failed, error }) => ({ failed, error }))).toEqual([
      { failed: true, error: 'Google Translate API error: 403' },
      { failed: true, error: 'Google Translate API error: 403' },
    ]);
  });

  it('asks a provider once per batch whether it can be used, and again for the next batch', async () => {
    googleProvider.isAvailable.mockResolvedValue(false);
    const texts = ['a', 'b', 'c', 'd', 'e'];

    const offline = await engine.translateBatch(texts, 'en', 'ja');
    expect(offline.every((result) => result.failed)).toBe(true);
    expect(googleProvider.isAvailable).toHaveBeenCalledTimes(1);

    googleProvider.isAvailable.mockResolvedValue(true);
    const online = await engine.translateBatch(texts, 'en', 'ja');
    expect(online.some((result) => result.failed)).toBe(false);
    expect(googleProvider.isAvailable).toHaveBeenCalledTimes(2);
  });
});

describe('TranslationEngineImpl provider configuration', () => {
  let engine: TranslationEngineImpl;

  beforeEach(() => {
    engine = new TranslationEngineImpl();
    resetCostOptimizer();
  });

  it('throws when no providers are configured', async () => {
    await expect(engine.translate('hello', 'en', 'ja')).rejects.toThrow(
      'No translation providers configured. Add an API key in Settings.',
    );
  });

  it('uses dynamically registered providers', async () => {
    const googleProvider = createMockProvider('google');
    googleProvider.translate.mockResolvedValueOnce({
      id: 'google-dynamic',
      originalText: 'hello',
      translatedText: 'hello-google',
      confidence: 1,
      provider: 'google',
      detectedLanguage: 'en',
      processingTime: 1,
    });

    engine.addProvider('google', googleProvider);
    engine.setProvider('google');

    const result = await engine.translate('hello', 'en', 'ja');

    expect(result.provider).toBe('google');
    expect(result.translatedText).toBe('hello-google');
  });

  it('falls back when primary provider is unavailable', async () => {
    const unavailableProvider = createMockProvider('google');
    unavailableProvider.isAvailable.mockResolvedValue(false);

    const fallbackProvider = createMockProvider('deepl');
    fallbackProvider.translate.mockResolvedValueOnce({
      id: 'deepl-fallback',
      originalText: 'hello',
      translatedText: 'hello-deepl',
      confidence: 0.9,
      provider: 'deepl',
      detectedLanguage: 'en',
      processingTime: 2,
    });

    engine.addProvider('google', unavailableProvider);
    engine.addProvider('deepl', fallbackProvider);
    engine.setProvider('google');

    const result = await engine.translate('hello', 'en', 'ja');

    expect(result.provider).toBe('deepl');
    expect(fallbackProvider.translate).toHaveBeenCalled();
  });
});
