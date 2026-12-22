// Analytics and Performance Monitoring for PanelTranslate
// Typed storage reads: @types/chrome 0.3 infers an empty object type for a bare string key.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type StorageItems = Record<string, any>;

export interface AnalyticsEvent {
  name: string;
  category: 'translation' | 'ocr' | 'ui' | 'error' | 'performance';
  action: string;
  label?: string;
  value?: number;
  timestamp: number;
  sessionId: string;
  metadata?: Record<string, unknown>;
}

export interface PerformanceMetric {
  name: string;
  value: number;
  unit: 'ms' | 'bytes' | 'count' | 'percent';
  timestamp: number;
  metadata?: Record<string, unknown>;
}

export interface UsageStats {
  totalTranslations: number;
  totalOCRProcessed: number;
  averageTranslationTime: number;
  averageOCRTime: number;
  errorRate: number;
  popularLanguagePairs: Record<string, number>;
  dailyUsage: Record<string, number>;
  lastUsed: number;
}

export interface AnalyticsConfig {
  enabled: boolean;
  collectPerformanceMetrics: boolean;
  collectUsageStats: boolean;
  collectErrorReports: boolean;
  sessionTimeout: number; // milliseconds
  maxEventsPerSession: number;
  persistData: boolean;
}

interface PerformanceMemory {
  usedJSHeapSize: number;
  totalJSHeapSize: number;
  jsHeapSizeLimit: number;
}

interface PerformanceWithMemory extends Performance {
  memory?: PerformanceMemory;
}

export class AnalyticsManager {
  private config: AnalyticsConfig;
  private sessionId: string;
  private sessionStart: number;
  private events: AnalyticsEvent[] = [];
  private metrics: PerformanceMetric[] = [];
  private usageStats: UsageStats;

  constructor(config: Partial<AnalyticsConfig> = {}) {
    this.config = {
      enabled: true,
      collectPerformanceMetrics: true,
      collectUsageStats: true,
      collectErrorReports: true,
      sessionTimeout: 30 * 60 * 1000, // 30 minutes
      maxEventsPerSession: 1000,
      persistData: true,
      ...config,
    };

    this.sessionId = this.generateSessionId();
    this.sessionStart = Date.now();

    // Initialize usage stats
    this.usageStats = {
      totalTranslations: 0,
      totalOCRProcessed: 0,
      averageTranslationTime: 0,
      averageOCRTime: 0,
      errorRate: 0,
      popularLanguagePairs: {},
      dailyUsage: {},
      lastUsed: Date.now(),
    };

    this.loadPersistedData();
  }

  // Event tracking
  trackEvent(
    name: string,
    category: AnalyticsEvent['category'],
    action: string,
    options: {
      label?: string;
      value?: number;
      metadata?: Record<string, unknown>;
    } = {}
  ): void {
    if (!this.config.enabled) return;

    const event: AnalyticsEvent = {
      name,
      category,
      action,
      label: options.label,
      value: options.value,
      timestamp: Date.now(),
      sessionId: this.sessionId,
      metadata: options.metadata,
    };

    this.events.push(event);
    this.trimEvents();
    this.persistData();
  }

  // Performance metrics
  recordMetric(
    name: string,
    value: number,
    unit: PerformanceMetric['unit'],
    metadata?: Record<string, unknown>
  ): void {
    if (!this.config.enabled || !this.config.collectPerformanceMetrics) return;

    const metric: PerformanceMetric = {
      name,
      value,
      unit,
      timestamp: Date.now(),
      metadata,
    };

    this.metrics.push(metric);
    this.updateUsageStats(metric);
    this.persistData();
  }

