// Error reporting system for PanelTranslate
import { trackError, getAnalytics } from '../analytics';
import { UserSettings } from '../types';

/** Per-report privacy choices, overriding the configured defaults. */
export interface PrivacyOverrides {
  includeSystemInfo?: boolean;
  includeUserData?: boolean;
}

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
    userId?: string;
    reproductionSteps?: string[];
    additionalInfo?: Record<string, any>;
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
  private reports: Map<string, ErrorReport> = new Map();
  private reportCounts: Map<string, number> = new Map();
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
      ...config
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
        colno: event.colno
      });
    }) as never);

    scope.addEventListener?.('unhandledrejection', ((event: PromiseRejectionEvent) => {
      const error = event.reason instanceof Error ? event.reason : new Error(String(event.reason));
      this.captureError(error, 'global', 'unhandled_promise_rejection');
    }) as never);

    // Extension-specific error handler
    if (typeof chrome !== 'undefined' && chrome.runtime) {
      chrome.runtime.onMessage.addListener((message, _sender, _sendResponse) => {
        if (message.type === 'error_report') {
          this.handleRemoteError(message.data);
        }
      });
    }
  }

  public async captureError(
    error: Error,
    component: string,
    action: string,
    additionalInfo?: Record<string, any>,
    privacy?: PrivacyOverrides
  ): Promise<string> {
    if (!this.config.enabled) {
      return '';
    }

    const includeSystemInfo = privacy?.includeSystemInfo ?? this.config.includeSystemInfo;
    const includeUserData = privacy?.includeUserData ?? this.config.includeUserData;

    // Rate limiting
    const errorKey = `${error.name}:${component}:${action}`;
    const now = Date.now();
    const lastReport = this.lastReportTime.get(errorKey) || 0;
    
    if (now - lastReport < this.config.rateLimitWindow) {
      return '';
    }

    // Session limits
    if (this.reports.size >= this.config.maxReportsPerSession) {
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
        stack: error.stack
      },
      context: {
        component,
        action,
        // Per-report choices win over the configured defaults. The report
        // dialog offers these as checkboxes, and before this they were read
        // from the form and thrown away, so unticking them changed nothing.
        userAgent: includeSystemInfo ? navigator.userAgent : '[withheld]',
        extensionVersion: includeSystemInfo ? this.getExtensionVersion() : '[withheld]',
        url: includeSystemInfo ? globalThis.location?.href : undefined,
        settings: includeUserData ? await this.getSanitizedSettings() : undefined
      },
      metadata: {
        sessionId: this.sessionId,
        additionalInfo
      },
      severity,
      category,
      resolved: false
    };

    // Store report
    this.reports.set(reportId, report);
    this.reportCounts.set(errorKey, (this.reportCounts.get(errorKey) || 0) + 1);
    this.lastReportTime.set(errorKey, now);

    // Track in analytics
    trackError(error, `${component}:${action}`, {
      reportId,
      severity,
      category
    });

    // Auto-report if enabled
    if (this.config.autoReport) {
      this.submitReport(reportId).catch(console.error);
    } else {
      // Show user notification for critical errors
      if (severity === 'critical') {
        this.showErrorNotification(report);
      }
    }

    console.error(`[PanelTranslate Error] ${component}:${action}`, error, { reportId });
    
    return reportId;
  }

  private generateReportId(): string {
    return `error_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
  }

  private determineSeverity(error: Error, component: string): ErrorReport['severity'] {
    // Critical errors that break core functionality
    if (error.name === 'ChunkLoadError' || 
        error.message.includes('Extension context invalidated') ||
        component === 'background' && error.message.includes('storage')) {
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
    
    if (error.message.includes('fetch') || error.message.includes('network') || 
        error.name === 'NetworkError') {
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
      const result = await chrome.storage.sync.get('userSettings');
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

  private handleRemoteError(errorData: any): void {
    const error = new Error(errorData.message);
    error.name = errorData.name;
    error.stack = errorData.stack;
    
    this.captureError(error, errorData.component, errorData.action, errorData.metadata);
  }

  private showErrorNotification(report: ErrorReport): void {
    // Create user-friendly error notification
    const notification = document.createElement('div');
    notification.className = 'paneltranslate-error-notification';
    notification.innerHTML = `
      <div class="error-notification-content">
        <div class="error-icon">⚠️</div>
        <div class="error-message">
          <h4>Something went wrong</h4>
          <p>${this.getUserFriendlyMessage(report.error.message)}</p>
        </div>
        <div class="error-actions">
          <button class="btn btn-sm btn-secondary error-dismiss">Dismiss</button>
          <button class="btn btn-sm btn-primary error-report">Send Report</button>
        </div>
      </div>
    `;

    // Add to page
    document.body.appendChild(notification);

    // Setup event listeners
    const dismissBtn = notification.querySelector('.error-dismiss');
    const reportBtn = notification.querySelector('.error-report');
    
    dismissBtn?.addEventListener('click', () => {
      notification.remove();
    });
    
    reportBtn?.addEventListener('click', async () => {
      await this.submitReport(report.id);
      notification.innerHTML = `
        <div class="error-notification-content">
          <div class="error-icon">✓</div>
          <div class="error-message">
            <p>Thank you! Error report sent.</p>
          </div>
        </div>
      `;
      
      setTimeout(() => notification.remove(), 3000);
    });

    // Auto-dismiss after 10 seconds
    setTimeout(() => {
      if (notification.parentNode) {
        notification.remove();
      }
    }, 10000);
  }

  private getUserFriendlyMessage(errorMessage: string): string {
    const friendlyMessages: Record<string, string> = {
      'fetch': 'Network connection issue. Please check your internet connection.',
      'translate': 'Translation service is temporarily unavailable.',
      'tesseract': 'Text recognition failed. The image may be unclear or in an unsupported format.',
      'storage': 'Unable to save settings. Please try again.',
      'context invalidated': 'Extension was updated. Please refresh the page.',
    };

    for (const [key, message] of Object.entries(friendlyMessages)) {
      if (errorMessage.toLowerCase().includes(key)) {
        return message;
      }
    }

    return 'An unexpected error occurred. Our team has been notified.';
  }

  public async submitReport(reportId: string): Promise<boolean> {
    const report = this.reports.get(reportId);
    if (!report) {
      return false;
    }

    try {
      // In a real implementation, this would send to your error reporting service
      // For now, we'll store it locally and log it
      
      await this.storeReportLocally(report);
      
      // Mark as submitted
      report.resolved = true;
      this.reports.set(reportId, report);
      
      console.log('Error report submitted:', reportId, report);
      return true;
    } catch (error) {
      console.error('Failed to submit error report:', error);
      return false;
    }
  }

  private async storeReportLocally(report: ErrorReport): Promise<void> {
    try {
      const result = await chrome.storage.local.get('error_reports');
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

  public getReports(): ErrorReport[] {
    return Array.from(this.reports.values());
  }

  public getReport(reportId: string): ErrorReport | undefined {
    return this.reports.get(reportId);
  }

  public clearReports(): void {
    this.reports.clear();
    this.reportCounts.clear();
    this.lastReportTime.clear();
  }

  public updateConfig(config: Partial<ErrorReportingConfig>): void {
    this.config = { ...this.config, ...config };
  }

  public async exportReports(): Promise<string> {
    const reports = this.getReports();
    const analytics = getAnalytics();
    
    const exportData = {
      reports,
      analytics: analytics?.exportAnalytics(),
      timestamp: new Date().toISOString(),
      sessionId: this.sessionId
    };

    return JSON.stringify(exportData, null, 2);
  }

  // Utility method for manual error reporting
  public async reportIssue(
    description: string,
    reproductionSteps: string[],
    category: ErrorReport['category'] = 'unknown',
    privacy?: PrivacyOverrides
  ): Promise<string> {
    const error = new Error(`User reported issue: ${description}`);
    error.name = 'UserReportedIssue';
    
    return await this.captureError(
      error,
      'user_report',
      'manual_report',
      { description, reproductionSteps, category },
      privacy
    );
  }
}

// Global error reporter instance
let errorReporter: ErrorReporter | null = null;

export function initializeErrorReporter(config?: Partial<ErrorReportingConfig>): ErrorReporter {
  if (!errorReporter) {
    errorReporter = new ErrorReporter(config);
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
  additionalInfo?: Record<string, any>
): Promise<string> {
  const reporter = getErrorReporter();
  return reporter ? await reporter.captureError(error, component, action, additionalInfo) : '';
}

export async function reportIssue(
  description: string,
  reproductionSteps: string[],
  category?: ErrorReport['category'],
  privacy?: PrivacyOverrides
): Promise<string> {
  const reporter = getErrorReporter();
  return reporter
    ? await reporter.reportIssue(description, reproductionSteps, category, privacy)
    : '';
}