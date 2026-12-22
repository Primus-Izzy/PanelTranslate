// Error reporting system for PanelTranslate
import { trackError } from '../analytics';
import { UserSettings } from '../types';
// Typed storage reads: @types/chrome 0.3 infers an empty object type for a bare string key.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type StorageItems = Record<string, any>;

export interface ErrorReport {
  id: string;
  timestamp: number;
  error: {
    name: string;
    message: string;
    stack?: string;
  };
  context: {
    component: string;
    action: string;
    userAgent: string;
    extensionVersion: string;
    url?: string;
    settings?: Partial<UserSettings>;
  };
  metadata: {
    sessionId: string;
    additionalInfo?: Record<string, unknown>;
  };
  severity: 'low' | 'medium' | 'high' | 'critical';
  category: 'ocr' | 'translation' | 'ui' | 'network' | 'storage' | 'unknown';
  resolved: boolean;
}

export interface ErrorReportingConfig {
  enabled: boolean;
  autoReport: boolean;
  includeUserData: boolean;
  includeSystemInfo: boolean;
  maxReportsPerSession: number;
  rateLimitWindow: number; // milliseconds
}

export class ErrorReporter {
  private config: ErrorReportingConfig;
  private reportCount = 0;
  private lastReportTime: Map<string, number> = new Map();
  private sessionId: string;

  constructor(config: Partial<ErrorReportingConfig> = {}) {
    this.config = {
      enabled: true,
      autoReport: false, // Require user consent
      includeUserData: false,
      includeSystemInfo: true,
      maxReportsPerSession: 10,
      rateLimitWindow: 60000, // 1 minute
      ...config,
    };

    this.sessionId = this.generateSessionId();
    this.setupGlobalErrorHandlers();
  }

  private generateSessionId(): string {
    return `error_session_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
  }

  private setupGlobalErrorHandlers(): void {
    // Works in windows, extension pages, and service workers alike.
    const scope = globalThis as unknown as {
      addEventListener?: (type: string, listener: (event: never) => void) => void;
    };

    scope.addEventListener?.('error', ((event: ErrorEvent) => {
      this.captureError(new Error(event.message), 'global', 'unhandled_error', {
        filename: event.filename,
        lineno: event.lineno,
        colno: event.colno,
      });
    }) as never);

    scope.addEventListener?.('unhandledrejection', ((event: PromiseRejectionEvent) => {
      const error = event.reason instanceof Error ? event.reason : new Error(String(event.reason));
      this.captureError(error, 'global', 'unhandled_promise_rejection');
    }) as never);
  }

  public async captureError(
    error: Error,
    component: string,
    action: string,
    additionalInfo?: Record<string, unknown>
  ): Promise<string> {
    if (!this.config.enabled) {
      return '';
    }

    // Rate limiting
    const errorKey = `${error.name}:${component}:${action}`;
    const now = Date.now();
    const lastReport = this.lastReportTime.get(errorKey) || 0;

    if (now - lastReport < this.config.rateLimitWindow) {
      return '';
    }

    // Session limits
    if (this.reportCount >= this.config.maxReportsPerSession) {
      console.warn('Error reporting limit reached for this session');
      return '';
    }

    const reportId = this.generateReportId();
    const severity = this.determineSeverity(error, component);
    const category = this.categorizeError(error, component);

    const report: ErrorReport = {
      id: reportId,
      timestamp: now,
      error: {
        name: error.name,
        message: error.message,
        stack: error.stack,
      },
      context: {
        component,
        action,
        userAgent: this.config.includeSystemInfo ? navigator.userAgent : '[withheld]',
        extensionVersion: this.config.includeSystemInfo ? this.getExtensionVersion() : '[withheld]',
        url: this.config.includeSystemInfo ? globalThis.location?.href : undefined,
        settings: this.config.includeUserData ? await this.getSanitizedSettings() : undefined,
      },
      metadata: {
        sessionId: this.sessionId,
        additionalInfo,
      },
      severity,
      category,
      resolved: false,
    };

    this.reportCount += 1;
    this.lastReportTime.set(errorKey, now);

    // Track in analytics
    trackError(error, `${component}:${action}`, {
      reportId,
      severity,
      category,
    });

    if (this.config.autoReport) {
      void this.storeReport(report);
    }
    // What the reader sees of an error is up to the content script (UIController.showError).

    console.error(`[PanelTranslate Error] ${component}:${action}`, error, { reportId });

    return reportId;
  }

  private generateReportId(): string {
    return `error_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
  }