  // Translation analytics
  trackTranslation(options: {
    sourceLanguage: string;
    targetLanguage: string;
    provider: string;
    duration: number;
    textLength: number;
    success: boolean;
    error?: string;
  }): void {
    if (!this.config.enabled) return;

    const languagePair = `${options.sourceLanguage}-${options.targetLanguage}`;

    // Track event
    this.trackEvent('translation', 'translation', options.success ? 'complete' : 'error', {
      label: languagePair,
      value: options.duration,
      metadata: {
        provider: options.provider,
        textLength: options.textLength,
        error: options.error,
      },
    });

    // Update usage stats before recording metrics so the running average is
    // divided by the post-increment count, not the previous one.
    if (options.success) {
      this.usageStats.totalTranslations++;
      this.usageStats.popularLanguagePairs[languagePair] =
        (this.usageStats.popularLanguagePairs[languagePair] || 0) + 1;

      // Update daily usage
      const today = new Date().toISOString().split('T')[0];
      this.usageStats.dailyUsage[today] = (this.usageStats.dailyUsage[today] || 0) + 1;
    }

    // Record metrics
    this.recordMetric('translation_duration', options.duration, 'ms', {
      provider: options.provider,
      success: options.success,
    });

    this.usageStats.lastUsed = Date.now();
  }

  // OCR analytics
  trackOCR(options: {
    duration: number;
    textRegionsFound: number;
    confidence: number;
    imageSize: { width: number; height: number };
    success: boolean;
    error?: string;
  }): void {
    if (!this.config.enabled) return;

    this.trackEvent('ocr', 'ocr', options.success ? 'complete' : 'error', {
      value: options.duration,
      metadata: {
        textRegions: options.textRegionsFound,
        confidence: options.confidence,
        imageSize: options.imageSize,
        error: options.error,
      },
    });

    if (options.success) {
      this.usageStats.totalOCRProcessed++;
    }

    this.recordMetric('ocr_duration', options.duration, 'ms', { success: options.success });
    this.recordMetric('ocr_confidence', options.confidence, 'percent');
  }

  // Error tracking
  trackError(error: Error, context?: string, metadata?: Record<string, unknown>): void {
    if (!this.config.enabled || !this.config.collectErrorReports) return;

    this.trackEvent('error', 'error', error.name, {
      label: context,
      metadata: {
        message: error.message,
        stack: error.stack,
        ...metadata,
      },
    });

    // Update error rate
    const totalEvents = this.events.filter(
      (e) => e.category === 'translation' || e.category === 'ocr'
    ).length;
    const errorEvents = this.events.filter((e) => e.category === 'error').length;

    if (totalEvents > 0) {
      this.usageStats.errorRate = errorEvents / totalEvents;
    }
  }

  // Performance monitoring
  startTimer(name: string): () => void {
    const startTime = performance.now();

    return () => {
      const duration = performance.now() - startTime;
      this.recordMetric(name, duration, 'ms');
    };
  }

  // Memory monitoring
  recordMemoryUsage(): void {
    const perf = performance as PerformanceWithMemory;
    if (perf.memory) {
      const memory = perf.memory;
      this.recordMetric('memory_used', memory.usedJSHeapSize, 'bytes');
      this.recordMetric('memory_total', memory.totalJSHeapSize, 'bytes');
      this.recordMetric('memory_limit', memory.jsHeapSizeLimit, 'bytes');
    }
  }

  // Data export
  exportAnalytics(): {
    events: AnalyticsEvent[];
    metrics: PerformanceMetric[];
    usageStats: UsageStats;
    sessionInfo: {
      sessionId: string;
      duration: number;
      eventCount: number;
    };
  } {
    return {
      events: [...this.events],
      metrics: [...this.metrics],
      usageStats: { ...this.usageStats },
      sessionInfo: {
        sessionId: this.sessionId,
        duration: Date.now() - this.sessionStart,
        eventCount: this.events.length,
      },
    };
  }

  // Clear all data
  clear(): void {
    this.events = [];
    this.metrics = [];
    this.usageStats = {
      totalTranslations: 0,
      totalOCRProcessed: 0,
      averageTranslationTime: 0,
      averageOCRTime: 0,
      errorRate: 0,
      popularLanguagePairs: {},
      dailyUsage: {},
      lastUsed: Date.now(),
    };
    this.persistData();
  }

