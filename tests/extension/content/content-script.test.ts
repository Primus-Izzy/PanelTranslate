/**
 * Boots the real content script (src/extension/content/index.ts) and drives it
 * through the runtime messages the background sends, plus DOM events.
 */
import type { ExtensionMessage } from '@core/types';

type Listener = (
  message: ExtensionMessage,
  sender: unknown,
  sendResponse: (response?: unknown) => void
) => boolean;

const chromeAny = chrome as unknown as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

const flush = async () => {
  for (let i = 0; i < 40; i++) await Promise.resolve();
  await new Promise((resolve) => setTimeout(resolve, 0));
};

const region = (id = 'r1') => ({
  id,
  text: 'こんにちは',
  boundingBox: { x: 10, y: 10, width: 100, height: 40 },
  confidence: 0.9,
  orientation: 'horizontal',
  fontSize: 16,
  language: 'ja',
});

const translation = (id = 'r1') => ({
  id,
  originalText: 'こんにちは',
  translatedText: 'Hello',
  confidence: 0.9,
  provider: 'google',
});

describe('content script', () => {
  let listener: Listener;
  let sent: ExtensionMessage[];
  let replies: Record<string, unknown>;
  let ctx: Record<string, jest.Mock>;
  let getContext: jest.Mock;
  let originalGetContext: ((...a: unknown[]) => unknown) | undefined;
  let taintCanvas: boolean;
  const realCreateElement = document.createElement.bind(document);

  function boot() {
    chromeAny.runtime.onMessage.addListener.mockClear();
    jest.isolateModules(() => {
      require('@extension/content/index');
    });
    listener = chromeAny.runtime.onMessage.addListener.mock.calls.at(-1)?.[0];
  }

  /** Deliver a background message and resolve with the content script's reply. */
  function deliver(message: ExtensionMessage): Promise<any> {
    // eslint-disable-line @typescript-eslint/no-explicit-any
    return new Promise((resolve) => {
      listener(message, {}, resolve);
    });
  }

  function addImage(
    attrs: { src?: string; width?: number; height?: number; className?: string } = {}
  ): HTMLImageElement {
    const img = realCreateElement('img');
    img.setAttribute('src', attrs.src ?? `https://cdn.example.net/p/${document.images.length}.png`);
    if (attrs.className) img.className = attrs.className;
    const w = attrs.width ?? 800;
    const h = attrs.height ?? 1200;
    Object.defineProperty(img, 'naturalWidth', { value: w, configurable: true });
    Object.defineProperty(img, 'naturalHeight', { value: h, configurable: true });
    img.width = w;
    img.height = h;
    img.getBoundingClientRect = () =>
      ({ top: 0, left: 0, width: 400, height: 600, right: 400, bottom: 600 }) as DOMRect;
    document.body.appendChild(img);
    return img;
  }

  const sentOfType = (type: string) => sent.filter((m) => m.type === type);
  const q = (selector: string) => document.querySelector(selector) as HTMLElement | null;
  const imageIdOf = (img: HTMLImageElement) => img.getAttribute('data-paneltranslate-id')!;

  /** Start a translation for an image through the context-menu path and return its id. */
  async function startTranslation(img: HTMLImageElement, targetLanguage?: string) {
    await deliver({
      type: 'TRANSLATE_CONTEXT_IMAGE',
      payload: { srcUrl: img.src, targetLanguage },
    } as never);
    return imageIdOf(img);
  }

  const complete = (imageId: string, count = 1) =>
    deliver({
      type: 'TRANSLATION_COMPLETE',
      payload: {
        imageId,
        sessionId: '',
        translations: Array.from({ length: count }, (_, i) => translation(`r${i}`)),
        regions: Array.from({ length: count }, (_, i) => region(`r${i}`)),
      },
    } as never);

  const fail = (imageId: string | undefined, code: string, error = 'Something broke', extra = {}) =>
    deliver({
      type: 'ERROR',
      payload: { error, code, details: imageId ? { imageId, ...extra } : undefined },
    } as never);

  beforeAll(() => {
    (global as Record<string, unknown>).CSS = {
      escape: (value: string) => value.replace(/[^a-zA-Z0-9_-]/g, (c) => `\\${c}`),
    };
  });

  beforeEach(() => {
    document.body.innerHTML = '';
    document.head.innerHTML = '';
    sent = [];
    taintCanvas = false;
    replies = {
      GET_SETTINGS: { defaultLanguage: 'fr', overlaySettings: { backgroundColor: '#eeeeee' } },
      GET_SITE_AUTO_TRANSLATE_STATUS: { enabled: false },
      TRANSLATE_IMAGE: { accepted: true },
      SAVE_TRANSLATED_IMAGE: { success: true },
    };

    ctx = {
      drawImage: jest.fn(),
      getImageData: jest.fn(() => ({
        data: new Uint8ClampedArray(100 * 100 * 4),
        width: 100,
        height: 100,
      })),
      clearRect: jest.fn(),
      fillRect: jest.fn(),
      fillText: jest.fn(),
      measureText: jest.fn((t: string) => ({ width: t.length * 6 })),
      save: jest.fn(),
      restore: jest.fn(),
      scale: jest.fn(),
      translate: jest.fn(),
      rotate: jest.fn(),
    };
    getContext = realCreateElement('canvas').getContext as unknown as jest.Mock;
    originalGetContext = getContext.getMockImplementation();
    getContext.mockImplementation(() => ctx);
    jest.spyOn(document, 'createElement').mockImplementation(((tag: string, opts?: unknown) => {
      const el = realCreateElement(tag, opts as never);
      if (tag === 'canvas') {
        (el as HTMLCanvasElement).toDataURL = jest.fn(() => {
          if (taintCanvas) throw new Error('SecurityError: tainted canvas');
          return 'data:image/png;base64,PIXELS';
        });
      }
      return el;
    }) as typeof document.createElement);

    chromeAny.runtime.id = 'test-extension-id';
    chromeAny.runtime.lastError = undefined;
    chromeAny.runtime.sendMessage.mockImplementation(
      (message: ExtensionMessage, callback?: (r: unknown) => void) => {
        sent.push(message);
        callback?.(replies[message.type]);
      }
    );
    window.history.pushState({}, '', '/');
  });

  afterEach(() => {
    jest.restoreAllMocks();
    jest.useRealTimers();
    if (originalGetContext) getContext.mockImplementation(originalGetContext);
    delete chromeAny.runtime.id;
  });

  describe('startup', () => {
    it('loads settings, checks the site auto-translate status and announces itself', async () => {
      boot();
      await flush();

      expect(sent.map((m) => m.type)).toEqual([
        'GET_SETTINGS',
        'GET_SITE_AUTO_TRANSLATE_STATUS',
        'CONTENT_SCRIPT_READY',
      ]);
      expect(sent[1].payload).toEqual({ hostname: 'localhost' });
      expect(sent[2].payload).toEqual({ url: window.location.href });
    });

    it('does nothing when the extension context is already gone', () => {
      delete chromeAny.runtime.id;
      boot();
      expect(listener).toBeUndefined();
      expect(sent).toHaveLength(0);
    });

    it('starts auto-translate at once on a site where it is enabled', async () => {
      replies.GET_SITE_AUTO_TRANSLATE_STATUS = { enabled: true };
      addImage({ className: 'manga-page' });
      boot();
      await flush();
      expect(sentOfType('TRANSLATE_IMAGE')).toHaveLength(1);
      expect(sentOfType('TRANSLATE_IMAGE')[0].payload).toMatchObject({
        options: { sourceLanguage: 'auto', targetLanguage: 'fr' },
      });
    });
  });

  describe('translating an image', () => {
    beforeEach(async () => {
      boot();
      await flush();
      sent.length = 0;
    });

    it('sends the pixels the page already has, the natural size and the default language', async () => {
      const img = addImage({ width: 700, height: 1000 });
      const reply = await deliver({
        type: 'TRANSLATE_CONTEXT_IMAGE',
        payload: { srcUrl: img.src },
      } as never);

      expect(reply).toEqual({ success: true });
      const [request] = sentOfType('TRANSLATE_IMAGE');
      expect(request.payload).toMatchObject({
        imageId: imageIdOf(img),
        source: { kind: 'dataUrl', dataUrl: 'data:image/png;base64,PIXELS' },
        naturalWidth: 700,
        naturalHeight: 1000,
        targetLanguage: 'fr',
        options: { sourceLanguage: 'auto', targetLanguage: 'fr' },
      });
      expect(q('.paneltranslate-indicator')).not.toBeNull();
    });

    it('lets the message choose the target language', async () => {
      const img = addImage();
      await startTranslation(img, 'ko');
      expect(sentOfType('TRANSLATE_IMAGE')[0].payload).toMatchObject({ targetLanguage: 'ko' });
      expect(sentOfType('GET_SETTINGS')).toHaveLength(0);
    });

    it('falls back to the URL when the canvas is tainted by a cross-origin image', async () => {
      taintCanvas = true;
      const img = addImage({ src: 'https://other.example/p.png' });
      await startTranslation(img);
      expect(sentOfType('TRANSLATE_IMAGE')[0].payload).toMatchObject({
        source: { kind: 'url', url: 'https://other.example/p.png' },
      });
    });

    it('falls back to the URL for an image that has not decoded yet', async () => {
      const img = addImage();
      Object.defineProperty(img, 'naturalWidth', { value: 0 });
      img.width = 0;
      await startTranslation(img);
      expect(sentOfType('TRANSLATE_IMAGE')[0].payload).toMatchObject({
        source: { kind: 'url', url: img.src },
      });
    });

    it('ignores unknown images and malformed messages', async () => {
      addImage();
      await deliver({
        type: 'TRANSLATE_CONTEXT_IMAGE',
        payload: { srcUrl: 'https://nope/x.png' },
      } as never);
      await deliver({ type: 'TRANSLATE_CONTEXT_IMAGE', payload: { srcUrl: 42 } } as never);
      await deliver({ type: 'TRANSLATE_CONTEXT_IMAGE' } as never);
      expect(sentOfType('TRANSLATE_IMAGE')).toHaveLength(0);
    });

    it('does not dispatch the same image twice while it is being translated', async () => {
      const img = addImage();
      await startTranslation(img);
      await startTranslation(img);
      expect(sentOfType('TRANSLATE_IMAGE')).toHaveLength(1);
    });

    it('cleans up the indicator when the background rejects or never answers', async () => {
      const img = addImage();
      replies.TRANSLATE_IMAGE = { error: 'nope' };
      await startTranslation(img);
      expect(q('.paneltranslate-indicator')).toBeNull();

      replies.TRANSLATE_IMAGE = undefined;
      await startTranslation(img);
      expect(q('.paneltranslate-indicator')).toBeNull();
      expect(sentOfType('TRANSLATE_IMAGE')).toHaveLength(2);
    });
  });

  describe('results', () => {
    let img: HTMLImageElement;
    let imageId: string;

    beforeEach(async () => {
      boot();
      await flush();
      img = addImage();
      imageId = await startTranslation(img);
      sent.length = 0;
    });

    it('draws the overlay after the image, swaps the spinner for a success badge and replies ok', async () => {
      const reply = await complete(imageId, 2);

      expect(reply).toEqual({ success: true });
      expect(img.nextElementSibling!.classList.contains('paneltranslate-overlay')).toBe(true);
      expect(q('.paneltranslate-indicator')).toBeNull();
      expect(q('.paneltranslate-complete')!.textContent).toContain('2 texts translated');
      expect(ctx.fillText).toHaveBeenCalledWith('Hello', expect.any(Number), expect.any(Number));
    });

    it('applies the overlay preferences the background sent at startup', async () => {
      const fills: string[] = [];
      Object.defineProperty(ctx, 'fillStyle', {
        configurable: true,
        set: (v: string) => fills.push(v),
        get: () => fills[fills.length - 1],
      });
      await complete(imageId);
      // GET_SETTINGS in beforeAll of this suite returned backgroundColor #eeeeee
      expect(fills).toContain('#eeeeee');
    });

    it('skips a result whose image is no longer on the page', async () => {
      const reply = await complete('img_gone');
      expect(reply).toEqual({ success: true });
      expect(q('.paneltranslate-overlay')).toBeNull();
      expect(console.warn).toHaveBeenCalledWith(
        'Image element not found for translation:',
        'img_gone'
      );
    });

    it('does not translate an already translated image again, but "translate again" forces it', async () => {
      await complete(imageId);
      sent.length = 0;

      await deliver({ type: 'TRANSLATE_CONTEXT_IMAGE', payload: { srcUrl: img.src } } as never);

      // the explicit request cleared the old overlay and re-sent the image
      expect(sentOfType('TRANSLATE_IMAGE')).toHaveLength(1);
      expect(img.nextElementSibling?.classList.contains('paneltranslate-overlay') ?? false).toBe(
        false
      );
    });

    it('Save sends the regions and page URL to the background and confirms in-page', async () => {
      await complete(imageId);
      sent.length = 0;

      (q('.paneltranslate-save-btn') as HTMLButtonElement).click();
      await flush();

      const [save] = sentOfType('SAVE_TRANSLATED_IMAGE');
      expect(save.payload).toMatchObject({
        source: { kind: 'dataUrl' },
        regions: [expect.objectContaining({ id: 'r0' })],
        translations: [expect.objectContaining({ translatedText: 'Hello' })],
        pageUrl: window.location.href,
      });
      expect(q('.paneltranslate-message-success')!.textContent).toContain(
        'Saved to Downloads/PanelTranslate'
      );
    });

    it('Save shows the failure reason when the background could not save', async () => {
      replies.SAVE_TRANSLATED_IMAGE = { success: false, error: 'canvas exploded' };
      await complete(imageId);
      (q('.paneltranslate-save-btn') as HTMLButtonElement).click();
      await flush();
      expect(q('.paneltranslate-error-message')!.textContent).toBe('canvas exploded');
      expect(q('.paneltranslate-error-code')!.textContent).toBe('Error: SAVE_FAILED');
    });

    it('toggles between the translation and the original without destroying overlays', async () => {
      await complete(imageId);
      const overlay = img.nextElementSibling as HTMLElement;

      await deliver({ type: 'TOGGLE_ORIGINAL_VIEW' } as never);
      expect(overlay.style.display).toBe('none');
      expect(q('.paneltranslate-message-info')!.textContent).toContain('Showing original');

      await deliver({ type: 'TOGGLE_ORIGINAL_VIEW' } as never);
      expect(overlay.style.display).toBe('');
    });

    it('keeps new results hidden while the original is showing', async () => {
      await deliver({ type: 'TOGGLE_ORIGINAL_VIEW' } as never);
      await complete(imageId);
      expect((img.nextElementSibling as HTMLElement).style.display).toBe('none');
    });
  });

  describe('errors', () => {
    let img: HTMLImageElement;
    let imageId: string;

    beforeEach(async () => {
      boot();
      await flush();
      img = addImage();
      imageId = await startTranslation(img);
      sent.length = 0;
    });

    it('shows an error with a Retry button that re-sends the same image', async () => {
      await fail(imageId, 'TRANSLATION_FAILED', 'Provider said no');

      expect(q('.paneltranslate-indicator')).toBeNull();
      expect(q('.paneltranslate-error-message')!.textContent).toBe('Provider said no');
      expect(q('.paneltranslate-error-code')!.textContent).toBe('Error: TRANSLATION_FAILED');

      (q('.paneltranslate-action-btn') as HTMLButtonElement).click();
      await flush();
      expect(q('.paneltranslate-error')).toBeNull();
      expect(sentOfType('TRANSLATE_IMAGE')).toHaveLength(1);
    });

    it('shows a quiet info note, not an error, when an image has no text', async () => {
      await fail(imageId, 'NO_TEXT', 'No text detected in image');
      expect(q('.paneltranslate-error')).toBeNull();
      expect(q('.paneltranslate-message-info')!.textContent).toContain(
        'No text found in this image'
      );
    });

    it('shows the error without Retry for a reached usage limit', async () => {
      await fail(imageId, 'LIMIT_REACHED', 'Daily limit of 1 images reached.', {
        retryAfterMs: 5000,
      });
      expect(q('.paneltranslate-error-message')!.textContent).toBe(
        'Daily limit of 1 images reached.'
      );
      expect(q('.paneltranslate-action-btn')).toBeNull();
    });

    it('shows a plain error when the failing image is not identifiable', async () => {
      await fail(undefined, 'TRANSLATION_FAILED', 'Unknown failure');
      expect(q('.paneltranslate-error-message')!.textContent).toBe('Unknown failure');
      expect(q('.paneltranslate-action-btn')).toBeNull();
    });

    it('allows the image to be translated again after a failure', async () => {
      await fail(imageId, 'TRANSLATION_FAILED');
      await startTranslation(img);
      expect(sentOfType('TRANSLATE_IMAGE')).toHaveLength(1);
    });

    it('a render failure is reported as RENDER_FAILED', async () => {
      // make drawing throw
      ctx.fillRect.mockImplementation(() => {
        throw new Error('canvas broke');
      });
      await complete(imageId);
      expect(q('.paneltranslate-error-code')!.textContent).toBe('Error: RENDER_FAILED');
    });
  });

  describe('usage limit and auto mode', () => {
    it('stops auto-translate from queueing more images after a limit error, until limits change', async () => {
      boot();
      await flush();
      const first = addImage({ className: 'manga-page' });
      const id = await startTranslation(first);
      await fail(id, 'LIMIT_REACHED', 'Limit', { retryAfterMs: 60_000 });
      sent.length = 0;

      addImage({ className: 'manga-page' });
      await deliver({ type: 'TOGGLE_AUTO_TRANSLATE' } as never);
      // auto mode enabled but blocked: nothing is dispatched for the existing images
      expect(sentOfType('TRANSLATE_IMAGE')).toHaveLength(0);
      await deliver({ type: 'TOGGLE_AUTO_TRANSLATE' } as never);

      await deliver({
        type: 'SETTINGS_CHANGED',
        payload: { settings: { rateLimits: { dailyLimit: 500 } } },
      } as never);
      await deliver({ type: 'TOGGLE_AUTO_TRANSLATE' } as never);
      expect(sentOfType('TRANSLATE_IMAGE').length).toBeGreaterThan(0);
    });

    it('toggling auto-translate announces the state and starts or stops the detectors', async () => {
      boot();
      await flush();
      addImage({ className: 'manga-page' });

      await deliver({ type: 'TOGGLE_AUTO_TRANSLATE' } as never);
      expect(q('.paneltranslate-message')!.textContent).toContain(
        'Auto-translate enabled for this page'
      );
      expect(sentOfType('TRANSLATE_IMAGE')).toHaveLength(1);
      const observer = (MutationObserver as unknown as jest.Mock).mock.results[0].value;
      expect(observer.observe).toHaveBeenCalled();

      await deliver({ type: 'TOGGLE_AUTO_TRANSLATE' } as never);
      expect(document.body.textContent).toContain('Auto-translate disabled for this page');
      expect(observer.disconnect).toHaveBeenCalled();
    });

    it('AUTO_TRANSLATE_ENABLED starts auto mode', async () => {
      boot();
      await flush();
      addImage({ className: 'manga-page' });
      await deliver({ type: 'AUTO_TRANSLATE_ENABLED' } as never);
      expect(sentOfType('TRANSLATE_IMAGE')).toHaveLength(1);
    });

    it('auto mode skips images the detector judges to have no text', async () => {
      boot();
      await flush();
      // mid-grey pixels: no contrast. The wrapper class makes the context check say
      // "not a content area", so neither signal finds text.
      const grey = new Uint8ClampedArray(100 * 100 * 4).fill(128);
      ctx.getImageData.mockReturnValue({ data: grey, width: 100, height: 100 });
      const wrapper = realCreateElement('div');
      wrapper.className = 'adslot';
      document.body.appendChild(wrapper);
      wrapper.appendChild(addImage({ src: 'https://cdn.example.net/promo.png' }));
      const manga = addImage({ className: 'manga-page', src: 'https://cdn.example.net/page.png' });
      sent.length = 0;

      await deliver({ type: 'AUTO_TRANSLATE_ENABLED' } as never);

      const ids = sentOfType('TRANSLATE_IMAGE').map(
        (m) => (m.payload as { imageId: string }).imageId
      );
      expect(ids).toEqual([imageIdOf(manga)]);
    });

    it('translates images that load later, but only substantial ones, once auto mode is on', async () => {
      boot();
      await flush();
      await deliver({ type: 'AUTO_TRANSLATE_ENABLED' } as never);
      sent.length = 0;
      const onMutation = (MutationObserver as unknown as jest.Mock).mock.calls[0][0] as (
        records: Array<{ type: string; addedNodes: Node[] }>
      ) => void;

      const loaded = (className: string, w: number, h: number) => {
        const img = addImage({ className, width: w, height: h });
        Object.defineProperty(img, 'complete', { value: true });
        return img;
      };
      const page = loaded('manga-page', 900, 1400);
      const thumb = loaded('manga-page', 100, 100);
      onMutation([{ type: 'childList', addedNodes: [page, thumb] }]);
      await flush();

      const ids = sentOfType('TRANSLATE_IMAGE').map(
        (m) => (m.payload as { imageId: string }).imageId
      );
      expect(ids).toEqual([imageIdOf(page)]);
    });

    it('does not react to late-loading images while auto mode is off', async () => {
      boot();
      await flush();
      const onMutation = (MutationObserver as unknown as jest.Mock).mock.calls[0][0] as (
        records: Array<{ type: string; addedNodes: Node[] }>
      ) => void;
      const img = addImage({ className: 'manga-page' });
      Object.defineProperty(img, 'complete', { value: true });
      onMutation([{ type: 'childList', addedNodes: [img] }]);
      await flush();
      expect(sentOfType('TRANSLATE_IMAGE')).toHaveLength(0);
    });

    describe('following the settings', () => {
      const settingsChanged = (settings: Record<string, unknown>) =>
        deliver({ type: 'SETTINGS_CHANGED', payload: { settings } } as never);
      const announced = () => q('.paneltranslate-message-text')?.textContent ?? '';
      const here = window.location.hostname;

      it('starts when this site is added to the list and stops when it is removed', async () => {
        boot();
        await flush();
        addImage({ className: 'manga-page' });

        await settingsChanged({ autoTranslateSites: ['other.example.org', here] });
        expect(announced()).toContain('Auto-translate enabled for this page');
        expect(sentOfType('TRANSLATE_IMAGE')).toHaveLength(1);

        await settingsChanged({ autoTranslateSites: ['other.example.org'] });
        expect(document.body.textContent).toContain('Auto-translate disabled for this page');
      });

      it('keeps going when something else is changed', async () => {
        replies.GET_SITE_AUTO_TRANSLATE_STATUS = { enabled: true };
        boot();
        await flush();
        await settingsChanged({ autoTranslateSites: [here], defaultLanguage: 'ja' });
        expect(document.body.textContent).not.toContain('Auto-translate disabled');

        // still on: this is what switches it off
        await deliver({ type: 'TOGGLE_AUTO_TRANSLATE' } as never);
        expect(announced()).toContain('Auto-translate disabled for this page');
      });

      it('leaves a page alone where the shortcut switched it on or off', async () => {
        boot();
        await flush();
        await deliver({ type: 'TOGGLE_AUTO_TRANSLATE' } as never); // on, for this page only
        await settingsChanged({ autoTranslateSites: ['other.example.org'] });
        expect(document.body.textContent).not.toContain('Auto-translate disabled');
      });

      it('does not start again where the shortcut switched it off', async () => {
        replies.GET_SITE_AUTO_TRANSLATE_STATUS = { enabled: true };
        boot();
        await flush();
        await deliver({ type: 'TOGGLE_AUTO_TRANSLATE' } as never); // off, for this page only
        addImage({ className: 'manga-page' });
        await settingsChanged({ autoTranslateSites: [here], defaultLanguage: 'ja' });
        expect(sentOfType('TRANSLATE_IMAGE')).toHaveLength(0);
      });

      it('ignores a message without settings', async () => {
        boot();
        await flush();
        expect(await deliver({ type: 'SETTINGS_CHANGED', payload: {} } as never)).toEqual({
          success: true,
        });
        expect(await deliver({ type: 'SETTINGS_CHANGED' } as never)).toEqual({ success: true });
        expect(q('.paneltranslate-message')).toBeNull();
      });

      it('says nothing when auto mode is already on', async () => {
        boot();
        await flush();
        await deliver({ type: 'AUTO_TRANSLATE_ENABLED' } as never);
        await deliver({ type: 'AUTO_TRANSLATE_ENABLED' } as never);
        expect(document.querySelectorAll('.paneltranslate-message')).toHaveLength(1);
      });

      it('shows a new display mode on translated images without translating again', async () => {
        boot();
        await flush();
        const img = addImage();
        await complete(await startTranslation(img));
        sent.length = 0;
        ctx.drawImage.mockClear();
        expect(img.style.width).toBe('');

        await settingsChanged({ overlaySettings: { mode: 'side-by-side' } });

        // room for two, with the picture drawn into the overlay
        expect(img.style.width).not.toBe('');
        expect(ctx.drawImage).toHaveBeenCalledTimes(1);
        expect(document.querySelectorAll('.paneltranslate-overlay')).toHaveLength(1);
        expect(sentOfType('TRANSLATE_IMAGE')).toHaveLength(0);
      });

      it('keeps the original showing when the appearance changes meanwhile', async () => {
        boot();
        await flush();
        await complete(await startTranslation(addImage()));
        await deliver({ type: 'TOGGLE_ORIGINAL_VIEW' } as never);
        await settingsChanged({ overlaySettings: { mode: 'replace' } });
        expect(q('.paneltranslate-overlay')!.style.display).toBe('none');
      });

      it('shows it on an image the page had taken out, once that is back', async () => {
        boot();
        await flush();
        const img = addImage();
        await complete(await startTranslation(img));
        img.remove();
        ctx.drawImage.mockClear();
        await settingsChanged({ overlaySettings: { mode: 'replace' } });
        expect(ctx.drawImage).not.toHaveBeenCalled();

        document.body.append(img);
        (ResizeObserver as unknown as jest.Mock).mock.calls.at(-1)![0]();
        expect(ctx.drawImage).toHaveBeenCalledTimes(1);
        expect(img.nextElementSibling!.classList.contains('paneltranslate-overlay')).toBe(true);
      });
    });
  });

  /** Many readers show every page of a chapter in the same <img>. */
  describe('when the page shows another picture in the same image', () => {
    let img: HTMLImageElement;

    beforeEach(async () => {
      boot();
      await flush();
      img = addImage({ src: 'https://cdn.example.net/ch/1.png' });
      sent.length = 0;
    });

    const turnPage = (src = 'https://cdn.example.net/ch/2.png', event = 'load') => {
      img.setAttribute('src', src);
      img.dispatchEvent(new Event(event));
    };

    it.each(['load', 'error'])('takes the old translation away on %s', async (event) => {
      await complete(await startTranslation(img));
      expect(q('.paneltranslate-overlay')).not.toBeNull();

      turnPage(undefined, event);

      expect(q('.paneltranslate-overlay')).toBeNull();
      expect(img.hasAttribute('data-paneltranslate-id')).toBe(false);
    });

    it('keeps the translation when the same picture loads again', async () => {
      await complete(await startTranslation(img));
      img.dispatchEvent(new Event('load'));
      expect(q('.paneltranslate-overlay')).not.toBeNull();
    });

    it('does not put a late answer on the new picture', async () => {
      const first = await startTranslation(img);
      turnPage();
      expect(q('.paneltranslate-indicator')).toBeNull();

      await complete(first);

      expect(q('.paneltranslate-overlay')).toBeNull();
    });

    it('does not put a late answer on a picture that is still loading', async () => {
      const first = await startTranslation(img);
      img.setAttribute('src', 'https://cdn.example.net/ch/2.png'); // no load event yet
      await complete(first);
      expect(q('.paneltranslate-overlay')).toBeNull();
    });

    it('translates the new picture under an id of its own', async () => {
      const first = await startTranslation(img);
      await complete(first);
      turnPage();

      const second = await startTranslation(img);

      expect(second).not.toBe(first);
      expect(sentOfType('TRANSLATE_IMAGE')).toHaveLength(2);
      await complete(second);
      expect(document.querySelectorAll('.paneltranslate-overlay')).toHaveLength(1);
    });

    it('translates the new picture by itself in auto mode', async () => {
      await deliver({ type: 'AUTO_TRANSLATE_ENABLED' } as never);
      await complete(imageIdOf(img));
      Object.defineProperty(img, 'complete', { value: true });
      sent.length = 0;

      turnPage();
      await flush();

      expect(sentOfType('TRANSLATE_IMAGE')).toHaveLength(1);
    });

    it('does not take a copy the page made for the translated image', async () => {
      const id = await startTranslation(img);
      await complete(id);
      const copy = img.cloneNode() as HTMLImageElement; // carries the id along
      copy.setAttribute('src', 'https://cdn.example.net/ch/9.png');
      document.body.appendChild(copy);

      await startTranslation(copy);

      expect(imageIdOf(copy)).not.toBe(id);
      expect(img.nextElementSibling!.classList.contains('paneltranslate-overlay')).toBe(true);
    });

    it('still waits for an image that the page copies while it is being translated', async () => {
      const run = deliver({ type: 'TRANSLATE_ALL_IMAGES' } as never);
      await flush();
      const copy = img.cloneNode() as HTMLImageElement;
      copy.setAttribute('src', 'https://cdn.example.net/ch/9.png');
      document.body.appendChild(copy);
      await startTranslation(copy);

      await complete(imageIdOf(img));
      await run;
      expect(document.body.textContent).toContain('Translated 1 image');
    });
  });

  describe('translate all images', () => {
    beforeEach(async () => {
      boot();
      await flush();
      sent.length = 0;
    });

    it('tells the user when the page has nothing to translate', async () => {
      await deliver({ type: 'TRANSLATE_ALL_IMAGES' } as never);
      expect(q('.paneltranslate-message-text')!.textContent).toContain(
        'No translatable images found'
      );
    });

    it('translates every substantial image and reports the real outcome', async () => {
      const big = addImage({ width: 900, height: 1400 });
      addImage({ width: 120, height: 120 }); // thumbnail: below the "primary content" bar

      const run = deliver({ type: 'TRANSLATE_ALL_IMAGES' } as never);
      await flush();

      expect(sentOfType('TRANSLATE_IMAGE')).toHaveLength(1);
      expect(q('.paneltranslate-progress-message')!.textContent).toContain('Translating 1 images');

      await complete(imageIdOf(big));
      expect(await run).toEqual({ success: true });
      expect(document.body.textContent).toContain('Translated 1 image');
      expect(q('.paneltranslate-progress-container')!.style.display).toBe('none');
    });

    it('counts failures in the summary', async () => {
      const big = addImage({ width: 900, height: 1400 });
      const run = deliver({ type: 'TRANSLATE_ALL_IMAGES' } as never);
      await flush();
      await fail(imageIdOf(big), 'TRANSLATION_FAILED');
      await run;
      expect(document.body.textContent).toContain('Translated 0 of 1 images; 1 failed');
    });

    it('treats a text-free image as done, not failed', async () => {
      const big = addImage({ width: 900, height: 1400 });
      const run = deliver({ type: 'TRANSLATE_ALL_IMAGES' } as never);
      await flush();
      await fail(imageIdOf(big), 'NO_TEXT');
      await run;
      expect(document.body.textContent).toContain('Translated 1 image');
    });

    it('falls back to all processable images when none is substantial', async () => {
      const small = addImage({ width: 300, height: 300 });
      const run = deliver({ type: 'TRANSLATE_ALL_IMAGES' } as never);
      await flush();
      expect(sentOfType('TRANSLATE_IMAGE')).toHaveLength(1);
      await complete(imageIdOf(small));
      await run;
    });

    it('GET_PAGE_INFO counts what there is to translate and what has been translated', async () => {
      const big = addImage({ width: 900, height: 1400 });
      addImage({ width: 120, height: 120 });
      expect(await deliver({ type: 'GET_PAGE_INFO' } as never)).toEqual({
        success: true,
        processableImages: 2,
        primaryImages: 1,
        translatedImages: 0,
        translatedTexts: 0,
      });

      await complete(await startTranslation(big), 4);
      expect(await deliver({ type: 'GET_PAGE_INFO' } as never)).toMatchObject({
        translatedImages: 1,
        translatedTexts: 4,
      });
    });
  });

  describe('keyboard shortcut routes and context menu', () => {
    beforeEach(async () => {
      boot();
      await flush();
      sent.length = 0;
    });

    it('TRANSLATE_CURRENT_IMAGE translates the last right-clicked image', async () => {
      const img = addImage();
      img.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true }));

      await deliver({ type: 'TRANSLATE_CURRENT_IMAGE' } as never);

      expect(sentOfType('TRANSLATE_IMAGE')).toHaveLength(1);
      expect(sentOfType('TRANSLATE_IMAGE')[0].payload).toMatchObject({ imageId: imageIdOf(img) });
    });

    it('asks the user to pick an image when none is focused, hovered or right-clicked', async () => {
      addImage();
      await deliver({ type: 'TRANSLATE_CURRENT_IMAGE' } as never);
      expect(q('.paneltranslate-message-text')!.textContent).toContain('No image selected');
      expect(sentOfType('TRANSLATE_IMAGE')).toHaveLength(0);
    });

    it('ignores right-clicks on things that are not images', async () => {
      addImage();
      const p = realCreateElement('p');
      document.body.appendChild(p);
      p.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true }));
      await deliver({ type: 'TRANSLATE_CURRENT_IMAGE' } as never);
      expect(sentOfType('TRANSLATE_IMAGE')).toHaveLength(0);
    });
  });

  describe('misc', () => {
    beforeEach(async () => {
      boot();
      await flush();
      sent.length = 0;
    });

    it('answers unknown message types with success after warning', async () => {
      expect(await deliver({ type: 'WHAT_IS_THIS' } as never)).toEqual({ success: true });
      expect(console.warn).toHaveBeenCalledWith('Unknown message type:', 'WHAT_IS_THIS');
    });

    it('keeps the listener channel open for asynchronous replies', () => {
      expect(listener({ type: 'GET_PAGE_INFO' }, {}, () => undefined)).toBe(true);
    });

    it('reports a handler exception to the sender', async () => {
      const spy = jest.spyOn(document, 'querySelectorAll').mockImplementation(() => {
        throw new Error('dom exploded');
      });
      const reply = await deliver({
        type: 'TRANSLATE_CONTEXT_IMAGE',
        payload: { srcUrl: 'https://x/y.png' },
      } as never);
      spy.mockRestore();
      expect(reply).toEqual({ success: false, error: 'dom exploded' });
    });

    it('answers a page-visibility change without throwing', () => {
      Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
      expect(() => document.dispatchEvent(new Event('visibilitychange'))).not.toThrow();
      Object.defineProperty(document, 'hidden', { configurable: true, get: () => false });
      expect(() => document.dispatchEvent(new Event('visibilitychange'))).not.toThrow();
    });

    describe('debug bridge', () => {
      const token = () => {
        const call = (console.log as jest.Mock).mock.calls.find((c) =>
          String(c[0]).startsWith('PanelTranslate debug token: ')
        );
        return String(call![0]).split(': ')[1];
      };

      it('translates an image on a message carrying the console token and ignores anything else', async () => {
        // the token is logged during boot, but afterEach cleared mocks: boot again
        boot();
        await flush();
        const img = addImage();
        sent.length = 0;

        window.dispatchEvent(
          new MessageEvent('message', {
            data: { __ptDebug: 'wrong', action: 'translateImage', srcUrl: img.src },
          })
        );
        window.dispatchEvent(new MessageEvent('message', { data: 'hello' }));
        window.dispatchEvent(new MessageEvent('message', { data: null }));
        await flush();
        expect(sentOfType('TRANSLATE_IMAGE')).toHaveLength(0);

        window.dispatchEvent(
          new MessageEvent('message', {
            data: {
              __ptDebug: token(),
              action: 'translateImage',
              srcUrl: img.src,
              targetLanguage: 'es',
            },
          })
        );
        await flush();
        expect(sentOfType('TRANSLATE_IMAGE')).toHaveLength(1);
        expect(sentOfType('TRANSLATE_IMAGE')[0].payload).toMatchObject({ targetLanguage: 'es' });
      });

      it('translateAll with the token runs the page-wide translation', async () => {
        boot();
        await flush();
        sent.length = 0;
        window.dispatchEvent(
          new MessageEvent('message', { data: { __ptDebug: token(), action: 'translateAll' } })
        );
        await flush();
        expect(document.body.textContent).toContain('No translatable images found');
      });
    });
  });
});
