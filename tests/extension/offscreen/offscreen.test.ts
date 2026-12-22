/**
 * Loads the offscreen document script and drives it through the runtime
 * message listener it registers. Tesseract itself is replaced with a fake
 * engine; image decoding and canvases are stubbed.
 */
import type { ExtensionMessage } from '@core/types';

type Listener = (
  message: ExtensionMessage,
  sender: unknown,
  sendResponse: (response: unknown) => void
) => boolean;

const fakeEngine = {
  initialize: jest.fn(),
  detectText: jest.fn(),
  cleanup: jest.fn(),
};

jest.mock('@core/ocr', () => ({
  TesseractOCREngine: jest.fn(() => fakeEngine),
  DEFAULT_TESSDATA_URL: 'https://tessdata.default/',
}));

const fetchMock = global.fetch as jest.Mock;
const chromeAny = chrome as unknown as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

const URL_SOURCE = { kind: 'url', url: 'https://cdn.example.net/p.png' };

describe('offscreen document', () => {
  let listener: Listener;
  let bitmap: { width: number; height: number; close: jest.Mock };
  let ctx: Record<string, jest.Mock>;
  let canvasSizes: Array<[number, number]>;
  const realOffscreenCanvas = global.OffscreenCanvas;
  const realFileReader = global.FileReader;

  beforeAll(() => {
    (global as Record<string, unknown>).createImageBitmap = jest.fn(async () => bitmap);
  });

  beforeEach(() => {
    jest.useFakeTimers();
    bitmap = { width: 300, height: 200, close: jest.fn() };
    canvasSizes = [];
    ctx = {
      drawImage: jest.fn(),
      getImageData: jest.fn(() => ({ marker: 'pixels' })),
      beginPath: jest.fn(),
      moveTo: jest.fn(),
      arcTo: jest.fn(),
      closePath: jest.fn(),
      fill: jest.fn(),
      stroke: jest.fn(),
      fillText: jest.fn(),
      measureText: jest.fn((t: string) => ({ width: t.length * 6 })),
    };
    global.OffscreenCanvas = class {
      constructor(w: number, h: number) {
        canvasSizes.push([w, h]);
      }
      getContext() {
        return ctx;
      }
      convertToBlob = jest.fn(async () => ({ blob: true }));
    } as unknown as typeof OffscreenCanvas;
    global.FileReader = class {
      result: string | null = null;
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      readAsDataURL() {
        this.result = 'data:image/png;base64,RESULT';
        this.onload?.();
      }
    } as unknown as typeof FileReader;

    fakeEngine.initialize.mockReset().mockResolvedValue(undefined);
    fakeEngine.detectText.mockReset().mockResolvedValue([{ id: 'r1', text: 'hi' }]);
    fakeEngine.cleanup.mockReset().mockResolvedValue(undefined);
    chromeAny.runtime.getURL = jest.fn((p: string) => `chrome-extension://abc/${p}`);
    fetchMock.mockReset().mockResolvedValue({
      ok: true,
      status: 200,
      blob: async () => ({ blob: 'image' }),
    });

    chromeAny.runtime.onMessage.addListener.mockClear();
    jest.isolateModules(() => {
      require('@extension/offscreen/index');
    });
    listener = chromeAny.runtime.onMessage.addListener.mock.calls[0][0];
  });

  afterEach(() => {
    jest.useRealTimers();
    global.OffscreenCanvas = realOffscreenCanvas;
    global.FileReader = realFileReader;
  });

  /** Send a message and resolve with whatever the listener replies. */
  function request(message: ExtensionMessage): Promise<any> {
    // eslint-disable-line @typescript-eslint/no-explicit-any
    return new Promise((resolve) => {
      const keepOpen = listener(message, {}, resolve);
      if (keepOpen === false && message.type !== 'OFFSCREEN_PING') resolve('NOT_HANDLED');
    });
  }

  const ocr = (payload: Record<string, unknown> = {}) =>
    request({
      type: 'OFFSCREEN_OCR',
      payload: { source: URL_SOURCE, languages: 'jpn', minConfidence: 0.6, ...payload },
    } as never);

  describe('ping and unknown messages', () => {
    it('answers OFFSCREEN_PING synchronously with pong', () => {
      const respond = jest.fn();
      expect(listener({ type: 'OFFSCREEN_PING' }, {}, respond)).toBe(false);
      expect(respond).toHaveBeenCalledWith({ pong: true });
    });

    it('ignores other message types without replying', () => {
      const respond = jest.fn();
      expect(listener({ type: 'GET_SETTINGS' }, {}, respond)).toBe(false);
      expect(respond).not.toHaveBeenCalled();
    });
  });

  describe('OFFSCREEN_OCR', () => {
    it('initialises the engine with extension asset paths and returns regions with image size', async () => {
      const reply = await ocr({ langPath: 'https://tessdata.test/' });

      expect(reply).toEqual({
        success: true,
        result: { regions: [{ id: 'r1', text: 'hi' }], width: 300, height: 200 },
      });
      expect(fakeEngine.initialize).toHaveBeenCalledWith({
        workerPath: 'chrome-extension://abc/tesseract/worker.min.js',
        corePath: 'chrome-extension://abc/tesseract/core/tesseract-core-simd.wasm.js',
        langPath: 'https://tessdata.test/',
        languages: 'jpn',
      });
      expect(fakeEngine.detectText).toHaveBeenCalledWith(
        { marker: 'pixels' },
        { minConfidence: 0.6 }
      );
    });

    it('defaults the traineddata host when none is supplied', async () => {
      await ocr();
      expect(fakeEngine.initialize.mock.calls[0][0].langPath).toBe('https://tessdata.default/');
    });

    it('fetches the image without credentials, decodes it on a canvas of its size and frees the bitmap', async () => {
      await ocr();
      expect(fetchMock).toHaveBeenCalledWith(URL_SOURCE.url, { credentials: 'omit' });
      expect(canvasSizes).toEqual([[300, 200]]);
      expect(ctx.drawImage).toHaveBeenCalledWith(bitmap, 0, 0);
      expect(ctx.getImageData).toHaveBeenCalledWith(0, 0, 300, 200);
      expect(bitmap.close).toHaveBeenCalledTimes(1);
    });

    it('fetches data URL sources directly', async () => {
      await ocr({ source: { kind: 'dataUrl', dataUrl: 'data:image/png;base64,QUJD' } });
      expect(fetchMock).toHaveBeenCalledWith('data:image/png;base64,QUJD', { credentials: 'omit' });
    });

    it.each([
      ['a missing source', { source: undefined }],
      ['a malformed source', { source: { kind: 'url' } }],
      ['non-string languages', { languages: 5 }],
      ['a non-numeric confidence', { minConfidence: '0.6' }],
    ])('rejects a request with %s', async (_label, bad) => {
      const reply = await ocr(bad);
      expect(reply).toEqual({ success: false, error: 'Invalid OCR request' });
      expect(fakeEngine.initialize).not.toHaveBeenCalled();
    });

    it('reports an HTTP failure fetching the image', async () => {
      fetchMock.mockResolvedValue({ ok: false, status: 403 });
      expect(await ocr()).toEqual({ success: false, error: 'Failed to fetch image (403)' });
      expect(fakeEngine.detectText).not.toHaveBeenCalled();
    });

    it('reports a missing 2d context and still closes the bitmap', async () => {
      global.OffscreenCanvas = class {
        getContext() {
          return null;
        }
      } as unknown as typeof OffscreenCanvas;
      expect(await ocr()).toEqual({ success: false, error: 'Failed to acquire 2d context' });
      expect(bitmap.close).toHaveBeenCalledTimes(1);
    });

    it('reports engine failures, including non-Error rejections', async () => {
      fakeEngine.detectText.mockRejectedValueOnce(new Error('worker crashed'));
      expect(await ocr()).toEqual({ success: false, error: 'worker crashed' });

      fakeEngine.detectText.mockRejectedValueOnce('weird');
      expect(await ocr()).toEqual({ success: false, error: 'OCR failed' });
    });

    it('runs jobs one at a time even when several arrive together, and survives a failing job', async () => {
      const order: string[] = [];
      let releaseFirst: () => void = () => undefined;
      fakeEngine.detectText
        .mockImplementationOnce(
          () =>
            new Promise((resolve) => {
              order.push('first:start');
              releaseFirst = () => {
                order.push('first:end');
                resolve([{ id: 'a' }]);
              };
            })
        )
        .mockImplementationOnce(async () => {
          order.push('second:start');
          throw new Error('second failed');
        })
        .mockImplementationOnce(async () => {
          order.push('third:start');
          return [{ id: 'c' }];
        });

      const first = ocr();
      const second = ocr();
      const third = ocr();
      await jest.advanceTimersByTimeAsync(0);
      expect(order).toEqual(['first:start']);

      releaseFirst();
      const results = await Promise.all([first, second, third]);

      expect(order).toEqual(['first:start', 'first:end', 'second:start', 'third:start']);
      expect(results[0].success).toBe(true);
      expect(results[1]).toEqual({ success: false, error: 'second failed' });
      expect(results[2].result.regions).toEqual([{ id: 'c' }]);
    });

    it('releases the OCR worker once it has been idle for 90 seconds', async () => {
      await ocr();
      await jest.advanceTimersByTimeAsync(89_999);
      expect(fakeEngine.cleanup).not.toHaveBeenCalled();
      await jest.advanceTimersByTimeAsync(1);
      expect(fakeEngine.cleanup).toHaveBeenCalledTimes(1);
    });

    it('re-arms the idle timer after a failed job too', async () => {
      fakeEngine.detectText.mockRejectedValueOnce(new Error('boom'));
      await ocr();
      await jest.advanceTimersByTimeAsync(90_000);
      expect(fakeEngine.cleanup).toHaveBeenCalledTimes(1);
    });

    it('a new job cancels a pending idle shutdown', async () => {
      await ocr();
      await jest.advanceTimersByTimeAsync(60_000);
      await ocr();
      await jest.advanceTimersByTimeAsync(60_000);
      // 120s since the first job, but only 60s since the second
      expect(fakeEngine.cleanup).not.toHaveBeenCalled();
      await jest.advanceTimersByTimeAsync(30_000);
      expect(fakeEngine.cleanup).toHaveBeenCalledTimes(1);
    });

    it('does not let a cleanup rejection escape', async () => {
      fakeEngine.cleanup.mockRejectedValue(new Error('already gone'));
      await ocr();
      await expect(jest.advanceTimersByTimeAsync(90_000)).resolves.not.toThrow();
    });
  });

  describe('OFFSCREEN_COMPOSE', () => {
    const regions = [
      {
        id: 'r1',
        text: 'src',
        boundingBox: { x: 10, y: 10, width: 120, height: 40 },
        confidence: 0.9,
        orientation: 'horizontal',
        fontSize: 16,
        language: 'ja',
      },
    ];
    const translations = [
      {
        id: 'r1',
        originalText: 'src',
        translatedText: 'Hello',
        confidence: 0.9,
        provider: 'google',
      },
    ];
    const compose = (payload: Record<string, unknown> = {}) =>
      request({
        type: 'OFFSCREEN_COMPOSE',
        payload: { source: URL_SOURCE, regions, translations, ...payload },
      } as never);

    it('draws the translations over the image and returns a PNG data URL', async () => {
      const reply = await compose({ overlay: { fontScale: 1.2 } });

      expect(reply).toEqual({ success: true, dataUrl: 'data:image/png;base64,RESULT' });
      expect(canvasSizes).toEqual([[300, 200]]);
      expect(ctx.drawImage).toHaveBeenCalledWith(bitmap, 0, 0);
      expect(ctx.fillText).toHaveBeenCalledWith('Hello', expect.any(Number), expect.any(Number));
      expect(bitmap.close).toHaveBeenCalledTimes(1);
    });

    it('applies the font scale it is given', async () => {
      const sizeFor = async (fontScale: number) => {
        ctx.fillText.mockClear();
        const fonts: string[] = [];
        Object.defineProperty(ctx, 'font', {
          configurable: true,
          set: (v: string) => fonts.push(v),
          get: () => '',
        });
        await compose({ overlay: { fontScale } });
        return Number(/(\d+)px/.exec(fonts[fonts.length - 1])?.[1]);
      };
      expect(await sizeFor(1.5)).toBeGreaterThan(await sizeFor(1));
    });

    it('uses the overlay colors and opacity it is given', async () => {
      const painted: unknown[] = [];
      const record = () => painted.push([ctx.fillStyle, ctx.globalAlpha]);
      ctx.fill.mockImplementation(record);
      ctx.fillText.mockImplementation(record);

      await compose({
        overlay: { backgroundColor: '#112233', textColor: '#ffeedd', opacity: 0.5 },
      });
      expect(painted).toEqual([
        ['#112233', 0.5],
        ['#ffeedd', 1],
      ]);
    });

    it.each([
      ['a missing source', { source: undefined }],
      ['non-array regions', { regions: 'x' }],
      ['non-array translations', { translations: {} }],
    ])('rejects a request with %s', async (_label, bad) => {
      expect(await compose(bad)).toEqual({ success: false, error: 'Invalid compose request' });
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it('reports a failed image fetch', async () => {
      fetchMock.mockResolvedValue({ ok: false, status: 404 });
      expect(await compose()).toEqual({ success: false, error: 'Failed to fetch image (404)' });
    });

    it('reports a missing 2d context', async () => {
      global.OffscreenCanvas = class {
        getContext() {
          return null;
        }
      } as unknown as typeof OffscreenCanvas;
      expect(await compose()).toEqual({ success: false, error: 'Failed to acquire 2d context' });
      expect(bitmap.close).toHaveBeenCalled();
    });

    it('reports an encoding failure from the FileReader', async () => {
      global.FileReader = class {
        onload: (() => void) | null = null;
        onerror: (() => void) | null = null;
        readAsDataURL() {
          this.onerror?.();
        }
      } as unknown as typeof FileReader;
      expect(await compose()).toEqual({ success: false, error: 'Failed to encode result' });
      expect(bitmap.close).toHaveBeenCalled();
    });

    it('falls back to a generic message for non-Error failures', async () => {
      fetchMock.mockRejectedValue('nope');
      expect(await compose()).toEqual({ success: false, error: 'Compose failed' });
    });
  });
});
