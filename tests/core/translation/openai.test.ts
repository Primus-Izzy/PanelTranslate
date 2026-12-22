import {
  DEFAULT_OPENAI_MODEL,
  OpenAIProvider,
  callOpenAIWithFallback,
  checkOpenAIKey,
  translateImageWithOpenAI,
} from '@core/translation/openai';

const fetchMock = global.fetch as jest.Mock;

function jsonResponse(body: unknown, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: () => Promise.resolve(body),
  };
}

function chatReply(content: unknown) {
  return jsonResponse({ choices: [{ message: { content } }] });
}

function errorReply(status: number, message: string) {
  return jsonResponse({ error: { message } }, status);
}

describe('callOpenAIWithFallback', () => {
  beforeEach(() => fetchMock.mockReset());

  it('posts to chat completions with a bearer token and the chosen model', async () => {
    fetchMock.mockResolvedValueOnce(chatReply('hello'));
    const messages = [{ role: 'user', content: 'hi' }];

    const result = await callOpenAIWithFallback('test-key', 'gpt-4o', messages);

    expect(result).toEqual({ text: 'hello', model: 'gpt-4o' });
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('https://api.openai.com/v1/chat/completions');
    expect(init.headers.Authorization).toBe('Bearer test-key');
    expect(JSON.parse(init.body)).toMatchObject({ model: 'gpt-4o', messages });
  });

  it('moves to the next model on model_not_found and reports the one that worked', async () => {
    fetchMock
      .mockResolvedValueOnce(errorReply(400, 'The model_not_found for this key'))
      .mockResolvedValueOnce(chatReply('ok'));

    const result = await callOpenAIWithFallback('test-key', 'gpt-9', []);

    expect(result.model).toBe(DEFAULT_OPENAI_MODEL);
    expect(JSON.parse(fetchMock.mock.calls[0][1].body).model).toBe('gpt-9');
  });

  it('does not burn the chain on a quota error', async () => {
    fetchMock.mockResolvedValueOnce(errorReply(401, 'You exceeded your quota'));
    await expect(callOpenAIWithFallback('test-key', undefined, [])).rejects.toThrow(
      'OpenAI API error: You exceeded your quota'
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('uses the HTTP status when the error body cannot be parsed', async () => {
    fetchMock.mockResolvedValueOnce({
      ok: false,
      status: 401,
      json: () => Promise.reject(new Error('html')),
    });
    await expect(callOpenAIWithFallback('test-key', undefined, [])).rejects.toThrow(
      'OpenAI API error: HTTP 401'
    );
  });

  it.each([
    ['empty string', '   '],
    ['non-string content', null],
  ])('rejects %s as an empty response', async (_label, content) => {
    fetchMock.mockResolvedValueOnce(chatReply(content));
    await expect(callOpenAIWithFallback('test-key', undefined, [])).rejects.toThrow(
      'OpenAI returned an empty response'
    );
  });

  it('summarises the whole chain when no model is available', async () => {
    fetchMock.mockResolvedValue(errorReply(404, 'nope'));
    await expect(callOpenAIWithFallback('test-key', 'gpt-x', [])).rejects.toThrow(
      /No OpenAI model in \[gpt-x, gpt-4o-mini, gpt-4o, gpt-4\.1-mini, gpt-4-turbo\] is available.*Last error: OpenAI API error: nope/
    );
    expect(fetchMock).toHaveBeenCalledTimes(5);
  });

  it('retries once on a 429 before giving up on the model', async () => {
    jest.useFakeTimers();
    try {
      fetchMock
        .mockResolvedValueOnce(jsonResponse({}, 429))
        .mockResolvedValueOnce(chatReply('after retry'));
      const pending = callOpenAIWithFallback('test-key', undefined, []);
      await jest.advanceTimersByTimeAsync(400);
      expect((await pending).text).toBe('after retry');
      expect(fetchMock).toHaveBeenCalledTimes(2);
    } finally {
      jest.useRealTimers();
    }
  });
});

describe('checkOpenAIKey', () => {
  beforeEach(() => fetchMock.mockReset());

  it('rejects a blank key without a request', async () => {
    expect(await checkOpenAIKey('')).toEqual({ ok: false, error: 'No key provided' });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('lists models with the trimmed key and resolves a usable one', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ data: [{ id: 'gpt-4o' }, { id: 'x' }] }));

    const result = await checkOpenAIKey(' test-key ');

    expect(result).toEqual({ ok: true, modelCount: 2, resolvedModel: 'gpt-4o' });
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('https://api.openai.com/v1/models');
    expect(init.headers.Authorization).toBe('Bearer test-key');
  });

  it('returns resolvedModel undefined when none of the candidates is listed', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ data: [{ id: 'unrelated' }] }));
    expect(await checkOpenAIKey('test-key')).toEqual({
      ok: true,
      modelCount: 1,
      resolvedModel: undefined,
    });
  });

  it("passes on OpenAI's own error text", async () => {
    fetchMock.mockResolvedValueOnce(errorReply(401, 'Incorrect API key provided'));
    expect(await checkOpenAIKey('test-key')).toEqual({
      ok: false,
      error: 'Incorrect API key provided',
    });
  });

  it('describes a network failure', async () => {
    fetchMock.mockRejectedValue(new Error('offline'));
    expect(await checkOpenAIKey('test-key')).toEqual({
      ok: false,
      error: 'Could not reach the OpenAI API (offline)',
    });
  });

  it('treats an unreadable success body as ok', async () => {
    fetchMock.mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: () => Promise.reject(new Error('bad')),
    });
    expect(await checkOpenAIKey('test-key')).toEqual({ ok: true });
  });
});

