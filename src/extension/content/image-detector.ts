/**
 * Which picture an <img> shows, going by its attributes. The file the browser
 * picked (currentSrc) is no good for this: it can change to another size of the
 * same picture when the window is resized.
 */
export function pictureKey(img: HTMLImageElement): string {
  return `${img.src}|${img.srcset}`;
}

export class ImageDetector {
  private observer: MutationObserver | null = null;
  private intersectionObserver: IntersectionObserver | null = null;
  private isMonitoring = false;
  private onImageLoadedCallback: ((img: HTMLImageElement) => void) | null = null;
  /**
   * Last source processed per <img>, not merely "seen this element".
   *
   * Lazy-loading readers recycle <img> nodes and swap src as you scroll, which
   * is exactly why the MutationObserver watches src and srcset. Keying on the
   * element alone meant the first panel marked the node processed and every
   * later panel through it was discarded by the early return, so the observer
   * fired and the handler threw the event away.
   */
  private processedImages = new WeakMap<HTMLImageElement, string>();

  constructor() {
    this.setupObservers();
  }

  startMonitoring(): void {
    if (this.isMonitoring) return;

    this.isMonitoring = true;

    // Start observing DOM mutations for new images
    if (this.observer) {
      this.observer.observe(document.body, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ['src', 'srcset'],
      });
    }

    // Start observing images entering viewport
    this.observeExistingImages();

