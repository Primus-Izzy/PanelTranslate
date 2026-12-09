import { ExtensionMessage } from '@core/types';

/** A usage limit (Settings > Usage Limits) is reached. Retrying cannot help, so it is never retried. */
export class UsageLimitError extends Error {
  constructor(
    message: string,
    readonly retryAfterMs: number
  ) {
    super(message);
    this.name = 'UsageLimitError';
  }
}

interface RateLimitReply {
  canProcess?: boolean;
  reason?: string;
  retryAfterMs?: number;
}

export class AutoTranslateManager {
  private isEnabled = false;
  private processingQueue: HTMLImageElement[] = [];
  private isProcessing = false;
  /** Set by pauseProcessing(): no new batch starts until resumeProcessing(). */
  private isPaused = false;
  /**
   * Counts processing loops. Each new loop takes the next number, so a loop
   * still waiting on its last batch when a newer one starts (auto-translate
   * switched off and on again) exits instead of running beside it.
   */
  private processingRun = 0;
  private maxConcurrent = 3;
  private processingDelay = 1000; // ms between batches
  private retryAttempts = new Map<HTMLImageElement, number>();
  private maxRetries = 2;
  /** Nothing is queued until this time after a usage limit was reached. */
  private limitBlockedUntil = 0;

  private settings = {
    batchSize: 3,
    delayBetweenBatches: 1000,
    prioritizeViewport: true,
    respectRateLimit: true,
    pauseOnHidden: true,
  };

  constructor() {
    this.setupVisibilityHandling();
  }

  setEnabled(enabled: boolean): void {
    this.isEnabled = enabled;

    if (enabled) {
      this.startProcessing();
    } else {
      this.stopProcessing();
    }
  }

  isAutoTranslateEnabled(): boolean {
    return this.isEnabled;
  }

  addImageToQueue(img: HTMLImageElement, priority: 'high' | 'normal' | 'low' = 'normal'): void {
    if (!this.isEnabled) return;

    // A usage limit is in force: do not queue more images.
    if (Date.now() < this.limitBlockedUntil) return;

    // Check if image is already in queue
    if (this.processingQueue.includes(img)) return;

    // Add to queue based on priority
    if (priority === 'high') {
      this.processingQueue.unshift(img);
    } else {
      this.processingQueue.push(img);
    }

    // Start processing if not already running
    if (!this.isProcessing) {
      this.startProcessing();
    }
  }

  removeImageFromQueue(img: HTMLImageElement): void {
    const index = this.processingQueue.indexOf(img);
    if (index > -1) {
      this.processingQueue.splice(index, 1);
    }
  }

  updateSettings(newSettings: Partial<typeof this.settings>): void {
    this.settings = { ...this.settings, ...newSettings };
    this.maxConcurrent = this.settings.batchSize;
    this.processingDelay = this.settings.delayBetweenBatches;
  }

  getQueueStatus(): QueueStatus {
    return {
      isEnabled: this.isEnabled,
      isProcessing: this.isProcessing,
      queueLength: this.processingQueue.length,
      currentBatchSize: this.maxConcurrent,
      settings: { ...this.settings },
    };
  }

  clearQueue(): void {
    this.processingQueue = [];
    this.retryAttempts.clear();
  }

  pauseProcessing(): void {
    // The running loop sees the flag before its next batch and stops; the
    // batch already in flight finishes. isProcessing stays true until then, so
    // a quick resume carries on with the same loop instead of starting a
    // second one beside it.
    this.isPaused = true;
  }

  resumeProcessing(): void {
    this.isPaused = false;
    if (this.isEnabled && this.processingQueue.length > 0) {
      this.startProcessing();
    }
  }

