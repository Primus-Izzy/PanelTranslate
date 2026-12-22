import { fetchWithRetry } from '@core/translation';
import { layoutWrappedText, clampFontScale } from '@core/render-utils';

describe('fetchWithRetry', () => {
  const realFetch = global.fetch;

  afterEach(() => {
    global.fetch = realFetch;
  });

  it('retries once after a network error and succeeds', async () => {
    const ok = { ok: true, status: 200 } as Response;
    const mock = jest
      .fn()
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockResolvedValueOnce(ok);
    global.fetch = mock as unknown as typeof fetch;

    const response = await fetchWithRetry('https://example.test', undefined, 1, 1);
    expect(response).toBe(ok);
    expect(mock).toHaveBeenCalledTimes(2);
  });

  it('retries on 429 and returns the second response', async () => {
    const throttled = { ok: false, status: 429 } as Response;
    const ok = { ok: true, status: 200 } as Response;
    const mock = jest.fn().mockResolvedValueOnce(throttled).mockResolvedValueOnce(ok);
    global.fetch = mock as unknown as typeof fetch;

    const response = await fetchWithRetry('https://example.test', undefined, 1, 1);
    expect(response.status).toBe(200);
    expect(mock).toHaveBeenCalledTimes(2);
  });

  it('gives up after exhausting retries on network errors', async () => {
    const mock = jest.fn().mockRejectedValue(new TypeError('Failed to fetch'));
    global.fetch = mock as unknown as typeof fetch;

    await expect(fetchWithRetry('https://example.test', undefined, 1, 1)).rejects.toThrow(
      'Failed to fetch'
    );
    expect(mock).toHaveBeenCalledTimes(2);
  });

  it('does not retry on ordinary 4xx failures', async () => {
    const bad = { ok: false, status: 403 } as Response;
    const mock = jest.fn().mockResolvedValue(bad);
    global.fetch = mock as unknown as typeof fetch;

    const response = await fetchWithRetry('https://example.test', undefined, 1, 1);
    expect(response.status).toBe(403);
    expect(mock).toHaveBeenCalledTimes(1);
  });
});

describe('render utils', () => {
  const measure = (text: string, fontPx: number) => text.length * fontPx * 0.6;

  it('wraps text to fit the box width', () => {
    const { lines } = layoutWrappedText(measure, 'one two three four five six', 120, 200, 1);
    expect(lines.length).toBeGreaterThan(1);
    expect(lines.join(' ')).toBe('one two three four five six');
  });

  it('shrinks the font toward fitting, never below the readable floor', () => {
    const roomy = layoutWrappedText(measure, 'short text', 300, 120, 1);
    const cramped = layoutWrappedText(measure, 'word '.repeat(30).trim(), 100, 60, 1);
    expect(cramped.fontSize).toBeLessThan(roomy.fontSize);
    expect(cramped.fontSize).toBeGreaterThanOrEqual(10);
  });

  it('shrinks until the longest word fits, so words stay whole', () => {
    const { lines, fontSize } = layoutWrappedText(measure, 'an extraordinary day', 120, 200, 1);
    expect(lines).toEqual(['an', 'extraordinary', 'day']);
    expect(measure('extraordinary', fontSize)).toBeLessThanOrEqual(120 - 8);
    expect(measure('extraordinary', fontSize + 1)).toBeGreaterThan(120 - 8);
  });

  it('cuts a word that would need unreadably small text', () => {
    const { lines, fontSize } = layoutWrappedText(measure, 'extraordinary', 50, 200, 1);
    expect(fontSize).toBe(10);
    expect(lines.length).toBeGreaterThan(1);
    expect(lines.join('')).toBe('extraordinary');
  });

  it('does not take a sentence without spaces for one long word', () => {
    const text = '今日はとても良い天気ですね';
    const { lines, fontSize } = layoutWrappedText(measure, text, 100, 200, 1);
    expect(fontSize).toBe(28);
    expect(lines.join('')).toBe(text);
  });

  it('applies the user font scale after fitting', () => {
    const base = layoutWrappedText(measure, 'hello world', 300, 100, 1);
    const bigger = layoutWrappedText(measure, 'hello world', 300, 100, 1.4);
    expect(bigger.fontSize).toBe(Math.round(base.fontSize * 1.4));
  });

  it('clamps extreme font scales', () => {
    expect(clampFontScale(0.1)).toBe(0.6);
    expect(clampFontScale(5)).toBe(1.6);
    expect(clampFontScale(undefined)).toBe(1);
    expect(clampFontScale(1.2)).toBe(1.2);
  });
});
