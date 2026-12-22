import {
  DEFAULT_GEMINI_MODEL,
  GeminiProvider,
  PassthroughProvider,
  callGeminiWithFallback,
  checkGeminiKey,
  translateImageWithGemini,
} from '@core/translation/gemini';

const fetchMock = global.fetch as jest.Mock;

function jsonResponse(body: unknown, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: () => Promise.resolve(body),
  };
}

function geminiReply(...parts: string[]) {
  return jsonResponse({ candidates: [{ content: { parts: parts.map((text) => ({ text })) } }] });
}

function errorReply(status: number, message: string) {
  return jsonResponse({ error: { message } }, status);
}

describe('callGeminiWithFallback', () => {
  beforeEach(() => fetchMock.mockReset());

  it('puts the model and key in the URL and joins all response parts', async () => {
    fetchMock.mockResolvedValueOnce(geminiReply('foo', 'bar'));

    const result = await callGeminiWithFallback('test-key', 'gemini-2.0-flash', { contents: [] });

    expect(result).toEqual({ text: 'foobar', model: 'gemini-2.0-flash' });
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe(
      'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key=test-key'
    );
    expect(JSON.parse(init.body)).toEqual({ contents: [] });
  });

  it('falls through a 404 to the default model', async () => {
    fetchMock
      .mockResolvedValueOnce(errorReply(404, 'models/old is not found'))
      .mockResolvedValueOnce(geminiReply('ok'));
    const result = await callGeminiWithFallback('test-key', 'old', {});
    expect(result.model).toBe(DEFAULT_GEMINI_MODEL);
  });

  it('stops on other errors', async () => {
    fetchMock.mockResolvedValueOnce(errorReply(400, 'API key not valid'));
    await expect(callGeminiWithFallback('test-key', undefined, {})).rejects.toThrow(
      'Gemini API error: API key not valid'
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('uses HTTP status when the error body is not JSON', async () => {
    fetchMock.mockResolvedValueOnce({
      ok: false,
      status: 403,
      json: () => Promise.reject(new Error('x')),
    });
    await expect(callGeminiWithFallback('test-key', undefined, {})).rejects.toThrow(
      'Gemini API error: HTTP 403'
    );
  });

  it('rejects an empty candidate list', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ candidates: [] }));
    await expect(callGeminiWithFallback('test-key', undefined, {})).rejects.toThrow(
      'Gemini returned an empty response'
    );
  });

  it('summarises the chain when every model is missing', async () => {
    fetchMock.mockResolvedValue(errorReply(404, 'not found'));
    await expect(callGeminiWithFallback('test-key', 'g-x', {})).rejects.toThrow(
      /No Gemini model in \[g-x, gemini-2\.5-flash.*gemini-1\.5-flash\] is available.*Last error/
    );
    expect(fetchMock).toHaveBeenCalledTimes(5);
  });
});

describe('checkGeminiKey', () => {
  beforeEach(() => fetchMock.mockReset());

  it('rejects a blank key', async () => {
    expect(await checkGeminiKey(' ')).toEqual({ ok: false, error: 'No key provided' });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('strips the models/ prefix when resolving the usable model', async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse({ models: [{ name: 'models/gemini-2.0-flash' }, { name: 'models/other' }] })
    );

    const result = await checkGeminiKey('test key&x');

    expect(result).toEqual({ ok: true, modelCount: 2, resolvedModel: 'gemini-2.0-flash' });
    // the key must be URL-encoded
    expect(fetchMock.mock.calls[0][0]).toContain('key=test%20key%26x');
  });

  it("returns Google's error text on failure", async () => {
    fetchMock.mockResolvedValueOnce(errorReply(400, 'API key not valid'));
    expect(await checkGeminiKey('test-key')).toEqual({ ok: false, error: 'API key not valid' });
  });

  it('describes network errors', async () => {
    fetchMock.mockRejectedValue(new Error('offline'));
    expect(await checkGeminiKey('test-key')).toEqual({
      ok: false,
      error: 'Could not reach the Gemini API (offline)',
    });
  });

  it('is ok when the success body cannot be parsed', async () => {
    fetchMock.mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: () => Promise.reject(new Error('bad')),
    });
    expect(await checkGeminiKey('test-key')).toEqual({ ok: true });
  });
});