  // Configuration
  updateConfig(config: Partial<AnalyticsConfig>): void {
    this.config = { ...this.config, ...config };
  }

  getUsageStats(): UsageStats {
    return { ...this.usageStats };
  }

  // Private methods
  private generateSessionId(): string {
    return `session_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
  }

  private trimEvents(): void {
    if (this.events.length > this.config.maxEventsPerSession) {
      this.events = this.events.slice(-this.config.maxEventsPerSession);
    }

    // Remove old metrics (keep last 1000)
    if (this.metrics.length > 1000) {
      this.metrics = this.metrics.slice(-1000);
    }
  }

  private updateUsageStats(metric: PerformanceMetric): void {
    // The averages divide by the success counters, so a failed run must not
    // feed them: it would pull the mean towards its duration with no count
    // to balance it.
    if (metric.metadata?.success === false) return;

    if (metric.name === 'translation_duration') {
      const currentAvg = this.usageStats.averageTranslationTime;
      const count = this.usageStats.totalTranslations || 1;
      this.usageStats.averageTranslationTime = (currentAvg * (count - 1) + metric.value) / count;
    }

    if (metric.name === 'ocr_duration') {
      const currentAvg = this.usageStats.averageOCRTime;
      const count = this.usageStats.totalOCRProcessed || 1;
      this.usageStats.averageOCRTime = (currentAvg * (count - 1) + metric.value) / count;
    }
  }

  private async persistData(): Promise<void> {
    if (!this.config.persistData) return;

    try {
      if (typeof chrome !== 'undefined' && chrome.storage) {
        await chrome.storage.local.set({
          paneltranslate_analytics: {
            events: this.events.slice(-100), // Keep last 100 events
            usageStats: this.usageStats,
            lastUpdated: Date.now(),
          },
        });
      }
    } catch (error) {
      console.warn('Failed to persist analytics data:', error);
    }
  }

  private async loadPersistedData(): Promise<void> {
    if (!this.config.persistData) return;

    try {
      if (typeof chrome !== 'undefined' && chrome.storage) {
        const result = await chrome.storage.local.get<StorageItems>('paneltranslate_analytics');
        const data = result.paneltranslate_analytics;

        if (data) {
          // Older versions saved the configuration too. It is not read back:
          // it would undo a change made in Settings since.
          this.usageStats = { ...this.usageStats, ...data.usageStats };
        }
      }
    } catch (error) {
      console.warn('Failed to load persisted analytics data:', error);
    }
  }
}

// Global analytics instance
let analyticsInstance: AnalyticsManager | null = null;

/** Creates the shared instance, or applies `config` to the one that exists. */
export function initializeAnalytics(config?: Partial<AnalyticsConfig>): AnalyticsManager {
  if (!analyticsInstance) {
    analyticsInstance = new AnalyticsManager(config);
  } else if (config) {
    analyticsInstance.updateConfig(config);
  }
  return analyticsInstance;
}

export function getAnalytics(): AnalyticsManager | null {
  return analyticsInstance;
}

// Convenience functions
export function trackEvent(
  name: string,
  category: AnalyticsEvent['category'],
  action: string,
  options?: { label?: string; value?: number; metadata?: Record<string, unknown> }
): void {
  const analytics = getAnalytics();
  analytics?.trackEvent(name, category, action, options);
}

export function recordMetric(
  name: string,
  value: number,
  unit: PerformanceMetric['unit'],
  metadata?: Record<string, unknown>
): void {
  const analytics = getAnalytics();
  analytics?.recordMetric(name, value, unit, metadata);
}

export function trackError(
  error: Error,
  context?: string,
  metadata?: Record<string, unknown>
): void {
  const analytics = getAnalytics();
  analytics?.trackError(error, context, metadata);
}
