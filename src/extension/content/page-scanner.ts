export class PageScanner {
  private scannedImages = new WeakSet<HTMLImageElement>();
  private imageFilters: ImageFilter[] = [];

  constructor() {
    this.setupDefaultFilters();
  }

  getAllImages(): HTMLImageElement[] {
    const images = Array.from(document.querySelectorAll('img')) as HTMLImageElement[];
    return images.filter((img) => this.shouldProcessImage(img));
  }

  getNewImages(): HTMLImageElement[] {
    const allImages = this.getAllImages();
    return allImages.filter((img) => !this.scannedImages.has(img));
  }

  getImagesInViewport(): HTMLImageElement[] {
    const allImages = this.getAllImages();
    return allImages.filter((img) => this.isInViewport(img));
  }

  getImagesBySelector(selector: string): HTMLImageElement[] {
    const images = Array.from(document.querySelectorAll(selector)) as HTMLImageElement[];
    return images.filter((img) => img.tagName === 'IMG' && this.shouldProcessImage(img));
  }

  getImagesByArea(minWidth: number = 100, minHeight: number = 50): HTMLImageElement[] {
    const allImages = this.getAllImages();
    return allImages.filter((img) => {
      const width = img.naturalWidth || img.width;
      const height = img.naturalHeight || img.height;
      return width >= minWidth && height >= minHeight;
    });
  }

  scanForMangaImages(): HTMLImageElement[] {
    // Specialized scanning for manga/comic images
    const mangaSelectors = [
      '.manga-page img',
      '.comic-panel img',
      '.reader-content img',
      '.chapter-content img',
      'img[src*="manga"]',
      'img[src*="comic"]',
      'img[src*="chapter"]',
      'img[alt*="manga"]',
      'img[alt*="comic"]',
    ];

    const mangaImages: HTMLImageElement[] = [];

    mangaSelectors.forEach((selector) => {
      try {
        const images = this.getImagesBySelector(selector);
        mangaImages.push(...images);
      } catch (error) {
        console.warn(`Failed to scan with selector ${selector}:`, error);
      }
    });

    // Remove duplicates
    return Array.from(new Set(mangaImages));
  }

  scanForContentImages(): HTMLImageElement[] {
    // Scan for images that are likely to contain text content
    const contentSelectors = [
      'main img',
      'article img',
      '.content img',
      '.post-content img',
      '.entry-content img',
      '.text-content img',
    ];

    const contentImages: HTMLImageElement[] = [];

    contentSelectors.forEach((selector) => {
      try {
        const images = this.getImagesBySelector(selector);
        contentImages.push(...images);
      } catch (error) {
        console.warn(`Failed to scan content with selector ${selector}:`, error);
      }
    });

    // Add images from main content area even without specific selectors
    const mainImages = this.getImagesInMainContent();
    contentImages.push(...mainImages);

    return Array.from(new Set(contentImages));
  }

  markImageAsScanned(img: HTMLImageElement): void {
    this.scannedImages.add(img);
  }

  markImagesAsScanned(images: HTMLImageElement[]): void {
    images.forEach((img) => this.scannedImages.add(img));
  }

  clearScannedImages(): void {
    this.scannedImages = new WeakSet<HTMLImageElement>();
  }

  addImageFilter(filter: ImageFilter): void {
    this.imageFilters.push(filter);
  }

  removeImageFilter(filter: ImageFilter): void {
    const index = this.imageFilters.indexOf(filter);
    if (index > -1) {
      this.imageFilters.splice(index, 1);
    }
  }

  getPageInfo(): PageInfo {
    const allImages = document.querySelectorAll('img');
    const processableImages = this.getAllImages();
    const imagesInViewport = this.getImagesInViewport();

    return {
      totalImages: allImages.length,
      processableImages: processableImages.length,
      imagesInViewport: imagesInViewport.length,
      pageType: this.detectPageType(),
      domain: window.location.hostname,
      url: window.location.href,
    };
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

  private isInViewport(img: HTMLImageElement): boolean {
    const rect = img.getBoundingClientRect();
    const windowHeight = window.innerHeight || document.documentElement.clientHeight;
    const windowWidth = window.innerWidth || document.documentElement.clientWidth;

    return (
      rect.top >= 0 && rect.left >= 0 && rect.bottom <= windowHeight && rect.right <= windowWidth
    );
  }

  private getImagesInMainContent(): HTMLImageElement[] {
    // Try to find main content area
    const contentSelectors = [
      'main',
      '[role="main"]',
      '.main',
      '.content',
      '.post',
      '.article',
      '.entry',
      '#content',
      '#main',
    ];

    for (const selector of contentSelectors) {
      try {
        const contentArea = document.querySelector(selector);
        if (contentArea) {
          const images = Array.from(contentArea.querySelectorAll('img')) as HTMLImageElement[];
          return images.filter((img) => this.shouldProcessImage(img));
        }
      } catch (error) {
        console.warn(`Failed to query selector ${selector}:`, error);
      }
    }

    // Fallback: get all images in body excluding known non-content areas
    const nonContent = /(?:^|[^a-z0-9])(header|footer|nav|aside|sidebar)(?:[^a-z0-9]|$)/;
    const allImages = Array.from(document.querySelectorAll('body img')) as HTMLImageElement[];
    return allImages.filter((img) => {
      // Skip images in sidebars, headers, footers, navigation
      let element: HTMLElement | null = img;
      while (element && element !== document.body) {
        const tagName = element.tagName.toLowerCase();
        const className = (
          typeof element.className === 'string' ? element.className : ''
        ).toLowerCase();
        const id = (element.id || '').toLowerCase();

        if (
          ['header', 'footer', 'nav', 'aside'].includes(tagName) ||
          nonContent.test(className) ||
          nonContent.test(id)
        ) {
          return false;
        }

        element = element.parentElement;
      }
      return this.shouldProcessImage(img);
    });
  }

  private detectPageType(): PageType {
    const url = window.location.href.toLowerCase();
    const title = document.title.toLowerCase();
    const domain = window.location.hostname.toLowerCase();

    // Check for manga/comic sites
    const mangaKeywords = ['manga', 'comic', 'manhua', 'manhwa', 'webtoon'];
    if (
      mangaKeywords.some(
        (keyword) => url.includes(keyword) || title.includes(keyword) || domain.includes(keyword)
      )
    ) {
      return 'manga';
    }

    // Check for social media
    const socialDomains = ['twitter.com', 'facebook.com', 'instagram.com', 'reddit.com'];
    if (socialDomains.some((socialDomain) => domain.includes(socialDomain))) {
      return 'social';
    }

    // Check for news sites
    const newsKeywords = ['news', 'article', 'blog', 'post'];
    if (newsKeywords.some((keyword) => url.includes(keyword) || title.includes(keyword))) {
      return 'news';
    }

    // Check for e-commerce
    const ecommerceKeywords = ['shop', 'store', 'product', 'buy', 'cart'];
    if (ecommerceKeywords.some((keyword) => url.includes(keyword) || title.includes(keyword))) {
      return 'ecommerce';
    }

    return 'general';
  }

  getImageStats(): ImageStats {
    const allImages = this.getAllImages();
    const processableImages = allImages.filter((img) => this.shouldProcessImage(img));
    const largeImages = processableImages.filter((img) => {
      const width = img.naturalWidth || img.width;
      const height = img.naturalHeight || img.height;
      return width > 300 && height > 200;
    });

    return {
      total: allImages.length,
      processable: processableImages.length,
      large: largeImages.length,
      inViewport: this.getImagesInViewport().length,
      scanned: 0, // WeakSet doesn't have size property, would need separate counter
    };
  }
}

// Type definitions
type ImageFilter = (img: HTMLImageElement) => boolean;

type PageType = 'manga' | 'social' | 'news' | 'ecommerce' | 'general';

interface PageInfo {
  totalImages: number;
  processableImages: number;
  imagesInViewport: number;
  pageType: PageType;
  domain: string;
  url: string;
}

interface ImageStats {
  total: number;
  processable: number;
  large: number;
  inViewport: number;
  scanned: number;
}
