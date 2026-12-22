import { getAnalytics, AnalyticsManager } from '../../core/analytics';

// Performance monitor for popup
export class PopupPerformanceMonitor {
  private analytics: AnalyticsManager | null;
  private observer: PerformanceObserver | null = null;
  private memoryInterval: ReturnType<typeof setInterval> | null = null;
  private loadHandler: (() => void) | null = null;
  private clickHandler: ((e: Event) => void) | null = null;

  constructor() {
    this.analytics = getAnalytics();
    this.setupPerformanceMonitoring();
  }

  private setupPerformanceMonitoring(): void {
    if (!this.analytics) return;

    // Monitor popup loading performance
    if (performance.mark && performance.measure) {
      performance.mark('popup-start');

      this.loadHandler = () => {
        performance.mark('popup-end');
        performance.measure('popup-load-time', 'popup-start', 'popup-end');

        const measure = performance.getEntriesByName('popup-load-time')[0];
        if (measure) {
          this.analytics?.recordMetric('popup_load_time', measure.duration, 'ms');
        }
      };
      window.addEventListener('load', this.loadHandler);
    }

    // Monitor memory usage
    this.memoryInterval = setInterval(() => {
      this.analytics?.recordMemoryUsage();
    }, 30000); // Every 30 seconds

    // Monitor user interactions
    this.clickHandler = (e) => {
      const target = e.target as HTMLElement;
      if (target.tagName === 'BUTTON' || target.closest('button')) {
        const buttonText = target.textContent?.trim() || 'unknown';
        this.analytics?.trackEvent('popup_interaction', 'ui', 'button_click', {
          label: buttonText,
        });
      }
    };
    document.addEventListener('click', this.clickHandler);
  }

  public cleanup(): void {
    if (this.observer) {
      this.observer.disconnect();
    }
    if (this.memoryInterval !== null) {
      clearInterval(this.memoryInterval);
      this.memoryInterval = null;
    }
    if (this.loadHandler) {
      window.removeEventListener('load', this.loadHandler);
      this.loadHandler = null;
    }
    if (this.clickHandler) {
      document.removeEventListener('click', this.clickHandler);
      this.clickHandler = null;
    }
  }
}
