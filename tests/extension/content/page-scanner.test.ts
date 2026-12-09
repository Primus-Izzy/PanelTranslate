import { PageScanner } from '@extension/content/page-scanner';

interface ImgOptions {
  src?: string;
  className?: string;
  alt?: string;
  id?: string;
  width?: number;
  height?: number;
  parent?: HTMLElement;
  rect?: Partial<DOMRect>;
}

function makeImg(options: ImgOptions = {}): HTMLImageElement {
  const img = document.createElement('img');
  img.setAttribute('src', options.src ?? 'https://example.com/img/panel.png');
  if (options.className) img.className = options.className;
  if (options.alt) img.alt = options.alt;
  if (options.id) img.id = options.id;
  img.width = options.width ?? 700;
  img.height = options.height ?? 1200;
  if (options.rect) {
    img.getBoundingClientRect = () =>
      ({ top: 0, left: 0, bottom: 100, right: 100, ...options.rect }) as DOMRect;
  }
  (options.parent ?? document.body).appendChild(img);
  return img;
}

function el(tag: string, attrs: { className?: string; id?: string } = {}): HTMLElement {
  const node = document.createElement(tag);
  if (attrs.className) node.className = attrs.className;
  if (attrs.id) node.id = attrs.id;
  document.body.appendChild(node);
  return node;
}

