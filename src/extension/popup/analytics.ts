// Analytics UI components for popup
import { getAnalytics, AnalyticsManager } from '../../core/analytics';

/** Display names for the language codes the extension offers. */
const LANGUAGE_NAMES = new Map<string, string>([
  ['auto', 'Auto-detect'],
  ['en', 'English'],
  ['ja', 'Japanese'],
  ['ko', 'Korean'],
  ['zh', 'Chinese (Simplified)'],
  ['zh-cn', 'Chinese (Simplified)'],
  ['zh-tw', 'Chinese (Traditional)'],
  ['es', 'Spanish'],
  ['fr', 'French'],
  ['de', 'German'],
  ['ru', 'Russian'],
  ['pt', 'Portuguese'],
  ['it', 'Italian'],
  ['ar', 'Arabic'],
  ['hi', 'Hindi'],
  ['th', 'Thai'],
  ['vi', 'Vietnamese'],
]);

/**
 * Split a stored "<source>-<target>" key. Codes such as zh-tw contain a hyphen
 * themselves, so neither the first nor the last hyphen is always the right
 * cut. Try every cut and keep the one whose halves look most like language
 * codes: a known code scores 2, a regional form of a known code (pt-br)
 * scores 1. Ties go to the earliest cut.
 */
export function splitLanguagePair(pair: string): [string, string] {
  const parts = pair.split('-');
  const score = (code: string): number =>
    LANGUAGE_NAMES.has(code) ? 2 : LANGUAGE_NAMES.has(code.split('-')[0]) ? 1 : 0;

  let best: [string, string] = [pair, ''];
  let bestScore = -1;
  for (let i = 1; i < parts.length; i++) {
    const from = parts.slice(0, i).join('-');
    const to = parts.slice(i).join('-');
    const total = score(from) + score(to);
    if (total > bestScore) {
      best = [from, to];
      bestScore = total;
    }
  }
  return best;
}

export class PopupAnalytics {
  private analytics: AnalyticsManager | null;
  private container: HTMLElement;

  constructor(container: HTMLElement) {
    this.analytics = getAnalytics();
    this.container = container;
    this.render();
    this.setupEventListeners();
  }

  private render(): void {
    const stats = this.analytics?.getUsageStats();
    if (!stats) return;

    const today = new Date().toISOString().split('T')[0];
    const todaysUsage = stats.dailyUsage[today] || 0;

    this.container.innerHTML = `
      <div class="analytics-section">
        <div class="section-header">
          <h3 class="section-title">Usage Statistics</h3>
        </div>
        
        <div class="stats-grid">
          <div class="stat-item">
            <span class="stat-value">${todaysUsage}</span>
            <span class="stat-label">Today</span>
          </div>
          
          <div class="stat-item">
            <span class="stat-value">${stats.totalTranslations}</span>
            <span class="stat-label">Total Translations</span>
          </div>
          
          <div class="stat-item">
            <span class="stat-value">${Math.round((stats.averageTranslationTime / 1000) * 10) / 10}s</span>
            <span class="stat-label">Avg Time</span>
          </div>
          
          <div class="stat-item">
            <span class="stat-value">${Math.round((1 - stats.errorRate) * 100)}%</span>
            <span class="stat-label">Success Rate</span>
          </div>
        </div>

        ${this.renderPopularLanguages(stats.popularLanguagePairs)}
        
        <div class="analytics-actions">
          <button id="export-analytics" class="btn btn-secondary btn-small">
            📊 Export Data
          </button>
          <button id="clear-analytics" class="btn btn-secondary btn-small">
            🗑️ Clear Stats
          </button>
        </div>
      </div>
    `;
  }

  private renderPopularLanguages(languagePairs: Record<string, number>): string {
    const sortedPairs = Object.entries(languagePairs)
      .sort(([, a], [, b]) => b - a)
      .slice(0, 3);

    if (sortedPairs.length === 0) {
      return '';
    }

    const items = sortedPairs
      .map(([pair, count]) => {
        const [from, to] = splitLanguagePair(pair);
        const fromName = LANGUAGE_NAMES.get(from) ?? from;
        const toName = LANGUAGE_NAMES.get(to) ?? to;

        return `
        <div class="language-pair-item">
          <span class="language-pair">${fromName} → ${toName}</span>
          <span class="usage-count">${count}</span>
        </div>
      `;
      })
      .join('');

    return `
      <div class="popular-languages">
        <h4>Most Used</h4>
        <div class="language-pairs">
          ${items}
        </div>
      </div>
    `;
  }

  private setupEventListeners(): void {
    const exportBtn = this.container.querySelector('#export-analytics');
    const clearBtn = this.container.querySelector('#clear-analytics');

    exportBtn?.addEventListener('click', () => {
      this.exportAnalytics();
    });

    clearBtn?.addEventListener('click', () => {
      this.clearAnalytics();
    });
  }

  private exportAnalytics(): void {
    if (!this.analytics) return;

    const data = this.analytics.exportAnalytics();
    const blob = new Blob([JSON.stringify(data, null, 2)], {
      type: 'application/json',
    });

    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `paneltranslate-analytics-${new Date().toISOString().split('T')[0]}.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);

    // Show feedback
    this.showNotification('Analytics data exported successfully!', 'success');
  }

  private clearAnalytics(): void {
    if (!this.analytics) return;

    if (confirm('Are you sure you want to clear all analytics data? This cannot be undone.')) {
      this.analytics.clear();
      this.render(); // Re-render with cleared data
      this.showNotification('Analytics data cleared', 'success');
    }
  }

  private showNotification(message: string, type: 'success' | 'error'): void {
    const notification = document.createElement('div');
    notification.className = `notification notification-${type}`;
    notification.textContent = message;

    document.body.appendChild(notification);

    setTimeout(() => {
      notification.remove();
    }, 3000);
  }

  // Update display when new data is available
  public update(): void {
    this.render();
  }
}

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