describe('translateImageWithGemini', () => {
  beforeEach(() => fetchMock.mockReset());

  it('sends inline image data and requests JSON output', async () => {
    fetchMock.mockResolvedValueOnce(
      geminiReply('[{"original":"A","translation":"B","box":[0,0,1000,500]}]')
    );

    const { regions, translations } = await translateImageWithGemini({
      apiKey: 'test-key',
      base64Data: 'QUJD',
      mimeType: 'image/webp',
      sourceLanguage: 'auto',
      targetLanguage: 'en',
      naturalWidth: 200,
      naturalHeight: 400,
    });

    const body = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(body.contents[0].parts[0]).toEqual({
      inline_data: { mime_type: 'image/webp', data: 'QUJD' },
    });
    expect(body.generationConfig.responseMimeType).toBe('application/json');
    expect(regions[0].boundingBox).toEqual({ x: 0, y: 0, width: 100, height: 400 });
    expect(regions[0].language).toBe('auto');
    expect(translations[0].provider).toBe('gemini');
  });
});

describe('GeminiProvider', () => {
  beforeEach(() => fetchMock.mockReset());

  it('translates text and pins the model that answered', async () => {
    fetchMock
      .mockResolvedValueOnce(errorReply(404, 'not found'))
      .mockResolvedValueOnce(geminiReply('  Hola\n'))
      .mockResolvedValueOnce(geminiReply('Otra'));
    const provider = new GeminiProvider('test-key', 'gemini-retired');

    const result = await provider.translate('Hello', 'en', 'es');

    expect(result).toMatchObject({
      translatedText: 'Hola',
      originalText: 'Hello',
      provider: 'gemini',
      detectedLanguage: 'en',
    });
    expect(fetchMock.mock.calls[0][0]).toContain('gemini-retired:generateContent');

    await provider.translate('x', 'en', 'es');
    expect(fetchMock.mock.calls[2][0]).toContain(`${DEFAULT_GEMINI_MODEL}:generateContent`);
  });

  it('asks Gemini to detect the language when the source is auto', async () => {
    fetchMock.mockResolvedValueOnce(geminiReply('x'));
    await new GeminiProvider('test-key').translate('Hi', 'auto', 'es');
    const prompt = JSON.parse(fetchMock.mock.calls[0][1].body).contents[0].parts[0].text;
    expect(prompt).toContain('Detect the source language.');
  });

  it('availability: false without a key, true under test with one', async () => {
    expect(await new GeminiProvider('').isAvailable()).toBe(false);
    expect(await new GeminiProvider('test-key').isAvailable()).toBe(true);
  });

  it('remembers a key that passed the check, and asks again after one that did not', async () => {
    const previous = process.env.NODE_ENV;
    process.env.NODE_ENV = 'production';
    try {
      fetchMock
        .mockResolvedValueOnce(errorReply(400, 'API key not valid'))
        .mockResolvedValueOnce(jsonResponse({ models: [{ name: 'models/gemini-2.5-flash' }] }));
      const provider = new GeminiProvider('test-key');
      expect(await provider.isAvailable()).toBe(false);
      expect(await provider.isAvailable()).toBe(true);
      expect(await provider.isAvailable()).toBe(true);
      expect(fetchMock).toHaveBeenCalledTimes(2);
    } finally {
      process.env.NODE_ENV = previous;
    }
  });

  it('exposes static metadata', async () => {
    const provider = new GeminiProvider('test-key');
    expect(await provider.detectLanguage()).toBe('auto');
    expect(provider.getSupportedLanguages()).toContain('en');
    expect(provider.getRateLimit().requestsPerMinute).toBe(15);
  });
});

describe('PassthroughProvider', () => {
  it('prefixes the text with the target language deterministically', async () => {
    const provider = new PassthroughProvider();
    const result = await provider.translate('hello', 'en', 'ja');
    expect(result.translatedText).toBe('[ja] hello');
    expect(result.provider).toBe('test');
    expect(await provider.detectLanguage()).toBe('en');
    expect(await provider.isAvailable()).toBe(true);
    expect(provider.getSupportedLanguages()).toEqual(['en', 'ja', 'ko', 'zh']);
    expect(provider.getRateLimit().requestsPerMinute).toBe(1000);
  });
});