describe('translateImageWithOpenAI', () => {
  beforeEach(() => fetchMock.mockReset());

  const params = {
    apiKey: 'test-key',
    base64Data: 'QUJD',
    mimeType: 'image/jpeg',
    sourceLanguage: 'ko' as const,
    targetLanguage: 'en' as const,
    naturalWidth: 500,
    naturalHeight: 800,
  };

  it('sends the image as a data URL and converts boxes to pixels', async () => {
    fetchMock.mockResolvedValueOnce(
      chatReply('[{"original":"안녕","translation":"Hi","box":[0,0,500,1000]}]')
    );

    const { regions, translations } = await translateImageWithOpenAI(params);

    const content = JSON.parse(fetchMock.mock.calls[0][1].body).messages[0].content;
    expect(content[0].text).toContain('language code "en"');
    expect(content[1].image_url.url).toBe('data:image/jpeg;base64,QUJD');
    expect(regions[0].boundingBox).toEqual({ x: 0, y: 0, width: 500, height: 400 });
    expect(translations[0]).toMatchObject({ translatedText: 'Hi', provider: 'openai' });
  });

  it('throws when the reply is not a JSON array', async () => {
    fetchMock.mockResolvedValueOnce(chatReply('no json here'));
    await expect(translateImageWithOpenAI(params)).rejects.toThrow(
      'OpenAI response contained no JSON array'
    );
  });
});

describe('OpenAIProvider', () => {
  beforeEach(() => fetchMock.mockReset());

  it('translates, trims and pins the working model', async () => {
    fetchMock
      .mockResolvedValueOnce(errorReply(404, 'gone'))
      .mockResolvedValueOnce(chatReply(' Bonjour \n'))
      .mockResolvedValueOnce(chatReply('Encore'));
    const provider = new OpenAIProvider('test-key', 'gpt-retired');

    const result = await provider.translate('Hello', 'en', 'fr');

    expect(result).toMatchObject({
      originalText: 'Hello',
      translatedText: 'Bonjour',
      provider: 'openai',
      detectedLanguage: 'en',
    });
    const prompt = JSON.parse(fetchMock.mock.calls[0][1].body).messages[0].content;
    expect(prompt).toContain('language code "fr"');
    expect(prompt).toContain('Source language: en.');

    await provider.translate('x', 'auto', 'fr');
    expect(JSON.parse(fetchMock.mock.calls[2][1].body).model).toBe(DEFAULT_OPENAI_MODEL);
  });

  it('is unavailable without a key and available with one under test', async () => {
    expect(await new OpenAIProvider('').isAvailable()).toBe(false);
    expect(await new OpenAIProvider('test-key').isAvailable()).toBe(true);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('remembers a key that passed the check, and asks again after one that did not', async () => {
    const previous = process.env.NODE_ENV;
    process.env.NODE_ENV = 'production';
    try {
      fetchMock
        .mockResolvedValueOnce(errorReply(401, 'Incorrect API key'))
        .mockResolvedValueOnce(jsonResponse({ data: [{ id: 'gpt-4o' }] }));
      const provider = new OpenAIProvider('test-key');
      expect(await provider.isAvailable()).toBe(false);
      expect(await provider.isAvailable()).toBe(true);
      expect(await provider.isAvailable()).toBe(true);
      expect(fetchMock).toHaveBeenCalledTimes(2);
    } finally {
      process.env.NODE_ENV = previous;
    }
  });

  it('exposes static metadata', async () => {
    const provider = new OpenAIProvider('test-key');
    expect(await provider.detectLanguage()).toBe('auto');
    expect(provider.getSupportedLanguages()).toContain('ja');
    expect(provider.getRateLimit().requestsPerMinute).toBe(60);
  });
});
