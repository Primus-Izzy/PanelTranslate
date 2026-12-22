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

export interface AnalyticsConfig {
  enabled: boolean;
  /** Whether errors are logged too. */
  collectErrorReports: boolean;
}

export class AnalyticsManager {
  private config: AnalyticsConfig;
  private sessionId: string;
  private unsavedEvents: AnalyticsEvent[] = [];
  private writes: Promise<void> = Promise.resolve();

  constructor(config: Partial<AnalyticsConfig> = {}) {
    this.config = { enabled: true, collectErrorReports: true, ...config };
    this.sessionId = this.generateSessionId();
  }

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

    this.unsavedEvents.push({
      name,
      category,
      action,
      label: options.label,
      value: options.value,
      timestamp: Date.now(),
      sessionId: this.sessionId,
      metadata: options.metadata,
    });
    this.saveEvents();
  }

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

  updateConfig(config: Partial<AnalyticsConfig>): void {
    this.config = { ...this.config, ...config };
  }

  private generateSessionId(): string {
    return `session_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
  }

  /** One write at a time, so that two entries made together are both kept. */
  private saveEvents(): void {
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

/** Does nothing until `initializeAnalytics` has been called, and nor does `trackError`. */
export function trackEvent(
  name: string,
  category: AnalyticsEvent['category'],
  action: string,
  options?: { label?: string; value?: number; metadata?: Record<string, unknown> }
): void {
  analyticsInstance?.trackEvent(name, category, action, options);
}

export function trackError(
  error: Error,
  context?: string,
  metadata?: Record<string, unknown>
): void {
  analyticsInstance?.trackError(error, context, metadata);
}