  private async startProcessing(): Promise<void> {
    if (this.isProcessing || this.isPaused || !this.isEnabled) return;

    this.isProcessing = true;
    const run = ++this.processingRun;

    console.log('Auto-translate manager started processing queue');

    while (
      this.processingQueue.length > 0 &&
      this.isEnabled &&
      !this.isPaused &&
      run === this.processingRun
    ) {
      // Check if page is hidden and should pause
      if (this.settings.pauseOnHidden && document.hidden) {
        console.log('Pausing auto-translate processing - page hidden');
        await this.waitForVisibility();
        continue;
      }

      // Process next batch
      await this.processNextBatch();

      // Delay between batches to avoid overwhelming the system
      if (this.processingQueue.length > 0) {
        await this.delay(this.processingDelay);
      }
    }

    // Once a newer loop has started, the flag is its to clear.
    if (run === this.processingRun) {
      this.isProcessing = false;
    }
    console.log('Auto-translate manager finished processing queue');
  }

  private stopProcessing(): void {
    this.isProcessing = false;
    this.clearQueue();
  }

  private async processNextBatch(): Promise<void> {
    const batchSize = Math.min(this.maxConcurrent, this.processingQueue.length);
    const batch = this.processingQueue.splice(0, batchSize);

    // Sort batch by priority (viewport images first if enabled)
    if (this.settings.prioritizeViewport) {
      batch.sort((a, b) => {
        const aInViewport = this.isImageInViewport(a);
        const bInViewport = this.isImageInViewport(b);

        if (aInViewport && !bInViewport) return -1;
        if (!aInViewport && bInViewport) return 1;
        return 0;
      });
    }

    console.log(`Processing batch of ${batch.length} images`);

    // Process batch in parallel
    const promises = batch.map((img) => this.processImage(img));
    const results = await Promise.allSettled(promises);

    // Handle failed translations
    results.forEach((result, index) => {
      if (result.status === 'rejected') {
        const img = batch[index];
        this.handleProcessingError(img, result.reason);
      }
    });
  }

  private async processImage(img: HTMLImageElement): Promise<void> {
    try {
      // Check rate limits if enabled
      if (this.settings.respectRateLimit) {
        const limit = await this.checkRateLimit();
        if (!limit.canProcess) {
          throw new UsageLimitError(
            limit.reason || 'Usage limit reached',
            limit.retryAfterMs ?? 60_000
          );
        }
      }

      // Dispatch custom event for image processing
      const processingEvent = new CustomEvent('paneltranslate:image-processing', {
        detail: { image: img },
      });
      document.dispatchEvent(processingEvent);

      // The actual translation will be handled by the content script's main logic
      // This manager just coordinates the queue and timing

      console.log('Auto-translate processing image:', img.src);

      // Reset retry count on successful processing
      this.retryAttempts.delete(img);
    } catch (error) {
      console.error('Auto-translate processing failed:', error);
      throw error;
    }
  }

  private handleProcessingError(img: HTMLImageElement, error: unknown): void {
    if (error instanceof UsageLimitError) {
      // No retry: stop queueing until the limit can pass again.
      this.limitBlockedUntil = Date.now() + error.retryAfterMs;
      this.retryAttempts.delete(img);
      this.clearQueue();
      document.dispatchEvent(
        new CustomEvent('paneltranslate:processing-error', { detail: { image: img, error } })
      );
      return;
    }

    const retries = this.retryAttempts.get(img) || 0;

    if (retries < this.maxRetries) {
      // Retry with lower priority
      this.retryAttempts.set(img, retries + 1);
      this.addImageToQueue(img, 'low');

      console.log(
        `Retrying image processing (attempt ${retries + 1}/${this.maxRetries}):`,
        img.src
      );
    } else {
      // Max retries reached, give up
      this.retryAttempts.delete(img);
      console.error(`Failed to process image after ${this.maxRetries} retries:`, img.src, error);

      // Dispatch error event
      const errorEvent = new CustomEvent('paneltranslate:processing-error', {
        detail: { image: img, error },
      });
      document.dispatchEvent(errorEvent);
    }
  }

