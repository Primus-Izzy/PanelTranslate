/**
 * Loads the local-file translation page script against the real local.html
 * markup and drives it with DOM events and runtime messages.
 */
import * as fs from 'fs';
import * as path from 'path';
import type { ExtensionMessage } from '@core/types';

const fakeEngine = {
  initialize: jest.fn(),
  detectText: jest.fn(),
};

jest.mock('@core/ocr', () => ({
  ...jest.requireActual('@core/ocr'),
  TesseractOCREngine: jest.fn(() => fakeEngine),
}));

const chromeAny = chrome as unknown as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const html = fs.readFileSync(
  path.join(__dirname, '../../../src/extension/local/local.html'),
  'utf8'
);
const bodyMarkup = /<body>([\s\S]*)<\/body>/
  .exec(html)![1]
  .replace(/<script[\s\S]*?<\/script>/g, '');

const flush = async () => {
  for (let i = 0; i < 30; i++) await Promise.resolve();
  await new Promise((resolve) => setTimeout(resolve, 0));
};

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

const region = (id: string, text: string) => ({
  id,
  text,
  boundingBox: { x: 0, y: 0, width: 100, height: 40 },
  confidence: 0.9,
  orientation: 'horizontal',
  fontSize: 16,
  language: 'ja',
});

describe('local file page', () => {
  let ctx: Record<string, jest.Mock>;
  let getContext: jest.Mock;
  let originalGetContext: ((...a: unknown[]) => unknown) | undefined;
  let runtimeListener: (message: ExtensionMessage) => void;
  let settingsReply: Record<string, unknown> | undefined;
  let responses: Record<string, unknown>;
  let sent: ExtensionMessage[];
  let linkClicks: HTMLAnchorElement[];
  const realFileReader = global.FileReader;
  const realCreateElement = document.createElement.bind(document);

  let engineConstructor: jest.Mock;

  function loadPage() {
    jest.isolateModules(() => {
      require('@extension/local/index');
      engineConstructor = require('@core/ocr').TesseractOCREngine;
    });
    runtimeListener = chromeAny.runtime.onMessage.addListener.mock.calls.at(-1)![0];
  }

  /** Pretend the preview image has decoded at the given natural size. */
  function sizeImage(width = 400, height = 300) {
    const img = $<HTMLImageElement>('previewImage');
    Object.defineProperty(img, 'naturalWidth', { value: width, configurable: true });
    Object.defineProperty(img, 'naturalHeight', { value: height, configurable: true });
    return img;
  }

  function pickFile(type = 'image/png', name = 'page.png') {
    const file = new File(['x'], name, { type });
    const input = $<HTMLInputElement>('fileInput');
    Object.defineProperty(input, 'files', { value: [file], configurable: true });
    input.dispatchEvent(new Event('change'));
    return file;
  }

  beforeEach(() => {
    document.body.innerHTML = bodyMarkup;
    sent = [];
    linkClicks = [];
    settingsReply = { engineMode: 'classic', defaultLanguage: 'fr' };
    responses = {};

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
    getContext = realCreateElement('canvas').getContext as unknown as jest.Mock;
    originalGetContext = getContext.getMockImplementation();
    getContext.mockImplementation(() => ctx);
    jest.spyOn(document, 'createElement').mockImplementation(((tag: string, opts?: unknown) => {
      const el = realCreateElement(tag, opts as never);
      if (tag === 'canvas') {
        (el as HTMLCanvasElement).toDataURL = jest.fn(() => 'data:image/png;base64,EXPORTED');
      }
      if (tag === 'a') {
        (el as HTMLAnchorElement).click = () => {
          linkClicks.push(el as HTMLAnchorElement);
        };
      }
      return el;
    }) as typeof document.createElement);

    global.FileReader = class {
      result: string | null = null;
      onload: (() => void) | null = null;
      readAsDataURL(file: File) {
        this.result = `data:${file.type};base64,FILE`;
        this.onload?.();
      }
    } as unknown as typeof FileReader;

    fakeEngine.initialize.mockReset().mockResolvedValue(undefined);
    fakeEngine.detectText.mockReset().mockResolvedValue([region('r1', 'こんにちは')]);

    chromeAny.runtime.onMessage.addListener.mockClear();
    chromeAny.runtime.getURL = jest.fn((p: string) => `chrome-extension://abc/${p}`);
    chromeAny.runtime.lastError = undefined;
    chromeAny.storage.local.get.mockResolvedValue({});
    chromeAny.runtime.sendMessage.mockImplementation(
      (message: ExtensionMessage, callback: (r: unknown) => void) => {
        sent.push(message);
        if (message.type === 'GET_SETTINGS') callback(settingsReply);
        else callback(responses[message.type]);
      }
    );
  });

  afterEach(() => {
    jest.restoreAllMocks();
    global.FileReader = realFileReader;
    if (originalGetContext) getContext.mockImplementation(originalGetContext);
  });

  describe('loading settings', () => {
    it('shows the engine mode and preselects the default target language', async () => {
      loadPage();
      await flush();
      expect($('modeBadge').textContent).toBe('Classic mode (Tesseract)');
      expect($<HTMLSelectElement>('targetLanguage').value).toBe('fr');
    });

    it('shows AI mode when settings say so', async () => {
      settingsReply = { engineMode: 'ai', defaultLanguage: 'de' };
      loadPage();
      await flush();
      expect($('modeBadge').textContent).toBe('AI mode');
    });

    it('falls back to classic mode when the background cannot be reached', async () => {
      chromeAny.runtime.lastError = { message: 'no receiver' };
      loadPage();
      await flush();
      expect($('modeBadge').textContent).toBe('Classic mode (Tesseract)');
      expect($<HTMLSelectElement>('targetLanguage').value).toBe('en');
    });
  });

  describe('choosing a file', () => {
    beforeEach(() => {
      loadPage();
    });

    it('shows the work area with a preview once an image is picked', () => {
      pickFile();
      expect($('dropZone').hidden).toBe(true);
      expect($('workArea').hidden).toBe(false);
      expect($<HTMLImageElement>('previewImage').src).toContain('data:image/png;base64,FILE');
      expect($('status').textContent).toBe('Ready. Pick a language and hit Translate.');
      expect($('downloadBtn').hidden).toBe(true);
    });

    it.each([
      ['a PDF', 'application/pdf'],
      ['plain text', 'text/plain'],
      ['an empty type', ''],
    ])('rejects %s', (_label, type) => {
      pickFile(type, 'file');
      expect($('workArea').hidden).toBe(true);
      expect($('status').textContent).toBe('That does not look like an image file.');
      expect($('status').className).toBe('status error');
    });

    it('does nothing harmful when the file input has no file', () => {
      const input = $<HTMLInputElement>('fileInput');
      Object.defineProperty(input, 'files', { value: [], configurable: true });
      input.dispatchEvent(new Event('change'));
      expect($('status').className).toBe('status error');
    });

    it('opens the file chooser from a click or Enter/Space on the drop zone', () => {
      const click = jest
        .spyOn($<HTMLInputElement>('fileInput'), 'click')
        .mockImplementation(() => undefined);
      $('dropZone').click();
      $('dropZone').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
      $('dropZone').dispatchEvent(new KeyboardEvent('keydown', { key: ' ' }));
      $('dropZone').dispatchEvent(new KeyboardEvent('keydown', { key: 'a' }));
      expect(click).toHaveBeenCalledTimes(3);
    });

    it('highlights the drop zone while dragging and accepts a dropped image', () => {
      const zone = $('dropZone');
      zone.dispatchEvent(new Event('dragenter', { cancelable: true }));
      expect(zone.classList.contains('drag-over')).toBe(true);
      zone.dispatchEvent(new Event('dragleave', { cancelable: true }));
      expect(zone.classList.contains('drag-over')).toBe(false);

      const drop = new Event('drop', { cancelable: true });
      Object.defineProperty(drop, 'dataTransfer', {
        value: { files: [new File(['x'], 'd.jpg', { type: 'image/jpeg' })] },
      });
      zone.dispatchEvent(drop);
      expect(drop.defaultPrevented).toBe(true);
      expect($('workArea').hidden).toBe(false);
      expect($<HTMLImageElement>('previewImage').src).toContain('image/jpeg');
    });
  });

  describe('classic translation', () => {
    beforeEach(async () => {
      loadPage();
      await flush();
      pickFile();
      sizeImage(400, 300);
      responses.TRANSLATE_TEXTS = { translations: [{ id: 'x', translatedText: 'Hello' }] };
    });

    const translate = async () => {
      $('translateBtn').click();
      await flush();
    };

    it('does nothing before an image has been chosen', async () => {
      $('resetBtn').click();
      sent.length = 0;
      await translate();
      expect(sent).toHaveLength(0);
    });

    it('runs OCR locally, sends only the text for translation and shows the result', async () => {
      await translate();

      expect(fakeEngine.initialize).toHaveBeenCalledWith(
        expect.objectContaining({
          workerPath: 'chrome-extension://abc/tesseract/worker.min.js',
          corePath: 'chrome-extension://abc/tesseract/core/tesseract-core-simd.wasm.js',
        })
      );
      expect(fakeEngine.detectText).toHaveBeenCalledWith(
        { marker: 'pixels' },
        { minConfidence: 0.6 }
      );
      expect(ctx.getImageData).toHaveBeenCalledWith(0, 0, 400, 300);

      const request = sent.find((m) => m.type === 'TRANSLATE_TEXTS')!;
      expect(request.payload).toEqual({
        texts: ['こんにちは'],
        sourceLanguage: 'auto',
        targetLanguage: 'fr',
      });
      // no image data goes to the background in classic mode
      expect(sent.some((m) => m.type === 'TRANSLATE_IMAGE')).toBe(false);

      expect($('status').textContent).toBe('Translated 1 text region.');
      expect($('status').className).toBe('status success');
      expect($('downloadBtn').hidden).toBe(false);
      expect($('translateBtn').hasAttribute('disabled')).toBe(false);
      const pair = document.querySelector('#pairs .pair')!;
      expect(pair.querySelector('.orig')!.textContent).toBe('こんにちは');
      expect(pair.querySelector('.trans')!.textContent).toBe('Hello');
      expect($('resultsList').hidden).toBe(false);
    });

    it('draws an overlay canvas over the preview sized like the image', async () => {
      await translate();
      const overlay = document.querySelector('.pt-local-overlay') as HTMLCanvasElement;
      expect(overlay).not.toBeNull();
      expect(overlay.width).toBe(400);
      expect(overlay.height).toBe(300);
      expect(overlay.style.pointerEvents).toBe('none');
      expect(ctx.fillText).toHaveBeenCalledWith('Hello', expect.any(Number), expect.any(Number));
      expect($('previewImage').parentElement!.style.position).toBe('relative');
    });

    it('follows the overlay settings, on the page and in the downloaded image', async () => {
      settingsReply = {
        ...(settingsReply as object),
        overlaySettings: { backgroundColor: '#112233', textColor: '#ffeedd', opacity: 0.5 },
      };
      const painted: unknown[] = [];
      const record = () => painted.push([ctx.fillStyle, ctx.globalAlpha]);
      ctx.fill.mockImplementation(record);
      ctx.fillText.mockImplementation(record);
      const once = [
        ['#112233', 0.5],
        ['#ffeedd', 1],
      ];

      await translate();
      expect(painted).toEqual(once);
      $('downloadBtn').click();
      expect(painted).toEqual([...once, ...once]);
    });

    it('replaces the overlay rather than stacking when translated again', async () => {
      await translate();
      await translate();
      expect(document.querySelectorAll('.pt-local-overlay')).toHaveLength(1);
    });

    it('uses a configured language override and traineddata path', async () => {
      chromeAny.storage.local.get.mockResolvedValue({
        pt_ocr_languages: 'eng+fra',
        pt_lang_path: 'https://tessdata.test/',
      });
      await translate();
      expect(fakeEngine.initialize).toHaveBeenCalledWith(
        expect.objectContaining({ languages: 'eng+fra', langPath: 'https://tessdata.test/' })
      );
    });

    it('reuses one OCR engine across translations', async () => {
      await translate();
      await translate();
      expect(engineConstructor).toHaveBeenCalledTimes(1);
      expect(fakeEngine.initialize).toHaveBeenCalledTimes(2);
    });

    it('pluralises the status for several regions', async () => {
      fakeEngine.detectText.mockResolvedValue([region('a', 'x'), region('b', 'y')]);
      responses.TRANSLATE_TEXTS = {
        translations: [
          { id: '1', translatedText: 'X' },
          { id: '2', translatedText: 'Y' },
        ],
      };
      await translate();
      expect($('status').textContent).toBe('Translated 2 text regions.');
      expect(document.querySelectorAll('#pairs .pair')).toHaveLength(2);
    });

    it('leaves a text alone that could not be translated', async () => {
      fakeEngine.detectText.mockResolvedValue([region('a', 'x'), region('b', 'y')]);
      responses.TRANSLATE_TEXTS = {
        translations: [
          { id: '1', translatedText: 'x', failed: true },
          { id: '2', translatedText: 'Y' },
        ],
      };
      await translate();
      expect($('status').textContent).toBe('Translated 1 text region.');
      expect(ctx.fillText.mock.calls.map(([text]) => text)).toEqual(['Y']);
      const pair = document.querySelector('#pairs .pair')!;
      expect(pair.querySelector('.orig')!.textContent).toBe('y');
      expect(pair.querySelector('.trans')!.textContent).toBe('Y');
    });

    it('reports when no text is found and re-enables the button', async () => {
      fakeEngine.detectText.mockResolvedValue([]);
      await translate();
      expect($('status').textContent).toBe('No text detected in this image');
      expect($('status').className).toBe('status error');
      expect($<HTMLButtonElement>('translateBtn').disabled).toBe(false);
    });

    it("shows the background's error when translation fails", async () => {
      responses.TRANSLATE_TEXTS = { error: 'Daily limit reached' };
      await translate();
      expect($('status').textContent).toBe('Daily limit reached');
      expect($<HTMLButtonElement>('translateBtn').disabled).toBe(false);
    });

    it('falls back to a generic message when there is no reply at all', async () => {
      responses.TRANSLATE_TEXTS = undefined;
      await translate();
      expect($('status').textContent).toBe('Translation failed');
    });

    it('surfaces an OCR initialisation failure', async () => {
      fakeEngine.initialize.mockRejectedValue(new Error('wasm failed to load'));
      await translate();
      expect($('status').textContent).toBe('wasm failed to load');
    });

    it('renders detected text as text, never as markup', async () => {
      fakeEngine.detectText.mockResolvedValue([region('r1', '<img src=x onerror=alert(1)>')]);
      responses.TRANSLATE_TEXTS = { translations: [{ id: 'q', translatedText: '<b>bold</b>' }] };
      await translate();
      expect(document.querySelector('#pairs img')).toBeNull();
      expect(document.querySelector('#pairs b')).toBeNull();
      expect(document.querySelector('#pairs .trans')!.textContent).toBe('<b>bold</b>');
    });
  });

  describe('AI translation', () => {
    beforeEach(async () => {
      settingsReply = { engineMode: 'ai', defaultLanguage: 'en' };
      loadPage();
      await flush();
      pickFile();
      sizeImage(400, 300);
      responses.TRANSLATE_IMAGE = { accepted: true, imageId: 'whatever' };
    });

    const start = async () => {
      $('translateBtn').click();
      await flush();
      return sent.find((m) => m.type === 'TRANSLATE_IMAGE')!;
    };

    it('hands the image to the background as a data URL with its natural size', async () => {
      const request = await start();
      expect(request.payload).toMatchObject({
        source: { kind: 'dataUrl', dataUrl: expect.stringContaining('base64,FILE') },
        naturalWidth: 400,
        naturalHeight: 300,
        targetLanguage: 'en',
        options: { sourceLanguage: 'auto', targetLanguage: 'en' },
      });
      expect($('status').textContent).toMatch(/Sending to your AI provider/);
      expect(fakeEngine.initialize).not.toHaveBeenCalled();
    });

    it('shows the result when TRANSLATION_COMPLETE arrives for the pending image', async () => {
      const request = await start();
      const imageId = (request.payload as { imageId: string }).imageId;

      runtimeListener({
        type: 'TRANSLATION_COMPLETE',
        payload: {
          imageId,
          sessionId: '',
          regions: [region('a', 'こんにちは')],
          translations: [{ id: 'a', translatedText: 'Hello' }],
        },
      } as never);

      expect($('status').textContent).toBe('Translated 1 text region.');
      expect(document.querySelector('#pairs .trans')!.textContent).toBe('Hello');
      expect($('downloadBtn').hidden).toBe(false);
    });

    it('ignores results for other images', async () => {
      await start();
      runtimeListener({
        type: 'TRANSLATION_COMPLETE',
        payload: { imageId: 'someone-else', regions: [region('a', 'x')], translations: [] },
      } as never);
      expect(document.querySelectorAll('#pairs .pair')).toHaveLength(0);
      expect($('status').textContent).toMatch(/Sending to your AI provider/);
    });

    it('shows the error and re-enables Translate when the pending image fails', async () => {
      const request = await start();
      const imageId = (request.payload as { imageId: string }).imageId;

      runtimeListener({
        type: 'ERROR',
        payload: { error: 'AI mode needs a key', code: 'TRANSLATION_FAILED', details: { imageId } },
      } as never);

      expect($('status').textContent).toBe('AI mode needs a key');
      expect($('status').className).toBe('status error');
      expect($<HTMLButtonElement>('translateBtn').disabled).toBe(false);
    });

    it('uses a generic message when the error has no text, and ignores errors for other images', async () => {
      const request = await start();
      const imageId = (request.payload as { imageId: string }).imageId;

      runtimeListener({
        type: 'ERROR',
        payload: { error: '', code: 'X', details: { imageId: 'other' } },
      } as never);
      expect($('status').className).not.toContain('error');

      runtimeListener({
        type: 'ERROR',
        payload: { error: '', code: 'X', details: { imageId } },
      } as never);
      expect($('status').textContent).toBe('Translation failed');
    });

    it('reports a rejected request immediately', async () => {
      responses.TRANSLATE_IMAGE = { error: 'Too busy' };
      await start();
      expect($('status').textContent).toBe('Too busy');
      expect($<HTMLButtonElement>('translateBtn').disabled).toBe(false);
    });

    it('reports a missing acknowledgement', async () => {
      responses.TRANSLATE_IMAGE = undefined;
      await start();
      expect($('status').textContent).toBe('Background rejected the request');
    });

    it('ignores unrelated runtime messages', () => {
      expect(() => runtimeListener({ type: 'SETTINGS_CHANGED' })).not.toThrow();
    });
  });

  describe('download and reset', () => {
    beforeEach(async () => {
      loadPage();
      await flush();
      pickFile();
      sizeImage();
      responses.TRANSLATE_TEXTS = { translations: [{ id: 'x', translatedText: 'Hello' }] };
      $('translateBtn').click();
      await flush();
    });

    it('downloads a PNG of the image with the translation drawn on it', () => {
      ctx.fillText.mockClear();
      $('downloadBtn').click();

      expect(ctx.drawImage).toHaveBeenCalled();
      expect(ctx.fillText).toHaveBeenCalledWith('Hello', expect.any(Number), expect.any(Number));
      expect(linkClicks).toHaveLength(1);
      expect(linkClicks[0].download).toBe('paneltranslate-result.png');
      expect(linkClicks[0].href).toBe('data:image/png;base64,EXPORTED');
    });

    it('reset returns to the drop zone and forgets the result', () => {
      $('resetBtn').click();
      expect($('workArea').hidden).toBe(true);
      expect($('dropZone').hidden).toBe(false);
      expect(document.querySelector('.pt-local-overlay')).toBeNull();
      expect($('status').textContent).toBe('');

      // nothing left to download
      $('downloadBtn').click();
      expect(linkClicks).toHaveLength(0);
    });

    it('a new image clears the previous results', () => {
      pickFile('image/jpeg', 'next.jpg');
      expect($('pairs').innerHTML).toBe('');
      expect($('resultsList').hidden).toBe(true);
      expect($('downloadBtn').hidden).toBe(true);
      expect(document.querySelector('.pt-local-overlay')).toBeNull();
    });
  });
});
