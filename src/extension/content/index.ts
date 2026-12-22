import {
  ExtensionMessage,
  TranslateImageMessage,
  TranslationCompleteMessage,
  ErrorMessage,
  ImageSource,
  UserSettings,
  RenderOptions,
  TextRegion,
  Translation,
  LIMIT_REACHED_CODE,
} from '@core/types';
import { payloadRecord } from '@core/message-payload';
import { createOverlayRenderer } from '@core/overlay';
import { ImageDetector, pictureKey } from './image-detector';
import { PageScanner } from './page-scanner';
import { AutoTranslateManager } from './auto-translate-manager';
import { UIController } from './ui-controller';

const IMAGE_ID = 'data-paneltranslate-id';

class ContentScript {
  private overlayRenderer = createOverlayRenderer();
  private imageDetector = new ImageDetector();
  private pageScanner = new PageScanner();
  private autoTranslateManager = new AutoTranslateManager();
  private uiController = new UIController();

  private sessionId: string = '';
  /** Whether this page translates its images as they load. */
  private isAutoTranslateEnabled = false;
  /** Whether the site was on the auto-translate list in the last settings we saw. */
  private isSiteListed = false;
  private currentlyTranslating = new Set<string>();
  /** Resolvers for callers awaiting an image's actual pipeline outcome. */
  private completionWaiters = new Map<string, (outcome: 'done' | 'failed') => void>();
  /** Console-printed secret for the devtools debug bridge (pages can't read it). */
  private debugToken = Math.random().toString(36).slice(2, 12);
  private translatedImages = new Map<
    HTMLImageElement,
    { translations: Translation[]; regions: TextRegion[] }
  >();
  /** The picture each <img> showed when it was given its id. */
  private pictures = new WeakMap<HTMLImageElement, string>();
  private originalViewShown = false;
  private renderOptions: RenderOptions | undefined = undefined;
  private autoInitiated = new Set<string>();
  /** Auto mode queues nothing until this time after a usage limit stopped a translation. */
  private limitBlockedUntil = 0;

  constructor() {
    this.setupMessageHandlers();
    this.setupEventListeners();
    this.initialize();
  }

  private async initialize(): Promise<void> {
    console.log('PanelTranslate content script initializing...');

    try {
      // Pull overlay preferences (text size, colors) for first renders
      const settings = await this.sendMessage<Partial<UserSettings>>({ type: 'GET_SETTINGS' });
      if (settings?.overlaySettings) {
        this.renderOptions = settings.overlaySettings;
        this.overlayRenderer.updateAppearance(settings.overlaySettings);
      }

      // Check if auto-translate is enabled for this site
      await this.checkAutoTranslateStatus();

      // Start page scanning if auto-translate is enabled
      if (this.isAutoTranslateEnabled) {
        await this.startAutoTranslate();
      }

      // Notify background script that content script is ready
      this.sendMessage({
        type: 'CONTENT_SCRIPT_READY',
        payload: { url: window.location.href },
      });

      console.log('PanelTranslate content script initialized');
    } catch (error) {
      console.error('Failed to initialize content script:', error);
    }
  }

  private setupMessageHandlers(): void {
    if (!extensionContextAlive()) return;

    chrome.runtime.onMessage.addListener((message: ExtensionMessage, sender, sendResponse) => {
      this.handleMessage(message, sender, sendResponse);
      return true; // Will respond asynchronously
    });
  }

