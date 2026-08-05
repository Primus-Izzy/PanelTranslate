/**
 * Gemini key validation and model fallback: the pieces behind the settings
 * page Test button and the automatic recovery from retired model IDs.
 */
import {
  geminiModelCandidates,
  checkGeminiKey,
  callGeminiWithFallback,
  isGeminiModelMissing,
  GeminiApiError,
  DEFAULT_GEMINI_MODEL,
  GEMINI_MODEL_FALLBACKS,
} from '@core/translation/gemini';

const realFetch = (global as { fetch?: unknown }).fetch;

function mockFetch(impl: (url: string) => Promise<unknown>): jest.Mock {
  const fn = jest.fn((input: unknown) => impl(String(input)));
  (global as { fetch?: unknown }).fetch = fn;
  return fn;
}

afterEach(() => {
  (global as { fetch?: unknown }).fetch = realFetch;
});

describe('geminiModelCandidates', () => {
  it('puts the preferred model first and deduplicates', () => {
    const chain = geminiModelCandidates('gemini-2.0-flash');
    expect(chain[0]).toBe('gemini-2.0-flash');
    expect(new Set(chain).size).toBe(chain.length);
    expect(chain).toEqual(expect.arrayContaining(GEMINI_MODEL_FALLBACKS));
  });

  it('uses the default chain when no preference is given', () => {
    expect(geminiModelCandidates()).toEqual(GEMINI_MODEL_FALLBACKS);
    expect(geminiModelCandidates('   ')).toEqual(GEMINI_MODEL_FALLBACKS);
    expect(geminiModelCandidates()[0]).toBe(DEFAULT_GEMINI_MODEL);
  });
});

describe('isGeminiModelMissing', () => {
  it('matches 404s and not-found messages, and nothing else', () => {
    expect(
      isGeminiModelMissing(new GeminiApiError('Gemini API error: models/x is not found', 404))
    ).toBe(true);
    expect(isGeminiModelMissing(new GeminiApiError('model is not supported', 400))).toBe(true);
    expect(isGeminiModelMissing(new GeminiApiError('API key not valid', 400))).toBe(false);
    expect(isGeminiModelMissing(new Error('is not found'))).toBe(false);
  });
});

describe('checkGeminiKey', () => {
  it('rejects an empty key without a network call', async () => {
    const fetchMock = mockFetch(async () => ({ ok: true }));
    const result = await checkGeminiKey('   ');
    expect(result.ok).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("surfaces Google's real error text for a bad key", async () => {
    mockFetch(async () => ({
      ok: false,
      status: 400,
      json: async () => ({
        error: { message: 'API key not valid. Please pass a valid API key.' },
      }),
    }));
    const result = await checkGeminiKey('bad-key');
    expect(result.ok).toBe(false);
    expect(result.error).toContain('API key not valid');
  });

  it('resolves the first chain model the key can actually use', async () => {
    mockFetch(async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        models: [{ name: 'models/gemini-2.0-flash' }, { name: 'models/gemini-1.5-flash' }],
      }),
    }));
    const result = await checkGeminiKey('good-key', DEFAULT_GEMINI_MODEL);
    expect(result.ok).toBe(true);
    expect(result.modelCount).toBe(2);
    // 2.5-flash is preferred but absent from this key; 2.0-flash is next.
    expect(result.resolvedModel).toBe('gemini-2.0-flash');
  });
});

describe('callGeminiWithFallback', () => {
  it('walks past retired models and reports the one that answered', async () => {
    mockFetch(async (url) => {
      if (url.includes('gemini-2.5-flash')) {
        return {
          ok: false,
          status: 404,
          json: async () => ({
            error: { message: 'models/gemini-2.5-flash is not found for API version v1beta' },
          }),
        };
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({
          candidates: [{ content: { parts: [{ text: 'HELLO' }] } }],
        }),
      };
    });

    const result = await callGeminiWithFallback('key', 'gemini-2.5-flash', { contents: [] });
    expect(result.text).toBe('HELLO');
    expect(result.model).toBe('gemini-2.0-flash');
  });

  it('throws the real API error when the failure is not a missing model', async () => {
    mockFetch(async () => ({
      ok: false,
      status: 400,
      json: async () => ({ error: { message: 'API key not valid. Please pass a valid API key.' } }),
    }));
    await expect(callGeminiWithFallback('key', undefined, {})).rejects.toThrow('API key not valid');
  });

  it('reports the whole chain when every model is missing', async () => {
    mockFetch(async () => ({
      ok: false,
      status: 404,
      json: async () => ({ error: { message: 'not found' } }),
    }));
    await expect(callGeminiWithFallback('key', undefined, {})).rejects.toThrow(
      /No Gemini model in \[/
    );
  });
});
