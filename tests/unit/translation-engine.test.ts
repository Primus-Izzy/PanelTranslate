import { TranslationEngineImpl, TranslationProviderInterface } from '@core/translation';
import { PassthroughProvider } from '@core/translation/gemini';
import { Translation } from '@core/types';

function makeProvider(
  name: string,
  behavior: 'ok' | 'fail' | 'unavailable' = 'ok'
): TranslationProviderInterface {
  return {
    async translate(text, from, to): Promise<Translation> {
      if (behavior === 'fail') throw new Error(`${name} exploded`);
      return {
        id: `${name}_1`,
        originalText: text,
        translatedText: `${name}:${to}:${text}`,
        confidence: 1,
        provider: name as Translation['provider'],
        detectedLanguage: from,
      };
    },
    async detectLanguage() {
      return 'en';
    },
    getSupportedLanguages() {
      return ['en', 'ja'];
    },
    async isAvailable() {
      return behavior !== 'unavailable';
    },
    getRateLimit() {
      return {
        requestsPerMinute: 10,
        charactersPerDay: 1000,
        currentUsage: { requests: 0, characters: 0 },
        resetTime: new Date(),
      };
    },
  };
}

describe('TranslationEngineImpl', () => {
  it('throws a clear error when no providers are configured', async () => {
    const engine = new TranslationEngineImpl();
    await expect(engine.translate('hello', 'auto', 'en')).rejects.toThrow(
      /No translation providers configured/
    );
  });

  it('falls back to the next provider when the preferred one fails', async () => {
    const engine = new TranslationEngineImpl();
    engine.addProvider('google', makeProvider('google', 'fail'));
    engine.addProvider('deepl', makeProvider('deepl', 'ok'));
    engine.setProvider('google');

    const result = await engine.translate('konnichiwa', 'ja', 'en');
    expect(result.translatedText).toBe('deepl:en:konnichiwa');
  });

  it('skips unavailable providers', async () => {
    const engine = new TranslationEngineImpl();
    engine.addProvider('google', makeProvider('google', 'unavailable'));
    engine.addProvider('gemini', makeProvider('gemini', 'ok'));
    engine.setProvider('google');

    const result = await engine.translate('text', 'auto', 'en');
    expect(result.translatedText).toBe('gemini:en:text');
  });

  it('serves repeated requests from cache', async () => {
    const engine = new TranslationEngineImpl();
    const provider = makeProvider('google', 'ok');
    const spy = jest.spyOn(provider, 'translate');
    engine.addProvider('google', provider);

    await engine.translate('cache me', 'ja', 'en');
    await engine.translate('cache me', 'ja', 'en');

    expect(spy).toHaveBeenCalledTimes(1);
  });

  it('translateBatch preserves order and marks failures as passthrough', async () => {
    const engine = new TranslationEngineImpl();
    const flaky: TranslationProviderInterface = {
      ...makeProvider('google', 'ok'),
      async translate(text, from, to): Promise<Translation> {
        if (text === 'boom') throw new Error('nope');
        return {
          id: 'x',
          originalText: text,
          translatedText: `T(${text})->${to}`,
          confidence: 1,
          provider: 'google',
          detectedLanguage: from,
        };
      },
    };
    engine.addProvider('google', flaky);

    const results = await engine.translateBatch(['a', 'boom', 'c'], 'auto', 'en');
    expect(results).toHaveLength(3);
    expect(results[0].translatedText).toBe('T(a)->en');
    expect(results[1].translatedText).toBe('boom'); // failed items fall back to original text
    expect(results[1].confidence).toBe(0);
    expect(results[2].translatedText).toBe('T(c)->en');
  });

  it('removing the active provider promotes the next one', async () => {
    const engine = new TranslationEngineImpl();
    engine.addProvider('google', makeProvider('google'));
    engine.addProvider('deepl', makeProvider('deepl'));
    engine.setProvider('google');
    engine.removeProvider('google');

    const result = await engine.translate('hi', 'auto', 'en');
    expect(result.translatedText).toBe('deepl:en:hi');
  });
});

describe('PassthroughProvider', () => {
  it('marks translations deterministically for test mode', async () => {
    const provider = new PassthroughProvider();
    const result = await provider.translate('HELLO', 'en', 'fr');
    expect(result.translatedText).toBe('[fr] HELLO');
    expect(result.provider).toBe('test');
  });
});