  private setupEventListeners(): void {
    // Always wire the new-image callback; handleNewImage checks the auto flag.
    // (Registering conditionally here was a bug: the flag is always false at
    // construction, so dynamically loaded images never auto-translated.)
    this.imageDetector.onImageLoaded((img) => {
      this.handleNewImage(img);
    });

    // Right-click context menu support
    document.addEventListener('contextmenu', (event) => {
      const target = event.target as HTMLElement;
      if (target.tagName === 'IMG') {
        this.lastRightClickedImage = target as HTMLImageElement;
      }
    });

    // Keyboard shortcuts are NOT handled here. manifest.json binds
    // Alt+Shift+Y/U/O through chrome.commands, and the background routes each
    // one back to this script as a message. A local keydown listener for the
    // same chords ran in addition to that, so every shortcut toggled twice and
    // a boolean toggle landed back where it started.

    // Page visibility change
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) {
        this.pauseTranslations();
      } else {
        this.resumeTranslations();
      }
    });

    // Debug bridge: lets whoever holds the console-printed token (a human in
    // devtools, or automated debugging) drive translations via postMessage.
    // Page scripts cannot read the console, so pages cannot invoke this.
    console.log(`PanelTranslate debug token: ${this.debugToken}`);
    window.addEventListener('message', (event) => {
      const d = event.data as
        | { __ptDebug?: string; action?: string; srcUrl?: string; targetLanguage?: string }
        | undefined;
      if (!d || d.__ptDebug !== this.debugToken) return;

      if (d.action === 'translateImage' && typeof d.srcUrl === 'string') {
        void this.handleContextImageTranslate({
          type: 'TRANSLATE_CONTEXT_IMAGE',
          payload: { srcUrl: d.srcUrl, targetLanguage: d.targetLanguage },
        } as ExtensionMessage);
      } else if (d.action === 'translateAll') {
        void this.handleTranslateAllImages();
      }
    });
  }

  private async handleMessage(
    message: ExtensionMessage,
    sender: chrome.runtime.MessageSender,
    sendResponse: (response?: unknown) => void
  ): Promise<void> {
    try {
      switch (message.type) {
        case 'TRANSLATION_COMPLETE':
          await this.handleTranslationComplete(message as TranslationCompleteMessage);
          break;

        case 'ERROR':
          this.handleTranslationError(message as ErrorMessage);
          break;

        case 'TRANSLATE_CONTEXT_IMAGE':
          await this.handleContextImageTranslate(message);
          break;

        case 'TRANSLATE_ALL_IMAGES':
          await this.handleTranslateAllImages();
          break;

        case 'TOGGLE_AUTO_TRANSLATE':
          await this.setAutoTranslate(!this.isAutoTranslateEnabled);
          break;

        case 'TRANSLATE_CURRENT_IMAGE':
          await this.translateCurrentImage();
          break;

        case 'TOGGLE_ORIGINAL_VIEW':
          this.toggleOriginalView();
          break;

        case 'AUTO_TRANSLATE_ENABLED':
          await this.setAutoTranslate(true);
          break;

        case 'SETTINGS_CHANGED':
          await this.handleSettingsChanged(message);
          break;

        case 'GET_PAGE_INFO': {
          // Live counts for the popup: what this page offers, and what is translated.
          const primary = this.getPrimaryContentImages();
          const translated = [...this.translatedImages.values()];
          sendResponse({
            success: true,
            processableImages: this.pageScanner.getAllImages().length,
            primaryImages: primary.length,
            translatedImages: translated.length,
            translatedTexts: translated.reduce((sum, { regions }) => sum + regions.length, 0),
          });
          return;
        }

        default:
          console.warn('Unknown message type:', message.type);
      }

      sendResponse({ success: true });
    } catch (error) {
      console.error('Message handling failed:', error);
      sendResponse({
        success: false,
        error: error instanceof Error ? error.message : 'Unknown error',
      });
    }
  }

  private async handleTranslationComplete(message: TranslationCompleteMessage): Promise<void> {
    const { imageId, translations, regions } = message.payload;

    // Find the image element
    const imageElement = this.findImageById(imageId);
    if (!imageElement) {
      console.warn('Image element not found for translation:', imageId);
      return;
    }

    try {
      await this.drawTranslation(imageElement, translations, regions);

      // Store translation data
      this.translatedImages.set(imageElement, { translations, regions });

      // Remove from currently translating set
      this.currentlyTranslating.delete(imageId);
      this.settleWaiter(imageId, 'done');
      this.uiController.hideTranslationIndicator(imageElement);

      // Show completion indicator with a save action
      this.uiController.showTranslationComplete(imageElement, translations.length, () => {
        void this.saveTranslatedImage(imageElement);
      });

      console.log(`Translation completed for image ${imageId}`);
    } catch (error) {
      console.error('Failed to render translation overlay:', error);
      this.handleTranslationError({
        type: 'ERROR',
        payload: {
          error: 'Failed to render translation',
          code: 'RENDER_FAILED',
        },
      });
    }
  }

  /** Draw a translation, but keep it hidden while the originals are being shown. */
  private async drawTranslation(
    image: HTMLImageElement,
    translations: Translation[],
    regions: TextRegion[]
  ): Promise<void> {
    await this.overlayRenderer.renderOverlay(image, translations, regions, this.renderOptions);
    if (this.originalViewShown) {
      this.overlayRenderer.setOverlayVisible(image, false);
    }
  }

  /** Show new overlay settings on what is already translated. Costs no request. */
  private async redrawTranslations(): Promise<void> {
    for (const [image, { translations, regions }] of this.translatedImages) {
      try {
        await this.drawTranslation(image, translations, regions);
      } catch (error) {
        console.error('Failed to redraw a translation:', error);
      }
    }
  }

  private handleTranslationError(message: ErrorMessage): void {
    const { error, code, details } = message.payload;

    // Log error
    console.error(`Translation error [${code}]:`, error);

    // Clear the failed request and offer a one-click retry when the failing
    // image is still on the page.
    const failedId = details?.imageId as string | undefined;
    const failedImage = failedId ? this.findImageById(failedId) : null;
    const wasAuto = failedId ? this.autoInitiated.delete(failedId) : false;

    if (failedId) {
      this.currentlyTranslating.delete(failedId);
      // A text-free image is a completed outcome, not a failure.
      this.settleWaiter(failedId, code === 'NO_TEXT' ? 'done' : 'failed');
    } else {
      this.currentlyTranslating.clear();
    }

    if (failedImage) {
      this.uiController.hideTranslationIndicator(failedImage);
    }

    // Text-free images are normal, not failures. Manual runs get a quiet info
    // note; auto mode skips silently instead of spamming toasts per image.
    if (code === 'NO_TEXT') {
      if (!wasAuto) {
        this.uiController.showMessage('No text found in this image', 'info');
      }
      return;
    }

    // A reached usage limit is not retried: a Retry button would fail the same
    // way, and auto mode stops queueing images until the limit can pass again.
    if (code === LIMIT_REACHED_CODE) {
      const alreadyBlocked = this.isLimitBlocked();
      const retryAfterMs = Number(details?.retryAfterMs);
      this.limitBlockedUntil =
        Date.now() + (Number.isFinite(retryAfterMs) && retryAfterMs > 0 ? retryAfterMs : 60_000);
      if (!wasAuto || !alreadyBlocked) {
        this.uiController.showError(error, code);
      }
      return;
    }

    if (failedImage) {
      this.uiController.showError(error, code, {
        label: 'Retry',
        onClick: () => {
          this.translatedImages.delete(failedImage);
          void this.translateImage(failedImage);
        },
      });
    } else {
      this.uiController.showError(error, code);
    }
  }

  private async saveTranslatedImage(imageElement: HTMLImageElement): Promise<void> {
    const data = this.translatedImages.get(imageElement);
    const url = imageElement.currentSrc || imageElement.src;
    if (!data || !url) {
      this.uiController.showMessage('Nothing to save for this image yet', 'warning');
      return;
    }

    const response = await this.sendMessage<{ success?: boolean; error?: string }>({
      type: 'SAVE_TRANSLATED_IMAGE',
      payload: {
        source: this.captureImageSource(imageElement, url),
        regions: data.regions,
        translations: data.translations,
        pageUrl: window.location.href,
      },
    });

    if (response?.success) {
      this.uiController.showMessage('Saved to Downloads/PanelTranslate', 'success');
    } else {
      this.uiController.showError(
        response?.error || 'Could not save the translated image',
        'SAVE_FAILED'
      );
    }
  }

  private async handleContextImageTranslate(message: ExtensionMessage): Promise<void> {
    const { srcUrl, targetLanguage } = payloadRecord(message);
    if (typeof srcUrl !== 'string' || !srcUrl) return;

    // Find image by src URL
    const images = document.querySelectorAll('img');
    const targetImage = Array.from(images).find(
      (img) => img.src === srcUrl || img.currentSrc === srcUrl
    );

    if (!targetImage) {
      console.warn('Target image not found:', srcUrl);
      return;
    }

    // Explicit re-invocation forces a fresh translation: clear any existing
    // overlay and cached result so "translate again" actually retries.
    if (this.translatedImages.has(targetImage)) {
      this.overlayRenderer.clearOverlay(targetImage);
      this.translatedImages.delete(targetImage);
    }

    await this.translateImage(
      targetImage,
      typeof targetLanguage === 'string' ? targetLanguage : undefined
    );
  }

  /**
   * The images a reader is actually on the page for. Thumbnails, covers, and
   * site chrome sit far below real comic panels in pixel area, so "translate
   * the page" and auto mode stick to substantial images. When nothing clears
   * the bar (ordinary pages with modest images), fall back to everything
   * processable so generic pages still work.
   */
  private getPrimaryContentImages(): HTMLImageElement[] {
    const all = this.pageScanner.getAllImages();
    const substantial = all.filter((img) => {
      const width = img.naturalWidth || img.width;
      const height = img.naturalHeight || img.height;
      return width * height >= 200_000 || height >= 800;
    });
    return substantial.length > 0 ? substantial : all;
  }

  private async handleTranslateAllImages(): Promise<void> {
    const images = this.getPrimaryContentImages();

    if (images.length === 0) {
      this.uiController.showMessage(
        'No translatable images found on this page. You can also right-click any image and pick Translate with PanelTranslate.'
      );
      return;
    }

    // Show progress notification
    this.uiController.showProgress(`Translating ${images.length} images...`, 0);

    // Await each image's REAL outcome (overlay, failure, or no-text), not the
    // dispatch ack: the old version declared success while OCR was still
    // running, then errors contradicted it seconds later.
    let done = 0;
    let failed = 0;
    let processed = 0;
    const batchSize = 3; // Process in batches to avoid overwhelming the system

    for (let i = 0; i < images.length; i += batchSize) {
      const batch = images.slice(i, i + batchSize);

      await Promise.allSettled(
        batch.map(async (img) => {
          const imageId = this.getOrCreateImageId(img);
          const outcomePromise = this.waitForTranslation(imageId, 180_000);
          const dispatch = await this.translateImage(img);

          let outcome: 'done' | 'failed';
          if (dispatch === 'skipped') {
            // Already translated or not translatable; settle the waiter so it
            // cannot dangle, and count it as done.
            this.settleWaiter(imageId, 'done');
            outcome = await outcomePromise;
          } else {
            outcome = await outcomePromise;
          }

          processed += 1;
          if (outcome === 'done') {
            done += 1;
          } else {
            failed += 1;
          }
          this.uiController.updateProgress(
            (processed / images.length) * 100,
            `${processed}/${images.length} processed`
          );
        })
      );
    }

    this.uiController.hideProgress();
    if (failed === 0) {
      this.uiController.showMessage(`Translated ${done} image${done === 1 ? '' : 's'}`, 'success');
    } else {
      this.uiController.showMessage(
        `Translated ${done} of ${images.length} images; ${failed} failed`,
        'warning'
      );
    }
  }

  private async setAutoTranslate(enabled: boolean): Promise<void> {
    if (enabled === this.isAutoTranslateEnabled) return;
    this.isAutoTranslateEnabled = enabled;
    this.uiController.showMessage(
      `Auto-translate ${enabled ? 'enabled' : 'disabled'} for this page`
    );

    if (enabled) {
      await this.startAutoTranslate();
    } else {
      this.stopAutoTranslate();
    }
  }

  private async translateCurrentImage(): Promise<void> {
    // Try to find currently focused or hovered image
    const focusedImage = this.findFocusedImage();

    if (focusedImage) {
      await this.translateImage(focusedImage);
    } else {
      this.uiController.showMessage('No image selected. Hover over an image and try again.');
    }
  }

  private toggleOriginalView(): void {
    // Toggle between original and translated view for all translated images.
    // Overlays are hidden, not destroyed, so toggling back is instant.
    this.originalViewShown = !this.originalViewShown;
    this.overlayRenderer.setAllOverlaysVisible(!this.originalViewShown);
    this.uiController.showMessage(
      this.originalViewShown ? 'Showing original' : 'Showing translation',
      'info'
    );
  }

  private async handleSettingsChanged(message: ExtensionMessage): Promise<void> {
    const payloadSettings = payloadRecord(message).settings;
    if (payloadSettings === null || typeof payloadSettings !== 'object') return;
    const settings = payloadSettings as Partial<UserSettings>;

    // Update renderer settings
    if (settings.overlaySettings) {
      const before = JSON.stringify(this.renderOptions);
      this.renderOptions = settings.overlaySettings;
      this.overlayRenderer.updateAppearance(settings.overlaySettings);
      if (JSON.stringify(this.renderOptions) !== before) {
        await this.redrawTranslations();
      }
    }

    // New limits may lift a block that was in place.
    if (settings.rateLimits) {
      this.limitBlockedUntil = 0;
    }

    // Follow the site list, but only when this site was added to it or taken off
    // it. Any other change leaves alone what the shortcut set for this page.
    if (settings.autoTranslateSites) {
      const isListed = settings.autoTranslateSites.includes(window.location.hostname);
      if (isListed !== this.isSiteListed) {
        this.isSiteListed = isListed;
        await this.setAutoTranslate(isListed);
      }
    }
  }

  private isLimitBlocked(): boolean {
    return Date.now() < this.limitBlockedUntil;
  }

  private async startAutoTranslate(): Promise<void> {
    console.log('Starting auto-translate mode');

    // Start monitoring for new images
    this.imageDetector.startMonitoring();

    // Scan existing images (primary content only: no OCR burn on thumbnails)
    const existingImages = this.getPrimaryContentImages();

    // Translate existing images that contain text
    for (const img of existingImages) {
      if (!this.isAutoTranslateEnabled || this.isLimitBlocked()) break;
      if (await this.imageDetector.hasText(img)) {
        await this.translateImage(img, undefined, { auto: true });
      }
    }

    this.autoTranslateManager.setEnabled(true);
  }

  private stopAutoTranslate(): void {
    console.log('Stopping auto-translate mode');

    this.imageDetector.stopMonitoring();
    this.autoTranslateManager.setEnabled(false);
  }

  private async handleNewImage(img: HTMLImageElement): Promise<void> {
    if (!this.isAutoTranslateEnabled) return;

    // A usage limit was just reached: do not queue more work for it.
    if (this.isLimitBlocked()) return;

    // Auto mode sticks to primary content; thumbnails and covers are skipped.
    if (!this.getPrimaryContentImages().includes(img)) return;

    // Check if image likely contains text
    if (await this.imageDetector.hasText(img)) {
      await this.translateImage(img, undefined, { auto: true });
    }
  }

  private async translateImage(
    imageElement: HTMLImageElement,
    targetLanguage?: string,
    flags?: { auto?: boolean }
  ): Promise<'dispatched' | 'skipped'> {
    const imageId = this.getOrCreateImageId(imageElement);
    if (flags?.auto && this.isLimitBlocked()) {
      return 'skipped';
    }
    if (flags?.auto) {
      this.autoInitiated.add(imageId);
    }

    // Skip if already translating
    if (this.currentlyTranslating.has(imageId)) {
      return 'skipped';
    }

    // Skip if already translated (unless forced)
    if (this.translatedImages.has(imageElement)) {
      return 'skipped';
    }

    const url = imageElement.currentSrc || imageElement.src;
    if (!url) {
      this.uiController.showError('Image has no source URL', 'NO_SOURCE');
      return 'skipped';
    }

    try {
      this.currentlyTranslating.add(imageId);

      // Show translation indicator
      this.uiController.showTranslationIndicator(imageElement);

      const target = targetLanguage || (await this.getDefaultTargetLanguage());

      // Prefer the pixels the page already downloaded (as a data URL), falling
      // back to the raw URL for the background to fetch. Hotlink-protected
      // sites serve the page happily but 403 the extension's own refererless
      // fetch, so re-downloading is the fragile path, not the safe one.
      const message: TranslateImageMessage = {
        type: 'TRANSLATE_IMAGE',
        payload: {
          imageId,
          source: this.captureImageSource(imageElement, url),
          naturalWidth: imageElement.naturalWidth || imageElement.width,
          naturalHeight: imageElement.naturalHeight || imageElement.height,
          targetLanguage: target,
          options: {
            sourceLanguage: 'auto',
            targetLanguage: target,
            contextAware: true,
            preserveFormatting: true,
          },
        },
      };

      const ack = await this.sendMessage<{ error?: string }>(message);
      if (!ack || ack.error) {
        throw new Error(ack?.error || 'Background did not accept the request');
      }
      return 'dispatched';
    } catch (error) {
      console.error('Failed to initiate translation:', error);
      this.currentlyTranslating.delete(imageId);
      this.settleWaiter(imageId, 'failed');
      this.uiController.hideTranslationIndicator(imageElement);
      return 'skipped';
    }
  }

  /** Resolve a pending waiter for an image's pipeline outcome, if any. */
  private settleWaiter(imageId: string | undefined, outcome: 'done' | 'failed'): void {
    if (!imageId) return;
    const waiter = this.completionWaiters.get(imageId);
    if (waiter) {
      waiter(outcome);
    }
  }

  /**
   * A promise for an image's REAL pipeline outcome (overlay rendered, failed,
   * or judged text-free), as opposed to the dispatch acknowledgement, which
   * returns long before OCR even starts.
   */
  private waitForTranslation(imageId: string, timeoutMs: number): Promise<'done' | 'failed'> {
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.completionWaiters.delete(imageId);
        resolve('failed');
      }, timeoutMs);
      this.completionWaiters.set(imageId, (outcome) => {
        clearTimeout(timer);
        this.completionWaiters.delete(imageId);
        resolve(outcome);
      });
    });
  }

  /** The image a request was made for, if it still shows the same picture. */
  private findImageById(imageId: string): HTMLImageElement | null {
    const images = document.querySelectorAll<HTMLImageElement>(
      `img[${IMAGE_ID}="${CSS.escape(imageId)}"]`
    );
    return Array.from(images).find((img) => this.pictures.get(img) === pictureKey(img)) ?? null;
  }

  /**
   * Prefer pixels the page already downloaded. Hotlink-protected sites (most
   * webtoon aggregators) render images fine in the page but answer the
   * extension's own refererless fetch with 403, so re-downloading by URL is
   * the fragile path. Same-origin and CORS-clean images are captured from a
   * canvas at natural resolution and shipped as a data URL; cross-origin
   * images taint the canvas (toDataURL throws) and fall back to the URL for
   * the background to fetch under host permissions.
   */
  private captureImageSource(img: HTMLImageElement, url: string): ImageSource {
    try {
      const width = img.naturalWidth || img.width;
      const height = img.naturalHeight || img.height;
      if (!width || !height) {
        return { kind: 'url', url };
      }

      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        return { kind: 'url', url };
      }

      ctx.drawImage(img, 0, 0, width, height);
      return { kind: 'dataUrl', dataUrl: canvas.toDataURL('image/png') };
    } catch {
      // Tainted canvas or capture failure: let the background try the URL.
      return { kind: 'url', url };
    }
  }

  private getOrCreateImageId(img: HTMLImageElement): string {
    this.forgetEarlierPicture(img);
    const existing = img.getAttribute(IMAGE_ID);
    if (existing) {
      return existing;
    }
    const id = `img_${Date.now()}_${Math.random().toString(36).slice(2, 11)}`;
    img.setAttribute(IMAGE_ID, id);
    this.pictures.set(img, pictureKey(img));
    img.addEventListener('load', this.handlePictureChange);
    img.addEventListener('error', this.handlePictureChange);
    return id;
  }

  private readonly handlePictureChange = (event: Event): void => {
    this.forgetEarlierPicture(event.currentTarget as HTMLImageElement);
  };

  /**
   * Many readers show the next page in the same <img>. What belonged to the page
   * before it must go then: the translation over it, the "Translating..." note,
   * and the id, which stands for a picture and not for the element that shows it.
   */
  private forgetEarlierPicture(img: HTMLImageElement): void {
    const id = img.getAttribute(IMAGE_ID);
    if (!id || this.pictures.get(img) === pictureKey(img)) return;

    // Without a picture on record this is a copy the page made of another image,
    // id included. What belongs to that one stays.
    if (this.pictures.has(img)) {
      this.overlayRenderer.clearOverlay(img);
      this.translatedImages.delete(img);
      this.uiController.hideTranslationIndicator(img);
      this.currentlyTranslating.delete(id);
      this.settleWaiter(id, 'failed');
    }
    img.removeAttribute(IMAGE_ID);
  }

  private findFocusedImage(): HTMLImageElement | null {
    // Try to find currently focused, hovered, or last clicked image
    const focused = document.querySelector('img:focus') as HTMLImageElement;
    if (focused) return focused;

    const hovered = document.querySelector('img:hover') as HTMLImageElement;
    if (hovered) return hovered;

    return this.lastRightClickedImage;
  }

  private lastRightClickedImage: HTMLImageElement | null = null;

  private pauseTranslations(): void {
    // Pause ongoing translations when page becomes hidden
    console.log('Pausing translations - page hidden');
  }

  private resumeTranslations(): void {
    // Resume translations when page becomes visible
    console.log('Resuming translations - page visible');
  }

  private async checkAutoTranslateStatus(): Promise<void> {
    // Check if auto-translate is enabled for current site
    const response = await this.sendMessage<{ enabled?: boolean }>({
      type: 'GET_SITE_AUTO_TRANSLATE_STATUS',
      payload: { hostname: window.location.hostname },
    });

    this.isSiteListed = response?.enabled || false;
    this.isAutoTranslateEnabled = this.isSiteListed;
  }

  private async getDefaultTargetLanguage(): Promise<string> {
    const response = await this.sendMessage<Partial<UserSettings>>({
      type: 'GET_SETTINGS',
    });

    return response?.defaultLanguage || 'en';
  }

  /** Sends a message to the background; resolves undefined when the extension context is gone. */
  private sendMessage<T = Record<string, unknown>>(
    message: ExtensionMessage
  ): Promise<T | undefined> {
    return new Promise((resolve) => {
      if (!extensionContextAlive()) {
        resolve(undefined);
        return;
      }

      try {
        chrome.runtime.sendMessage(message, (response) => {
          // Touching lastError marks it handled. Without this, a send that
          // fails (worker asleep, context torn down) logs "Unchecked
          // runtime.lastError" on every call.
          void chrome.runtime.lastError;
          resolve(response);
        });
      } catch {
        // The context died between the check above and the send.
        resolve(undefined);
      }
    });
  }
}

/**
 * A content script outlives the extension that injected it. Reloading or
 * updating the extension orphans every copy already sitting in an open tab:
 * the code keeps running but its `chrome.runtime` is torn away, so touching it
 * throws. That is not hypothetical, it happens on every update. Check before
 * every entry point so an orphaned script goes quiet instead of throwing an
 * uncaught TypeError into the page's console.
 */
function extensionContextAlive(): boolean {
  try {
    return typeof chrome !== 'undefined' && Boolean(chrome.runtime?.id);
  } catch {
    return false;
  }
}

// Initialize content script when DOM is ready
function startContentScript(): void {
  if (!extensionContextAlive()) return;
  new ContentScript();
}

if (document.readyState === 'loading') {
  // The extension can be reloaded between now and DOMContentLoaded, which is
  // exactly when this fires into a context that no longer exists.
  document.addEventListener('DOMContentLoaded', startContentScript);
} else {
  startContentScript();
}
