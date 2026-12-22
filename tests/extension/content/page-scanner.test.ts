import { PageScanner } from '@extension/content/page-scanner';

interface ImgOptions {
  src?: string;
  className?: string;
  id?: string;
  width?: number;
  height?: number;
  parent?: HTMLElement;
}

function makeImg(options: ImgOptions = {}): HTMLImageElement {
  const img = document.createElement('img');
  img.setAttribute('src', options.src ?? 'https://example.com/img/panel.png');
  if (options.className) img.className = options.className;
  if (options.id) img.id = options.id;
  img.width = options.width ?? 700;
  img.height = options.height ?? 1200;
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
    scanner = new PageScanner();
  });

  describe('getAllImages', () => {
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

    it('drops advertisements by path, class or id', () => {
      makeImg({ src: 'https://example.com/manga/ad/1.png' });
      makeImg({ className: 'sponsor' });
      makeImg({ id: 'promo-1' });
      const ok = makeImg();
      expect(scanner.getAllImages()).toEqual([ok]);
    });
  });
});
