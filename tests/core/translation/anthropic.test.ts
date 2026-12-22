import {
  AnthropicProvider,
  DEFAULT_ANTHROPIC_MODEL,
  callAnthropicWithFallback,
  checkAnthropicKey,
  translateImageWithAnthropic,
  isRetiredAnthropicModel,
} from '@core/translation/anthropic';

const fetchMock = global.fetch as jest.Mock;

function jsonResponse(body: unknown, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: () => Promise.resolve(body),
  };
}

function textReply(text: string) {
  return jsonResponse({ content: [{ type: 'text', text }] });
}

function errorReply(status: number, message: string) {
  return jsonResponse({ error: { message } }, status);
}

describe('callAnthropicWithFallback', () => {
  beforeEach(() => fetchMock.mockReset());

  it('sends the key, version and browser-access headers to the messages endpoint', async () => {
    fetchMock.mockResolvedValueOnce(textReply('hello'));

    const result = await callAnthropicWithFallback('test-key', 'claude-haiku-4-5', [
      { type: 'text', text: 'hi' },
    ]);

    expect(result).toEqual({ text: 'hello', model: 'claude-haiku-4-5' });
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('https://api.anthropic.com/v1/messages');
    expect(init.method).toBe('POST');
    expect(init.headers['x-api-key']).toBe('test-key');
    expect(init.headers['anthropic-version']).toBe('2023-06-01');
    expect(init.headers['anthropic-dangerous-direct-browser-access']).toBe('true');
    const body = JSON.parse(init.body);
    expect(body.model).toBe('claude-haiku-4-5');
    expect(body.messages).toEqual([{ role: 'user', content: [{ type: 'text', text: 'hi' }] }]);
  });

  it('joins only the text parts of a multi-part response', async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse({
        content: [
          { type: 'text', text: 'foo' },
          { type: 'tool_use', id: 'x' },
          { type: 'text', text: 'bar' },
        ],
      })
    );
    const { text } = await callAnthropicWithFallback('test-key', undefined, []);
    expect(text).toBe('foobar');
  });

  it('walks to the next model when the first is 404 and reports which one answered', async () => {
    fetchMock
      .mockResolvedValueOnce(errorReply(404, 'model: gone'))
      .mockResolvedValueOnce(textReply('ok'));

    const result = await callAnthropicWithFallback('test-key', 'claude-old', []);

    expect(result.model).toBe(DEFAULT_ANTHROPIC_MODEL);
    expect(JSON.parse(fetchMock.mock.calls[0][1].body).model).toBe('claude-old');
    expect(JSON.parse(fetchMock.mock.calls[1][1].body).model).toBe(DEFAULT_ANTHROPIC_MODEL);
  });

  it('stops immediately on a non-model error such as an invalid key', async () => {
    fetchMock.mockResolvedValueOnce(errorReply(401, 'invalid x-api-key'));

    await expect(callAnthropicWithFallback('test-key', undefined, [])).rejects.toThrow(
      'Claude API error: invalid x-api-key'
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('falls back to the HTTP status when the error body is not JSON', async () => {
    fetchMock.mockResolvedValueOnce({
      ok: false,
      status: 403,
      json: () => Promise.reject(new Error('not json')),
    });
    await expect(callAnthropicWithFallback('test-key', undefined, [])).rejects.toThrow(
      'Claude API error: HTTP 403'
    );
  });

  it('rejects an empty response body', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ content: [] }));
    await expect(callAnthropicWithFallback('test-key', undefined, [])).rejects.toThrow(
      'Claude returned an empty response'
    );
  });

  it('throws a summary naming every candidate when none is available', async () => {
    fetchMock.mockResolvedValue(errorReply(404, 'not_found_error'));

    await expect(callAnthropicWithFallback('test-key', 'claude-x', [])).rejects.toThrow(
      /No Claude model in \[claude-x, claude-sonnet-5-5, claude-haiku-5-5, claude-haiku-4-5\] is available.*Last error/
    );
    // preferred + 3 fallbacks
    expect(fetchMock).toHaveBeenCalledTimes(4);
  });

  it('sends no temperature, room for thinking, and low effort to a Claude 5 model', async () => {
    fetchMock.mockResolvedValueOnce(textReply('ok'));
    await callAnthropicWithFallback('test-key', 'claude-sonnet-5-5', []);
    const body = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(body).not.toHaveProperty('temperature');
    expect(body.max_tokens).toBe(8192);
    expect(body.output_config).toEqual({ effort: 'low' });
  });

  it('leaves effort out for a model that does not take it', async () => {
    fetchMock.mockResolvedValueOnce(textReply('ok'));
    await callAnthropicWithFallback('test-key', 'claude-haiku-4-5', []);
    const body = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(body).not.toHaveProperty('output_config');
    expect(body).not.toHaveProperty('temperature');
  });

  it('reports a refusal plainly and does not try other models', async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse({ content: [], stop_reason: 'refusal', stop_details: { category: 'cyber' } })
    );
    await expect(callAnthropicWithFallback('test-key', undefined, [])).rejects.toThrow(
      'Claude declined to translate this content (cyber).'
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('skips a retired preferred model instead of spending a 404 on it', async () => {
    fetchMock.mockResolvedValueOnce(textReply('ok'));
    const result = await callAnthropicWithFallback('test-key', 'claude-sonnet-4-5', []);
    expect(result.model).toBe(DEFAULT_ANTHROPIC_MODEL);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe('isRetiredAnthropicModel', () => {
  it.each([
    'claude-sonnet-4-5',
    'claude-sonnet-4-5-20250929',
    'claude-sonnet-4-0',
    'claude-sonnet-4-20250514',
    'claude-opus-4-1',
    'claude-opus-4-1-20250805',
    'claude-opus-4-20250514',
    'claude-3-5-sonnet-latest',
    'claude-3-haiku-20240307',
    'claude-2.1',
    'claude-instant-1.2',
    ' Claude-Sonnet-4-5 ',
  ])('%s is retired', (model) => {
    expect(isRetiredAnthropicModel(model)).toBe(true);
  });

  it.each([
    'claude-sonnet-5-5',
    'claude-haiku-5-5',
    'claude-haiku-4-5',
    'claude-sonnet-4-6',
    'claude-opus-4-5',
    'claude-fable-5-2',
  ])('%s is not retired', (model) => {
    expect(isRetiredAnthropicModel(model)).toBe(false);
  });
});

describe('checkAnthropicKey', () => {
  beforeEach(() => fetchMock.mockReset());

  it('rejects a blank key without touching the network', async () => {
    expect(await checkAnthropicKey('   ')).toEqual({ ok: false, error: 'No key provided' });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('counts models and resolves the first usable candidate', async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse({ data: [{ id: 'claude-haiku-4-5' }, { id: 'other' }] })
    );

    const result = await checkAnthropicKey(' test-key ');

    expect(result).toEqual({ ok: true, modelCount: 2, resolvedModel: 'claude-haiku-4-5' });
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toContain('/models');
    expect(init.headers['x-api-key']).toBe('test-key');
  });

  it("surfaces Anthropic's own error message", async () => {
    fetchMock.mockResolvedValueOnce(errorReply(401, 'invalid x-api-key'));
    expect(await checkAnthropicKey('test-key')).toEqual({
      ok: false,
      error: 'invalid x-api-key',
    });
  });

  it('reports a network failure with its cause', async () => {
    fetchMock.mockRejectedValue(new Error('offline'));
    const result = await checkAnthropicKey('test-key');
    expect(result.ok).toBe(false);
    expect(result.error).toBe('Could not reach the Claude API (offline)');
  });

  it('treats an unparseable success body as ok', async () => {
    fetchMock.mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: () => Promise.reject(new Error('bad json')),
    });
    expect(await checkAnthropicKey('test-key')).toEqual({ ok: true });
  });
});

describe('translateImageWithAnthropic', () => {
  beforeEach(() => fetchMock.mockReset());

  const params = {
    apiKey: 'test-key',
    base64Data: 'QUJD',
    mimeType: 'image/png',
    sourceLanguage: 'ja' as const,
    targetLanguage: 'en' as const,
    naturalWidth: 1000,
    naturalHeight: 2000,
  };

  it('sends the image and prompt and maps the returned boxes to pixels', async () => {
    fetchMock.mockResolvedValueOnce(
      textReply(
        '```json\n[{"original":"こんにちは","translation":"Hello","box":[100,200,300,600]}]\n```'
      )
    );

    const { regions, translations } = await translateImageWithAnthropic(params);

    const content = JSON.parse(fetchMock.mock.calls[0][1].body).messages[0].content;
    expect(content[0]).toEqual({
      type: 'image',
      source: { type: 'base64', media_type: 'image/png', data: 'QUJD' },
    });
    expect(content[1].text).toContain('language code "en"');
    expect(regions).toHaveLength(1);
    expect(regions[0].boundingBox).toEqual({ x: 200, y: 200, width: 400, height: 400 });
    expect(regions[0].language).toBe('ja');
    expect(translations[0]).toMatchObject({
      originalText: 'こんにちは',
      translatedText: 'Hello',
      provider: 'anthropic',
    });
  });

  it('marks the language as auto when the source is auto', async () => {
    fetchMock.mockResolvedValueOnce(
      textReply('[{"original":"a","translation":"b","box":[0,0,10,10]}]')
    );
    const { regions } = await translateImageWithAnthropic({ ...params, sourceLanguage: 'auto' });
    expect(regions[0].language).toBe('auto');
  });

  it('fails clearly when the model answers without a JSON array', async () => {
    fetchMock.mockResolvedValueOnce(textReply('Sorry, I cannot help with that.'));
    await expect(translateImageWithAnthropic(params)).rejects.toThrow(
      'Claude response contained no JSON array'
    );
  });
});

describe('AnthropicProvider', () => {
  beforeEach(() => fetchMock.mockReset());

  it('translates text, trims the reply and pins the model that answered', async () => {
    fetchMock
      .mockResolvedValueOnce(errorReply(404, 'model: retired'))
      .mockResolvedValueOnce(textReply('  Hello there \n'))
      .mockResolvedValueOnce(textReply('Again'));
    const provider = new AnthropicProvider('test-key', 'claude-retired');

    const first = await provider.translate('こんにちは', 'ja', 'en');
    expect(first.translatedText).toBe('Hello there');
    expect(first.originalText).toBe('こんにちは');
    expect(first.provider).toBe('anthropic');
    expect(first.detectedLanguage).toBe('ja');
    const prompt = JSON.parse(fetchMock.mock.calls[0][1].body).messages[0].content[0].text;
    expect(prompt).toContain('language code "en"');
    expect(prompt).toContain('Source language: ja.');

    await provider.translate('x', 'auto', 'en');
    // second translate starts from the pinned model, skipping the retired one
    expect(JSON.parse(fetchMock.mock.calls[2][1].body).model).toBe(DEFAULT_ANTHROPIC_MODEL);
    expect(JSON.parse(fetchMock.mock.calls[2][1].body).messages[0].content[0].text).toContain(
      'Detect the source language.'
    );
  });

  it('reports unavailable without a key and available with one under test, without network', async () => {
    expect(await new AnthropicProvider('').isAvailable()).toBe(false);
    expect(await new AnthropicProvider('test-key').isAvailable()).toBe(true);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('remembers a key that passed the check, and asks again after one that did not', async () => {
    const previous = process.env.NODE_ENV;
    process.env.NODE_ENV = 'production';
    try {
      fetchMock
        .mockResolvedValueOnce(errorReply(401, 'invalid x-api-key'))
        .mockResolvedValueOnce(jsonResponse({ data: [{ id: 'claude-haiku-4-5' }] }));
      const provider = new AnthropicProvider('test-key');
      expect(await provider.isAvailable()).toBe(false);
      expect(await provider.isAvailable()).toBe(true);
      expect(await provider.isAvailable()).toBe(true);
      expect(fetchMock).toHaveBeenCalledTimes(2);
    } finally {
      process.env.NODE_ENV = previous;
    }
  });

  it('exposes static metadata', async () => {
    const provider = new AnthropicProvider('test-key');
    expect(await provider.detectLanguage()).toBe('auto');
    expect(provider.getSupportedLanguages()).toEqual(expect.arrayContaining(['en', 'ja', 'ko']));
    const limit = provider.getRateLimit();
    expect(limit.requestsPerMinute).toBe(50);
    expect(limit.resetTime.getTime()).toBeGreaterThan(Date.now());
  });
});
