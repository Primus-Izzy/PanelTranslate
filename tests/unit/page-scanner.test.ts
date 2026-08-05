/**
 * Regression tests for the page scanner's content filters.
 *
 * The original ad filter matched "ad" as a substring of the image URL, which
 * rejected every image served from paths like /upload/ or /read/ and silently
 * broke whole manga sites. The chrome filter did the same with "menu"/"nav"
 * against ancestor class names. Both must match whole tokens only.
 */
import { PageScanner } from '@extension/content/page-scanner';

function makeImg(opts: {
  src?: string;
  className?: string;
  alt?: string;
  width?: number;
  height?: number;
  parent?: HTMLElement;
}): HTMLImageElement {
  const img = document.createElement('img');
  img.setAttribute('src', opts.src ?? 'https://example.com/img/panel.png');
  if (opts.className) img.className = opts.className;
  if (opts.alt) img.alt = opts.alt;
  img.width = opts.width ?? 700;
  img.height = opts.height ?? 1200;
  (opts.parent ?? document.body).appendChild(img);
  return img;
}

describe('PageScanner filters', () => {
  let scanner: PageScanner;

  beforeEach(() => {
    document.body.innerHTML = '';
    scanner = new PageScanner();
  });

  it('keeps comic images under /upload/ and /read/ paths', () => {
    makeImg({ src: 'https://cdn.example.com/data/upload/ch95/001.png' });
    makeImg({ src: 'https://example.com/read/73898/002.jpg' });
    makeImg({ src: 'https://example.com/download/003.webp' });
    expect(scanner.getAllImages()).toHaveLength(3);
  });

  it('still drops real ad images by path, class, and id', () => {
    makeImg({ src: 'https://example.com/ads/300x250.png' });
    makeImg({ src: 'https://example.com/serve/banner-top.png' });
    makeImg({ className: 'ad-slot loaded' });
    expect(scanner.getAllImages()).toHaveLength(0);
  });

  it('keeps images in content wrappers, drops header and nav chrome', () => {
    const viewer = document.createElement('div');
    viewer.className = 'viewer-wrap vimg-area';
    document.body.appendChild(viewer);
    const keep = makeImg({ parent: viewer });

    const header = document.createElement('div');
    header.className = 'site-header';
    document.body.appendChild(header);
    makeImg({ parent: header });

    const navBar = document.createElement('div');
    navBar.className = 'nav-bar';
    document.body.appendChild(navBar);
    makeImg({ parent: navBar });

    const images = scanner.getAllImages();
    expect(images).toHaveLength(1);
    expect(images[0]).toBe(keep);
  });

  it('does not treat utility classes or prose alt text as decorative', () => {
    makeImg({ className: 'shadow gradient loaded', alt: 'The Iconic Duo, chapter 4' });
    expect(scanner.getAllImages()).toHaveLength(1);
  });

  it('still drops literal icons and logos', () => {
    makeImg({ className: 'logo' });
    makeImg({ alt: 'site icon' });
    expect(scanner.getAllImages()).toHaveLength(0);
  });
});