    console.log('Image detector started monitoring');
  }

  stopMonitoring(): void {
    if (!this.isMonitoring) return;

    this.isMonitoring = false;

    if (this.observer) {
      this.observer.disconnect();
    }

    if (this.intersectionObserver) {
      this.intersectionObserver.disconnect();
    }

    console.log('Image detector stopped monitoring');
  }

  onImageLoaded(callback: (img: HTMLImageElement) => void): void {
    this.onImageLoadedCallback = callback;
  }

  async hasText(img: HTMLImageElement): Promise<boolean> {
    // Quick heuristics to determine if image likely contains text

    // Check image dimensions - very small images unlikely to have readable text
    if (img.naturalWidth < 50 || img.naturalHeight < 20) {
      return false;
    }

    const aspectRatio = img.naturalWidth / img.naturalHeight;

    // Very wide images are banners, dividers and rules.
    if (aspectRatio > 10) {
      return false;
    }

    // Tall images are the webtoon and manhwa case, which is a core use case
    // for this extension, so height alone must not disqualify one. A strip is
    // routinely 800x10000 (0.08) and was being rejected outright, so
    // auto-translate silently did nothing on it. Only reject a tall image that
    // is also physically narrow, which is what a decorative vertical rule is.
    if (aspectRatio < 0.1 && img.naturalWidth < 200) {
      return false;
    }

    // Check if image is likely a photo vs graphic/screenshot
    const isLikelyGraphic = await this.isLikelyGraphicContent(img);

    // Check image context (parent elements, classes, etc.)
    const contextuallyLikelyHasText = this.checkImageContext(img);

    return isLikelyGraphic || contextuallyLikelyHasText;
  }

  private setupObservers(): void {
    // Mutation observer for new images
    this.observer = new MutationObserver((mutations) => {
      if (!this.isMonitoring) return;

      mutations.forEach((mutation) => {
        if (mutation.type === 'childList') {
          mutation.addedNodes.forEach((node) => {
            this.processNewNode(node);
          });
        } else if (mutation.type === 'attributes') {
          const target = mutation.target as HTMLElement;
          if (target.tagName === 'IMG') {
            this.processImage(target as HTMLImageElement);
          }
        }
      });
    });

    // Intersection observer for lazy-loaded images
    this.intersectionObserver = new IntersectionObserver(
      (entries) => {
        if (!this.isMonitoring) return;

        entries.forEach((entry) => {
          if (entry.isIntersecting && entry.target.tagName === 'IMG') {
            this.processImage(entry.target as HTMLImageElement);
          }
        });
      },
      {
        root: null,
        rootMargin: '50px',
        threshold: 0.1,
      }
    );
  }

  private processNewNode(node: Node): void {
    if (node.nodeType !== Node.ELEMENT_NODE) return;

    const element = node as Element;

    // Direct image element
    if (element.tagName === 'IMG') {
      this.processImage(element as HTMLImageElement);
    }

    // Find images within the added element
    const images = element.querySelectorAll('img');
    images.forEach((img) => {
      this.processImage(img);
    });
  }

  private processImage(img: HTMLImageElement): void {
    // Both observed attributes take part in the key: a reader may swap srcset
    // while leaving src untouched.
    const sourceKey = pictureKey(img);
    if (!img.src && !img.srcset) return;
    if (this.processedImages.get(img) === sourceKey) return;

    this.processedImages.set(img, sourceKey);

    // Start observing this image
    if (this.intersectionObserver) {
      this.intersectionObserver.observe(img);
    }

    // If image is already loaded, process immediately
    if (img.complete && img.naturalHeight !== 0) {
      this.handleImageLoaded(img);
    } else {
      // Wait for image to load
      img.addEventListener(
        'load',
        () => {
          this.handleImageLoaded(img);
        },
        { once: true }
      );

      img.addEventListener(
        'error',
        () => {
          console.warn('Image failed to load:', img.src);
        },
        { once: true }
      );
    }
  }

  private async handleImageLoaded(img: HTMLImageElement): Promise<void> {
    try {
      // Check if image likely contains text
      if (await this.hasText(img)) {
        // Notify callback
        if (this.onImageLoadedCallback) {
          this.onImageLoadedCallback(img);
        }
      }
    } catch (error) {
      console.error('Error processing loaded image:', error);
    }
  }

  private observeExistingImages(): void {
    const images = document.querySelectorAll('img');
    images.forEach((img) => {
      this.processImage(img);
    });
  }

  private async isLikelyGraphicContent(img: HTMLImageElement): Promise<boolean> {
    try {
      // Analyze image to determine if it's likely to contain text
      const canvas = document.createElement('canvas');
      const ctx = canvas.getContext('2d');

      if (!ctx) return false;

      // Use small sample size for performance
      const sampleSize = 100;
      canvas.width = sampleSize;
      canvas.height = sampleSize;

      // Draw scaled down version
      ctx.drawImage(img, 0, 0, sampleSize, sampleSize);

      const imageData = ctx.getImageData(0, 0, sampleSize, sampleSize);
      const data = imageData.data;

      // Analyze color distribution and patterns
      const analysis = this.analyzeImageData(data);

      return analysis.likelyHasText;
    } catch (error) {
      // If analysis fails, err on the side of caution
      return true;
    }
  }

  private analyzeImageData(data: Uint8ClampedArray): { likelyHasText: boolean } {
    const totalPixels = data.length / 4;
    let darkPixels = 0;
    let lightPixels = 0;

    const colorCounts = new Map<string, number>();

    for (let i = 0; i < data.length; i += 4) {
      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];

      // Calculate luminance
      const luminance = 0.299 * r + 0.587 * g + 0.114 * b;

      if (luminance < 100) darkPixels++;
      if (luminance > 200) lightPixels++;

      // Track color distribution
      const colorKey = `${Math.floor(r / 32)},${Math.floor(g / 32)},${Math.floor(b / 32)}`;
      colorCounts.set(colorKey, (colorCounts.get(colorKey) || 0) + 1);
    }

    const darkRatio = darkPixels / totalPixels;
    const lightRatio = lightPixels / totalPixels;
    const contrastRatio = Math.abs(darkRatio - lightRatio);
    const colorDiversity = colorCounts.size / totalPixels;

    // Heuristics for text detection:
    // - Text images often have high contrast (dark text on light background or vice versa)
    // - Text images often have limited color palettes
    // - Text images often have sharp edges and distinct regions

    const hasGoodContrast = contrastRatio > 0.3;
    const hasLimitedColors = colorDiversity < 0.1;
    const hasSignificantDarkAreas = darkRatio > 0.1 && darkRatio < 0.8;

    const likelyHasText = hasGoodContrast && (hasLimitedColors || hasSignificantDarkAreas);

    return { likelyHasText };
  }

  private checkImageContext(img: HTMLImageElement): boolean {
    // Check various contextual clues that suggest an image might contain text

    // Check image attributes
    const alt = img.alt?.toLowerCase() || '';
    const title = img.title?.toLowerCase() || '';
    const className = img.className?.toLowerCase() || '';
    const src = img.src?.toLowerCase() || '';

    // Keywords that suggest text content
    const textKeywords = [
      'comic',
      'manga',
      'manhua',
      'manhwa',
      'panel',
      'page',
      'screenshot',
      'meme',
      'caption',
      'subtitle',
      'dialog',
      'text',
      'sign',
      'poster',
      'document',
      'scan',
    ];

    const hasTextKeywords = textKeywords.some(
      (keyword) =>
        alt.includes(keyword) ||
        title.includes(keyword) ||
        className.includes(keyword) ||
        src.includes(keyword)
    );

    // Check parent element context
    const parent = img.parentElement;
    const parentClass = parent?.className?.toLowerCase() || '';
    const parentId = parent?.id?.toLowerCase() || '';

    const parentHasTextKeywords = textKeywords.some(
      (keyword) => parentClass.includes(keyword) || parentId.includes(keyword)
    );

    // Check if image is in a content area vs decorative area
    const isInContentArea = this.isInContentArea(img);

    // Check image size - larger images more likely to have readable text
    const isLargeEnough = img.naturalWidth > 200 && img.naturalHeight > 100;

    return hasTextKeywords || parentHasTextKeywords || (isInContentArea && isLargeEnough);
  }

  private isInContentArea(img: HTMLImageElement): boolean {
    // Check if image is in main content area vs sidebar, header, footer, etc.

    let element: HTMLElement | null = img;
    while (element && element !== document.body) {
      const tagName = element.tagName.toLowerCase();
      const className = element.className?.toLowerCase() || '';
      const id = element.id?.toLowerCase() || '';

      // Likely content areas
      if (tagName === 'main' || tagName === 'article' || tagName === 'section') {
        return true;
      }

      if (
        className.includes('content') ||
        className.includes('main') ||
        className.includes('article')
      ) {
        return true;
      }

      if (id.includes('content') || id.includes('main') || id.includes('article')) {
        return true;
      }

      // Likely non-content areas
      if (
        tagName === 'header' ||
        tagName === 'footer' ||
        tagName === 'nav' ||
        tagName === 'aside'
      ) {
        return false;
      }

      if (
        className.includes('header') ||
        className.includes('footer') ||
        className.includes('nav') ||
        className.includes('sidebar') ||
        this.hasAdClass(element) ||
        className.includes('banner')
      ) {
        return false;
      }

      element = element.parentElement;
    }

    // Default to true if we can't determine
    return true;
  }

  /** Words that mark an advertising container when they appear in a class name. */
  private static readonly AD_CLASS_WORDS = new Set([
    'ad',
    'ads',
    'advert',
    'adverts',
    'advertisement',
    'advertising',
    'adsbygoogle',
  ]);

  private hasAdClass(element: HTMLElement): boolean {
    // Split each class into words at '-', '_' and camelCase humps, so
    // "ad-slot", "ad_unit", "adContainer" and "google-ads" match, while
    // "reader", "loaded" and "download" (which merely contain "ad") do not.
    return Array.from(element.classList).some((cls) =>
      cls
        .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
        .toLowerCase()
        .split(/[^a-z0-9]+/)
        .some((word) => ImageDetector.AD_CLASS_WORDS.has(word))
    );
  }

  getProcessedImageCount(): number {
    // A WeakMap has no size; kept for interface compatibility.
    return -1;
  }

  clearProcessedImages(): void {
    this.processedImages = new WeakMap<HTMLImageElement, string>();
  }
}
