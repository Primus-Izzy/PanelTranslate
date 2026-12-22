export class PageScanner {
  private imageFilters: ImageFilter[] = [];

  constructor() {
    this.setupDefaultFilters();
  }

  getAllImages(): HTMLImageElement[] {
    const images = Array.from(document.querySelectorAll('img')) as HTMLImageElement[];
    return images.filter((img) => this.shouldProcessImage(img));
  }

  private addImageFilter(filter: ImageFilter): void {
    this.imageFilters.push(filter);
  }

  private shouldProcessImage(img: HTMLImageElement): boolean {
    // Apply all filters
    for (const filter of this.imageFilters) {
      if (!filter(img)) {
        return false;
      }
    }
    return true;
  }

  private setupDefaultFilters(): void {
    // Filter out very small images (likely icons or decorative)
    this.addImageFilter((img) => {
      const width = img.naturalWidth || img.width;
      const height = img.naturalHeight || img.height;
      return width >= 50 && height >= 20;
    });

    // Filter out images with data URLs (often inline icons)
    this.addImageFilter((img) => {
      return !img.src.startsWith('data:');
    });

    // Filter out SVG images (usually icons or decorative)
    this.addImageFilter((img) => {
      return !img.src.toLowerCase().includes('.svg');
    });

    // Filter out images that are clearly decorative. Token boundaries, not
    // substrings: alt text like "The Iconic Duo" must survive.
    this.addImageFilter((img) => {
      const decorative = /(?:^|[^a-z0-9])(icon|logo|avatar|badge|button|decoration)(?:[^a-z0-9]|$)/;
      const className = (typeof img.className === 'string' ? img.className : '').toLowerCase();
      const alt = (img.alt || '').toLowerCase();
      return !decorative.test(className) && !decorative.test(alt);
    });

    // Filter out images inside navigation, headers, and footers. Class names
    // are compared token-wise: "viewer-wrap" and "shadow" must pass while
    // "site-header" and "nav-bar" are chrome.
    this.addImageFilter((img) => {
      const chromeToken = /(?:^|[^a-z0-9])(nav|navbar|header|footer|menu|sidebar)(?:[^a-z0-9]|$)/;
      let element: HTMLElement | null = img;
      while (element && element !== document.body) {
        const tagName = element.tagName.toLowerCase();
        if (
          tagName === 'nav' ||
          tagName === 'header' ||
          tagName === 'footer' ||
          tagName === 'aside'
        ) {
          return false;
        }

        const className = (
          typeof element.className === 'string' ? element.className : ''
        ).toLowerCase();
        const id = (element.id || '').toLowerCase();
        if (chromeToken.test(className) || chromeToken.test(id)) {
          return false;
        }

        element = element.parentElement;
      }
      return true;
    });

    // Filter out advertisement images. The old substring test ("ad" anywhere
    // in the URL) rejected every image served from paths like /upload/ or
    // /read/, which silently broke whole manga sites. Boundaries required.
    this.addImageFilter((img) => {
      const adToken = /(?:^|[^a-z0-9])(ads?|advertisement|banner|sponsor|promo)(?:[^a-z0-9]|$)/;
      const className = (typeof img.className === 'string' ? img.className : '').toLowerCase();
      const id = (img.id || '').toLowerCase();

      let path = (img.getAttribute('src') || '').toLowerCase();
      try {
        path = new URL(img.src, window.location.href).pathname.toLowerCase();
      } catch {
        // keep the raw attribute value
      }

      return !adToken.test(className) && !adToken.test(id) && !adToken.test(path);
    });
  }
}

type ImageFilter = (img: HTMLImageElement) => boolean;
