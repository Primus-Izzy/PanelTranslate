/**
 * The activity log behind Settings > Privacy & Data > Keep an Activity Log.
 * Off by default, kept on this device, never sent anywhere.
 */

// Typed storage reads: @types/chrome 0.3 infers an empty object type for a bare string key.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type StorageItems = Record<string, any>;

/** Where the log is kept in chrome.storage.local. Switching the setting off removes it. */
const LOG_KEY = 'paneltranslate_analytics';
const MAX_LOGGED_EVENTS = 100;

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

export interface AnalyticsConfig {
  enabled: boolean;
  collectPerformanceMetrics: boolean;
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
  private unsavedEvents: AnalyticsEvent[] = [];
  private writes: Promise<void> = Promise.resolve();

  constructor(config: Partial<AnalyticsConfig> = {}) {
    this.config = {
      enabled: true,
      collectPerformanceMetrics: true,
      collectErrorReports: true,
      sessionTimeout: 30 * 60 * 1000, // 30 minutes
      maxEventsPerSession: 1000,
      persistData: true,
      ...config,
    };

    this.sessionId = this.generateSessionId();
    this.sessionStart = Date.now();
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
    this.unsavedEvents.push(event);
    this.trimEvents();
    this.saveEvents();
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
    sessionInfo: {
      sessionId: string;
      duration: number;
      eventCount: number;
    };
  } {
    return {
      events: [...this.events],
      metrics: [...this.metrics],
      sessionInfo: {
        sessionId: this.sessionId,
        duration: Date.now() - this.sessionStart,
        eventCount: this.events.length,
      },
    };
  }

  // Configuration
  updateConfig(config: Partial<AnalyticsConfig>): void {
    this.config = { ...this.config, ...config };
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

  /** One write at a time, so that two entries made together are both kept. */
  private saveEvents(): void {
    if (!this.config.persistData) return;
    this.writes = this.writes
      .then(() => this.appendToLog())
      .catch((error) => console.warn('Failed to save the activity log:', error));
  }

  /**
   * Add new events to the log in storage. The background and every popup have
   * their own instance of this class, and none of them lives long, so each adds
   * to what is there instead of writing down only what it has seen itself.
   */
  private async appendToLog(): Promise<void> {
    const added = this.unsavedEvents.splice(0);
    if (!this.config.enabled || added.length === 0) return;

    const stored = await chrome.storage.local.get<StorageItems>(LOG_KEY);
    const earlier: AnalyticsEvent[] = stored[LOG_KEY]?.events ?? [];
    await chrome.storage.local.set({
      [LOG_KEY]: {
        events: [...earlier, ...added].slice(-MAX_LOGGED_EVENTS),
        lastUpdated: Date.now(),
      },
    });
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