  private setupVisibilityHandling(): void {
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) {
        if (this.settings.pauseOnHidden) {
          console.log('Page hidden, pausing auto-translate processing');
        }
      } else {
        if (this.isEnabled && this.processingQueue.length > 0 && !this.isProcessing) {
          console.log('Page visible, resuming auto-translate processing');
          this.startProcessing();
        }
      }
    });
  }

  private async waitForVisibility(): Promise<void> {
    return new Promise((resolve) => {
      if (!document.hidden) {
        resolve();
        return;
      }

      const handleVisibilityChange = () => {
        if (!document.hidden) {
          document.removeEventListener('visibilitychange', handleVisibilityChange);
          resolve();
        }
      };

      document.addEventListener('visibilitychange', handleVisibilityChange);
    });
  }

  private isImageInViewport(img: HTMLImageElement): boolean {
    const rect = img.getBoundingClientRect();
    const windowHeight = window.innerHeight || document.documentElement.clientHeight;
    const windowWidth = window.innerWidth || document.documentElement.clientWidth;

    return (
      rect.top >= 0 && rect.left >= 0 && rect.bottom <= windowHeight && rect.right <= windowWidth
    );
  }

  private async checkRateLimit(): Promise<RateLimitReply> {
    try {
      // Query background script for current rate limit status
      const response = await this.sendMessage({
        type: 'CHECK_RATE_LIMIT',
      });

      // No answer (worker asleep, context gone): the background still enforces
      // the limits before each provider call, so do not block here.
      return response && typeof response.canProcess === 'boolean' ? response : { canProcess: true };
    } catch (error) {
      console.warn('Failed to check rate limit:', error);
      return { canProcess: true }; // Assume OK if check fails
    }
  }

  private sendMessage(message: ExtensionMessage): Promise<RateLimitReply | undefined> {
    return new Promise((resolve) => {
      chrome.runtime.sendMessage(message, (response) => {
        resolve(response);
      });
    });
  }

  private delay(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  // Advanced queue management
  prioritizeImages(images: HTMLImageElement[]): void {
    // Move specified images to front of queue
    images.forEach((img) => {
      this.removeImageFromQueue(img);
      this.addImageToQueue(img, 'high');
    });
  }

  deprioritizeImages(images: HTMLImageElement[]): void {
    // Move specified images to back of queue
    images.forEach((img) => {
      this.removeImageFromQueue(img);
      this.addImageToQueue(img, 'low');
    });
  }

  getImagePriority(img: HTMLImageElement): number {
    const index = this.processingQueue.indexOf(img);
    return index === -1 ? -1 : this.processingQueue.length - index;
  }

  estimateProcessingTime(): number {
    const avgProcessingTime = 3000; // 3 seconds per image
    const remainingImages = this.processingQueue.length;
    if (remainingImages === 0) {
      return 0;
    }
    const batchesNeeded = Math.ceil(remainingImages / this.maxConcurrent);
    const totalDelay = (batchesNeeded - 1) * this.processingDelay;

    return (remainingImages * avgProcessingTime) / this.maxConcurrent + totalDelay;
  }

  getProcessingStats(): ProcessingStats {
    return {
      queueLength: this.processingQueue.length,
      isProcessing: this.isProcessing,
      estimatedTimeRemaining: this.estimateProcessingTime(),
      retryCount: this.retryAttempts.size,
      batchSize: this.maxConcurrent,
      settings: { ...this.settings },
    };
  }
}

// Type definitions
interface AutoTranslateSettings {
  batchSize: number;
  delayBetweenBatches: number;
  prioritizeViewport: boolean;
  respectRateLimit: boolean;
  pauseOnHidden: boolean;
}

interface QueueStatus {
  isEnabled: boolean;
  isProcessing: boolean;
  queueLength: number;
  currentBatchSize: number;
  settings: AutoTranslateSettings;
}

interface ProcessingStats {
  queueLength: number;
  isProcessing: boolean;
  estimatedTimeRemaining: number;
  retryCount: number;
  batchSize: number;
  settings: AutoTranslateSettings;
}
