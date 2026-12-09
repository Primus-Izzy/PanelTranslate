import { ImageDetector } from '@extension/content/image-detector';

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

interface ImgOptions {
  src?: string;
  srcset?: string;
  width?: number;
  height?: number;
  complete?: boolean;
  alt?: string;
  className?: string;
  title?: string;
}

function makeImg(options: ImgOptions = {}): HTMLImageElement {
  const {
    src = 'https://example.com/photo.jpg',
    width = 400,
    height = 400,
    complete = true,
  } = options;
  const img = document.createElement('img');
  if (src) img.setAttribute('src', src);
  if (options.srcset) img.setAttribute('srcset', options.srcset);
  if (options.alt) img.alt = options.alt;
  if (options.title) img.title = options.title;
  if (options.className) img.className = options.className;
  Object.defineProperty(img, 'naturalWidth', { value: complete ? width : 0, configurable: true });
  Object.defineProperty(img, 'naturalHeight', { value: complete ? height : 0, configurable: true });
  Object.defineProperty(img, 'complete', { value: complete, configurable: true });
  return img;
}

/** Neutral mid-grey pixels: no contrast, so pixel analysis says "not text". */
function greyPixels() {
  const data = new Uint8ClampedArray(100 * 100 * 4);
  for (let i = 0; i < data.length; i += 4) {
    data[i] = data[i + 1] = data[i + 2] = 128;
    data[i + 3] = 255;
  }
  return data;
}

/** Black text on white, split evenly: strong contrast, two colours. */
function textLikePixels() {
  const data = new Uint8ClampedArray(100 * 100 * 4);
  for (let i = 0; i < data.length; i += 4) {
    const dark = (i / 4) % 5 === 0; // 20% dark
    const v = dark ? 0 : 255;
    data[i] = data[i + 1] = data[i + 2] = v;
    data[i + 3] = 255;
  }
  return data;
}