describe('PageScanner', () => {
  let scanner: PageScanner;

  beforeEach(() => {
    document.body.innerHTML = '';
    document.title = '';
    window.history.pushState({}, '', '/');
    scanner = new PageScanner();
  });

  describe('default size and source filters', () => {
    it('drops images smaller than 50x20 and keeps ones at the threshold', () => {
      makeImg({ width: 49, height: 100 });
      makeImg({ width: 100, height: 19 });
      const ok = makeImg({ width: 50, height: 20 });
      expect(scanner.getAllImages()).toEqual([ok]);
    });

    it('prefers naturalWidth/naturalHeight over the layout size', () => {
      const img = makeImg({ width: 10, height: 10 });
      Object.defineProperty(img, 'naturalWidth', { value: 800 });
      Object.defineProperty(img, 'naturalHeight', { value: 600 });
      expect(scanner.getAllImages()).toEqual([img]);
    });

    it('drops data: URLs and SVGs', () => {
      makeImg({ src: 'data:image/png;base64,AAAA' });
      makeImg({ src: 'https://example.com/logo.SVG' });
      const ok = makeImg({ src: 'https://example.com/page.png' });
      expect(scanner.getAllImages()).toEqual([ok]);
    });

    it('drops images in a hosted nav/header/footer/aside element or chrome-named container', () => {
      for (const tag of ['nav', 'header', 'footer', 'aside']) {
        makeImg({ parent: el(tag) });
      }
      makeImg({ parent: el('div', { className: 'site-header' }) });
      makeImg({ parent: el('div', { id: 'menu' }) });
      const ok = makeImg({ parent: el('div', { className: 'viewer-wrap' }) });
      expect(scanner.getAllImages()).toEqual([ok]);
    });

    it('tolerates SVG-like class objects (non-string className)', () => {
      const img = makeImg();
      Object.defineProperty(img, 'className', { value: { baseVal: 'x' } });
      expect(scanner.getAllImages()).toEqual([img]);
    });
  });

  describe('custom filters', () => {
    it('applies added filters and stops applying removed ones', () => {
      const a = makeImg({ alt: 'keep' });
      makeImg({ alt: 'drop' });
      const filter = (img: HTMLImageElement) => img.alt !== 'drop';

      scanner.addImageFilter(filter);
      expect(scanner.getAllImages()).toEqual([a]);

      scanner.removeImageFilter(filter);
      expect(scanner.getAllImages()).toHaveLength(2);
    });

    it('removing a filter that was never added changes nothing', () => {
      makeImg();
      scanner.removeImageFilter(() => false);
      expect(scanner.getAllImages()).toHaveLength(1);
    });
  });

  describe('scanned bookkeeping', () => {
    it('getNewImages excludes images marked as scanned', () => {
      const a = makeImg();
      const b = makeImg();
      const c = makeImg();
      scanner.markImageAsScanned(a);
      scanner.markImagesAsScanned([b]);
      expect(scanner.getNewImages()).toEqual([c]);
    });

    it('clearScannedImages makes everything new again', () => {
      const a = makeImg();
      scanner.markImageAsScanned(a);
      scanner.clearScannedImages();
      expect(scanner.getNewImages()).toEqual([a]);
    });
  });

  describe('selectors and area', () => {
    it('getImagesBySelector returns only processable <img> matches', () => {
      const ok = makeImg({ className: 'target' });
      makeImg({ className: 'target', width: 10, height: 10 });
      const div = el('div', { className: 'target' });
      expect(div).toBeDefined();
      expect(scanner.getImagesBySelector('.target')).toEqual([ok]);
    });

    it('getImagesByArea applies the min width and height', () => {
      const big = makeImg({ width: 500, height: 400 });
      makeImg({ width: 120, height: 60 });
      expect(scanner.getImagesByArea(300, 300)).toEqual([big]);
      expect(scanner.getImagesByArea()).toHaveLength(2);
    });
  });

  describe('viewport', () => {
    it('includes only images fully inside the window', () => {
      Object.defineProperty(window, 'innerHeight', { value: 800, configurable: true });
      Object.defineProperty(window, 'innerWidth', { value: 1000, configurable: true });
      const inside = makeImg({ rect: { top: 10, left: 10, bottom: 700, right: 900 } });
      makeImg({ rect: { top: -5, left: 0, bottom: 100, right: 100 } });
      makeImg({ rect: { top: 0, left: 0, bottom: 900, right: 100 } });
      makeImg({ rect: { top: 0, left: 0, bottom: 100, right: 1100 } });
      expect(scanner.getImagesInViewport()).toEqual([inside]);
    });
  });

  describe('manga and content scans', () => {
    it('scanForMangaImages finds by container class and by src/alt keyword, deduplicated', () => {
      const viaClass = makeImg({ parent: el('div', { className: 'manga-page' }) });
      const viaSrc = makeImg({ src: 'https://example.com/chapter/12/1.png' });
      // matches both the container and the alt selector, must appear once
      const both = makeImg({ alt: 'manga cover', parent: el('div', { className: 'comic-panel' }) });
      makeImg({ src: 'https://example.com/unrelated.png' });

      const found = scanner.scanForMangaImages();

      expect(found).toHaveLength(3);
      expect(found).toEqual(expect.arrayContaining([viaClass, viaSrc, both]));
    });

    it('scanForMangaImages skips filtered images such as ads', () => {
      makeImg({ src: 'https://example.com/manga/ad/1.png' });
      expect(scanner.scanForMangaImages()).toEqual([]);
    });

    it('scanForContentImages combines selector hits with the main content area', () => {
      const inArticle = makeImg({ parent: el('article') });
      const inMain = makeImg({ parent: el('main') });
      makeImg({ parent: el('div', { className: 'unrelated' }) });

      const found = scanner.scanForContentImages();

      expect(found).toHaveLength(2);
      expect(found).toEqual(expect.arrayContaining([inArticle, inMain]));
    });

    it('uses the first matching main-content selector only', () => {
      const first = makeImg({ parent: el('div', { id: 'content' }) });
      makeImg({ parent: el('div', { className: 'post' }) });
      expect(scanner.scanForContentImages()).toEqual([first]);
    });

    it('falls back to all body images outside header/footer/aside/sidebar when no content area exists', () => {
      const plain = makeImg({ parent: el('div', { className: 'gallery' }) });
      makeImg({ parent: el('div', { className: 'sidebar' }) });
      makeImg({ parent: el('footer') });
      makeImg({ parent: el('div', { id: 'nav' }) });
      const result = scanner.scanForContentImages();
      expect(result).toEqual([plain]);
    });
  });

  describe('page info', () => {
    it('reports counts, domain and url', () => {
      Object.defineProperty(window, 'innerHeight', { value: 800, configurable: true });
      Object.defineProperty(window, 'innerWidth', { value: 1000, configurable: true });
      makeImg({ rect: { top: 0, left: 0, bottom: 100, right: 100 } });
      makeImg({ width: 5, height: 5 });
      makeImg({ src: 'data:image/png;base64,AA' });

      const info = scanner.getPageInfo();

      expect(info).toMatchObject({
        totalImages: 3,
        processableImages: 1,
        imagesInViewport: 1,
        pageType: 'general',
        domain: 'localhost',
      });
      expect(info.url).toBe(window.location.href);
    });

    it.each([
      ['/series/manga/123', '', 'manga'],
      ['/', 'My Webtoon Reader', 'manga'],
      ['/latest-news', '', 'news'],
      ['/', 'A great Blog', 'news'],
      ['/shop/items', '', 'ecommerce'],
      ['/', 'Your Cart', 'ecommerce'],
      ['/about', 'About us', 'general'],
    ])('classifies path %s and title "%s" as %s', (path, title, expected) => {
      window.history.pushState({}, '', path);
      document.title = title;
      expect(scanner.getPageInfo().pageType).toBe(expected);
    });

    it('manga keywords win over news and shop keywords', () => {
      window.history.pushState({}, '', '/manga/news/shop');
      expect(scanner.getPageInfo().pageType).toBe('manga');
    });
  });

  describe('image stats', () => {
    it('counts total, processable, large and in-viewport images', () => {
      Object.defineProperty(window, 'innerHeight', { value: 800, configurable: true });
      Object.defineProperty(window, 'innerWidth', { value: 1000, configurable: true });
      makeImg({ width: 600, height: 500, rect: { top: 0, left: 0, bottom: 10, right: 10 } });
      const offscreen = { top: 2000, left: 0, bottom: 2100, right: 100 };
      makeImg({ width: 100, height: 100, rect: offscreen });
      makeImg({ width: 300, height: 200, rect: offscreen }); // at the boundary: not large
      makeImg({ width: 10, height: 10 }); // filtered out

      expect(scanner.getImageStats()).toEqual({
        total: 3,
        processable: 3,
        large: 1,
        inViewport: 1,
        scanned: 0,
      });
    });
  });
});