  private determineSeverity(error: Error, component: string): ErrorReport['severity'] {
    // Critical errors that break core functionality
    if (
      error.name === 'ChunkLoadError' ||
      error.message.includes('Extension context invalidated') ||
      (component === 'background' && error.message.includes('storage'))
    ) {
      return 'critical';
    }

    // High severity for translation/OCR failures
    if (component === 'translation' || component === 'ocr') {
      return 'high';
    }

    // Medium for UI issues
    if (component.includes('ui') || component.includes('popup')) {
      return 'medium';
    }

    return 'low';
  }

  private categorizeError(error: Error, component: string): ErrorReport['category'] {
    if (component.includes('ocr') || error.message.includes('tesseract')) {
      return 'ocr';
    }

    if (component.includes('translation') || error.message.includes('translate')) {
      return 'translation';
    }

    if (component.includes('ui') || component.includes('popup') || component.includes('content')) {
      return 'ui';
    }

    if (
      error.message.includes('fetch') ||
      error.message.includes('network') ||
      error.name === 'NetworkError'
    ) {
      return 'network';
    }

    if (error.message.includes('storage') || component.includes('storage')) {
      return 'storage';
    }

    return 'unknown';
  }

  private getExtensionVersion(): string {
    try {
      return chrome?.runtime?.getManifest()?.version || 'unknown';
    } catch {
      return 'unknown';
    }
  }

  private async getSanitizedSettings(): Promise<Partial<UserSettings>> {
    try {
      const result = await chrome.storage.sync.get<StorageItems>('userSettings');
      const settings = result.userSettings || {};

      // Remove sensitive data
      const sanitized = { ...settings };
      delete sanitized.googleApiKey;
      delete sanitized.deeplApiKey;
      delete sanitized.userId;

      return sanitized;
    } catch {
      return {};
    }
  }

  /** Keep a report on this device. There is no server to send it to. */
  private async storeReport(report: ErrorReport): Promise<void> {
    try {
      const result = await chrome.storage.local.get<StorageItems>('error_reports');
      const reports = result.error_reports || [];

      // Keep only last 50 reports
      reports.push(report);
      if (reports.length > 50) {
        reports.splice(0, reports.length - 50);
      }

      await chrome.storage.local.set({ error_reports: reports });
    } catch (error) {
      console.error('Failed to store error report locally:', error);
    }
  }

  public updateConfig(config: Partial<ErrorReportingConfig>): void {
    this.config = { ...this.config, ...config };
  }
}

// Global error reporter instance
let errorReporter: ErrorReporter | null = null;

/** Creates the shared instance, or applies `config` to the one that exists. */
export function initializeErrorReporter(config?: Partial<ErrorReportingConfig>): ErrorReporter {
  if (!errorReporter) {
    errorReporter = new ErrorReporter(config);
  } else if (config) {
    errorReporter.updateConfig(config);
  }
  return errorReporter;
}

export function getErrorReporter(): ErrorReporter | null {
  return errorReporter;
}

// Convenience functions
export async function reportError(
  error: Error,
  component: string,
  action: string,
  additionalInfo?: Record<string, unknown>
): Promise<string> {
  const reporter = getErrorReporter();
  return reporter ? await reporter.captureError(error, component, action, additionalInfo) : '';
}