describe('ImageDetector', () => {
  let getContext: jest.Mock;
  let originalImpl: ((...args: unknown[]) => unknown) | undefined;
  let pixels: Uint8ClampedArray;
  let mutationCallback: (mutations: Partial<MutationRecord>[]) => void;
  let intersectionCallback: (entries: Partial<IntersectionObserverEntry>[]) => void;
  let mutationObserver: { observe: jest.Mock; disconnect: jest.Mock };
  let intersectionObserver: { observe: jest.Mock; unobserve: jest.Mock; disconnect: jest.Mock };

  function createDetector() {
    const detector = new ImageDetector();
    mutationCallback = (MutationObserver as unknown as jest.Mock).mock.calls.at(-1)![0];
    intersectionCallback = (IntersectionObserver as unknown as jest.Mock).mock.calls.at(-1)![0];
    mutationObserver = (MutationObserver as unknown as jest.Mock).mock.results.at(-1)!.value;
    intersectionObserver = (IntersectionObserver as unknown as jest.Mock).mock.results.at(
      -1
    )!.value;
    return detector;
  }

  beforeEach(() => {
    document.body.innerHTML = '';
    getContext = document.createElement('canvas').getContext as unknown as jest.Mock;
    originalImpl = getContext.getMockImplementation();
    pixels = greyPixels();
    getContext.mockImplementation(() => ({
      drawImage: jest.fn(),
      getImageData: jest.fn(() => ({ data: pixels, width: 100, height: 100 })),
    }));
  });

  afterEach(() => {
    if (originalImpl) getContext.mockImplementation(originalImpl);
  });

  describe('hasText size and shape heuristics', () => {
    it.each([
      ['too narrow', 40, 100],
      ['too short', 100, 15],
    ])('rejects an image that is %s to hold readable text', async (_label, w, h) => {
      pixels = textLikePixels();
      expect(await createDetector().hasText(makeImg({ width: w, height: h }))).toBe(false);
    });

    it('rejects banner-shaped images wider than 10:1', async () => {
      pixels = textLikePixels();
      expect(await createDetector().hasText(makeImg({ width: 2000, height: 100 }))).toBe(false);
    });

    it('rejects a tall image only when it is also physically narrow', async () => {
      pixels = textLikePixels();
      const detector = createDetector();
      // 150x2000: ratio 0.075 and narrow => decorative rule
      expect(await detector.hasText(makeImg({ width: 150, height: 2000 }))).toBe(false);
      // 800x10000: a webtoon strip, must be kept
      expect(await detector.hasText(makeImg({ width: 800, height: 10000 }))).toBe(true);
    });
  });

  describe('hasText content analysis', () => {
    it('accepts a high-contrast, two-colour image', async () => {
      pixels = textLikePixels();
      expect(await createDetector().hasText(makeImg({ src: 'https://x.test/a.png' }))).toBe(true);
    });

    it('rejects a flat mid-grey image with no contextual hints', async () => {
      // 100x100 so the "large enough" context rule does not apply
      const img = makeImg({ width: 100, height: 100 });
      document.body.appendChild(img);
      const wrapper = document.createElement('div');
      wrapper.className = 'sidebar';
      wrapper.appendChild(img);
      document.body.appendChild(wrapper);
      expect(await createDetector().hasText(img)).toBe(false);
    });

    it('accepts a flat image when the context says it is a manga page', async () => {
      const img = makeImg({ width: 100, height: 100, className: 'manga-page' });
      document.body.appendChild(img);
      expect(await createDetector().hasText(img)).toBe(true);
    });

    it.each([
      ['alt', { alt: 'Chapter 3 panel' }],
      ['title', { title: 'comic strip' }],
      ['src', { src: 'https://x.test/scan/001.jpg' }],
    ])('recognises text keywords in the image %s', async (_label, attrs) => {
      const img = makeImg({ width: 100, height: 100, ...attrs });
      document.body.appendChild(img);
      expect(await createDetector().hasText(img)).toBe(true);
    });

    it('recognises text keywords on the parent id or class', async () => {
      const parent = document.createElement('div');
      parent.id = 'webtoon-viewer-page';
      const img = makeImg({ width: 100, height: 100 });
      parent.appendChild(img);
      document.body.appendChild(parent);
      expect(await createDetector().hasText(img)).toBe(true);
    });

    it('treats large images in <main> as content', async () => {
      const main = document.createElement('main');
      const img = makeImg({ width: 600, height: 600 });
      main.appendChild(img);
      document.body.appendChild(main);
      expect(await createDetector().hasText(img)).toBe(true);
    });

    it.each(['header', 'footer', 'nav', 'aside'])(
      'does not treat a large image inside <%s> as content',
      async (tag) => {
        const container = document.createElement(tag);
        const img = makeImg({ width: 600, height: 600 });
        container.appendChild(img);
        document.body.appendChild(container);
        expect(await createDetector().hasText(img)).toBe(false);
      }
    );

    it.each(['sidebar', 'banner', 'nav-menu', 'footer-links'])(
      'does not treat a large image in a .%s container as content',
      async (cls) => {
        const container = document.createElement('div');
        container.className = cls;
        const img = makeImg({ width: 600, height: 600 });
        container.appendChild(img);
        document.body.appendChild(container);
        expect(await createDetector().hasText(img)).toBe(false);
      }
    );

    it('treats an image with an ancestor id of "content" as content', async () => {
      const container = document.createElement('div');
      container.id = 'primary-content';
      const img = makeImg({ width: 600, height: 600, src: 'https://x.test/p.jpg' });
      container.appendChild(img);
      document.body.appendChild(container);
      expect(await createDetector().hasText(img)).toBe(true);
    });

    it('errs towards translating when pixel analysis throws', async () => {
      getContext.mockImplementation(() => {
        throw new Error('tainted canvas');
      });
      const img = makeImg({ width: 100, height: 100 });
      const wrapper = document.createElement('div');
      wrapper.className = 'sidebar';
      wrapper.appendChild(img);
      document.body.appendChild(wrapper);
      expect(await createDetector().hasText(img)).toBe(true);
    });

    it('falls back to context only when no 2d context is available', async () => {
      getContext.mockImplementation(() => null);
      const plain = makeImg({ width: 100, height: 100 });
      const sidebar = document.createElement('div');
      sidebar.className = 'sidebar';
      sidebar.appendChild(plain);
      document.body.appendChild(sidebar);
      expect(await createDetector().hasText(plain)).toBe(false);
    });

    test('does not mistake a "reader" container for an ad container', async () => {
      const main = document.createElement('main');
      const reader = document.createElement('div');
      reader.className = 'reader';
      const img = makeImg({ width: 600, height: 600, src: 'https://x.test/p.jpg' });
      reader.appendChild(img);
      main.appendChild(reader);
      document.body.appendChild(main);
      expect(await createDetector().hasText(img)).toBe(true);
    });

    it.each(['ad', 'ads-top', 'ad_unit', 'adContainer', 'google-ads-slot', 'adsbygoogle'])(
      'treats a large image in a .%s container as an ad, not content',
      async (cls) => {
        const main = document.createElement('main');
        const container = document.createElement('div');
        container.className = cls;
        const img = makeImg({ width: 600, height: 600, src: 'https://x.test/p.jpg' });
        container.appendChild(img);
        main.appendChild(container);
        document.body.appendChild(main);
        expect(await createDetector().hasText(img)).toBe(false);
      }
    );

    it.each(['loaded', 'download-link', 'thread', 'badge', 'shadow-box'])(
      'does not treat a .%s container as an ad',
      async (cls) => {
        const main = document.createElement('main');
        const container = document.createElement('div');
        container.className = cls;
        const img = makeImg({ width: 600, height: 600, src: 'https://x.test/p.jpg' });
        container.appendChild(img);
        main.appendChild(container);
        document.body.appendChild(main);
        expect(await createDetector().hasText(img)).toBe(true);
      }
    );
  });

  describe('monitoring lifecycle', () => {
    it('observes mutations on body for nodes, src and srcset when started', () => {
      const detector = createDetector();
      detector.startMonitoring();
      expect(mutationObserver.observe).toHaveBeenCalledWith(document.body, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ['src', 'srcset'],
      });
    });

    it('starting twice does not observe twice', () => {
      const detector = createDetector();
      detector.startMonitoring();
      detector.startMonitoring();
      expect(mutationObserver.observe).toHaveBeenCalledTimes(1);
    });

    it('stop disconnects both observers, and is a no-op when not running', () => {
      const detector = createDetector();
      detector.stopMonitoring();
      expect(mutationObserver.disconnect).not.toHaveBeenCalled();

      detector.startMonitoring();
      detector.stopMonitoring();
      expect(mutationObserver.disconnect).toHaveBeenCalledTimes(1);
      expect(intersectionObserver.disconnect).toHaveBeenCalledTimes(1);
    });

    it('picks up images already on the page and reports those with text', async () => {
      pixels = textLikePixels();
      const img = makeImg({ src: 'https://x.test/already.png' });
      document.body.appendChild(img);
      const detector = createDetector();
      const found: HTMLImageElement[] = [];
      detector.onImageLoaded((i) => found.push(i));

      detector.startMonitoring();
      await flush();

      expect(found).toEqual([img]);
      expect(intersectionObserver.observe).toHaveBeenCalledWith(img);
    });

    it('does not report an existing image that has no text', async () => {
      const img = makeImg({ width: 100, height: 100 });
      const wrapper = document.createElement('aside');
      wrapper.appendChild(img);
      document.body.appendChild(wrapper);
      const detector = createDetector();
      const cb = jest.fn();
      detector.onImageLoaded(cb);
      detector.startMonitoring();
      await flush();
      expect(cb).not.toHaveBeenCalled();
    });

    it('ignores <img> elements without any source', async () => {
      const img = makeImg({ src: '' });
      document.body.appendChild(img);
      const detector = createDetector();
      detector.startMonitoring();
      expect(intersectionObserver.observe).not.toHaveBeenCalled();
    });
  });

  describe('mutation handling', () => {
    beforeEach(() => {
      pixels = textLikePixels();
    });

    it('processes added images and images nested inside added containers', async () => {
      const detector = createDetector();
      const cb = jest.fn();
      detector.onImageLoaded(cb);
      detector.startMonitoring();

      const direct = makeImg({ src: 'https://x.test/1.png' });
      const nestedImg = makeImg({ src: 'https://x.test/2.png' });
      const container = document.createElement('div');
      container.appendChild(nestedImg);
      mutationCallback([
        { type: 'childList', addedNodes: [direct, container] as unknown as NodeList },
      ]);
      await flush();

      expect(cb).toHaveBeenCalledWith(direct);
      expect(cb).toHaveBeenCalledWith(nestedImg);
      expect(cb).toHaveBeenCalledTimes(2);
    });

    it('ignores added text nodes', async () => {
      const detector = createDetector();
      const cb = jest.fn();
      detector.onImageLoaded(cb);
      detector.startMonitoring();
      mutationCallback([
        {
          type: 'childList',
          addedNodes: [document.createTextNode('hi')] as unknown as NodeList,
        },
      ]);
      await flush();
      expect(cb).not.toHaveBeenCalled();
    });

    it('re-reports an image whose src changed (recycled lazy-loading nodes)', async () => {
      const detector = createDetector();
      const cb = jest.fn();
      detector.onImageLoaded(cb);
      detector.startMonitoring();
      const img = makeImg({ src: 'https://x.test/a.png' });

      mutationCallback([{ type: 'attributes', target: img }]);
      await flush();
      expect(cb).toHaveBeenCalledTimes(1);

      // same source again: dedupe
      mutationCallback([{ type: 'attributes', target: img }]);
      await flush();
      expect(cb).toHaveBeenCalledTimes(1);

      img.setAttribute('src', 'https://x.test/b.png');
      mutationCallback([{ type: 'attributes', target: img }]);
      await flush();
      expect(cb).toHaveBeenCalledTimes(2);
    });

    it('treats a srcset-only change as a new source', async () => {
      const detector = createDetector();
      const cb = jest.fn();
      detector.onImageLoaded(cb);
      detector.startMonitoring();
      const img = makeImg({ src: 'https://x.test/a.png', srcset: 'a.png 1x' });
      mutationCallback([{ type: 'attributes', target: img }]);
      await flush();
      img.setAttribute('srcset', 'a.png 1x, b.png 2x');
      mutationCallback([{ type: 'attributes', target: img }]);
      await flush();
      expect(cb).toHaveBeenCalledTimes(2);
    });

    it('ignores attribute changes on non-image elements', async () => {
      const detector = createDetector();
      const cb = jest.fn();
      detector.onImageLoaded(cb);
      detector.startMonitoring();
      mutationCallback([{ type: 'attributes', target: document.createElement('div') }]);
      await flush();
      expect(cb).not.toHaveBeenCalled();
    });

    it('ignores mutations after monitoring stops', async () => {
      const detector = createDetector();
      const cb = jest.fn();
      detector.onImageLoaded(cb);
      detector.startMonitoring();
      detector.stopMonitoring();
      mutationCallback([{ type: 'childList', addedNodes: [makeImg()] as unknown as NodeList }]);
      await flush();
      expect(cb).not.toHaveBeenCalled();
    });

    it('clearProcessedImages lets the same source be reported again', async () => {
      const detector = createDetector();
      const cb = jest.fn();
      detector.onImageLoaded(cb);
      detector.startMonitoring();
      const img = makeImg();
      mutationCallback([{ type: 'attributes', target: img }]);
      await flush();
      detector.clearProcessedImages();
      mutationCallback([{ type: 'attributes', target: img }]);
      await flush();
      expect(cb).toHaveBeenCalledTimes(2);
    });
  });

  describe('image loading', () => {
    beforeEach(() => {
      pixels = textLikePixels();
    });

    it('waits for the load event on an image that is still loading', async () => {
      const detector = createDetector();
      const cb = jest.fn();
      detector.onImageLoaded(cb);
      detector.startMonitoring();
      const img = makeImg({ complete: false });
      Object.defineProperty(img, 'naturalWidth', { value: 400 });
      Object.defineProperty(img, 'naturalHeight', { value: 400 });

      mutationCallback([{ type: 'attributes', target: img }]);
      await flush();
      expect(cb).not.toHaveBeenCalled();

      img.dispatchEvent(new Event('load'));
      await flush();
      expect(cb).toHaveBeenCalledWith(img);
    });

    it('warns instead of reporting when the image fails to load', async () => {
      const detector = createDetector();
      const cb = jest.fn();
      detector.onImageLoaded(cb);
      detector.startMonitoring();
      const img = makeImg({ complete: false, src: 'https://x.test/broken.png' });

      mutationCallback([{ type: 'attributes', target: img }]);
      img.dispatchEvent(new Event('error'));
      await flush();

      expect(cb).not.toHaveBeenCalled();
      expect(console.warn).toHaveBeenCalledWith(
        'Image failed to load:',
        expect.stringContaining('broken.png')
      );
    });

    it('logs and carries on when the callback throws', async () => {
      const detector = createDetector();
      detector.onImageLoaded(() => {
        throw new Error('handler broke');
      });
      detector.startMonitoring();
      mutationCallback([{ type: 'attributes', target: makeImg() }]);
      await flush();
      expect(console.error).toHaveBeenCalledWith(
        'Error processing loaded image:',
        expect.any(Error)
      );
    });
  });

  describe('intersection handling', () => {
    beforeEach(() => {
      pixels = textLikePixels();
    });

    it('processes images that scroll into view and skips those that do not', async () => {
      const detector = createDetector();
      const cb = jest.fn();
      detector.onImageLoaded(cb);
      detector.startMonitoring();
      const visible = makeImg({ src: 'https://x.test/v.png' });
      const hidden = makeImg({ src: 'https://x.test/h.png' });

      intersectionCallback([
        { isIntersecting: true, target: visible },
        { isIntersecting: false, target: hidden },
      ]);
      await flush();

      expect(cb).toHaveBeenCalledTimes(1);
      expect(cb).toHaveBeenCalledWith(visible);
    });

    it('is inert while monitoring is off', async () => {
      const detector = createDetector();
      const cb = jest.fn();
      detector.onImageLoaded(cb);
      intersectionCallback([{ isIntersecting: true, target: makeImg() }]);
      await flush();
      expect(cb).not.toHaveBeenCalled();
    });
  });

  it('getProcessedImageCount reports -1 because a WeakMap has no size', () => {
    expect(createDetector().getProcessedImageCount()).toBe(-1);
  });
});
