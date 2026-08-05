// Error reporting UI for the options page
import { getErrorReporter, reportIssue } from '../../core/error-reporting/error-reporter';

export class ErrorReportUI {
  private container: HTMLElement;
  private errorReporter = getErrorReporter();

  constructor(container: HTMLElement) {
    this.container = container;
    this.render();
    this.setupEventListeners();
  }

  private render(): void {
    this.container.innerHTML = `
      <div class="error-report-section">
        <div class="section-header">
          <h3 class="section-title">Error Reporting & Feedback</h3>
          <p class="section-description">Help us improve PanelTranslate by reporting issues</p>
        </div>

        <div class="error-report-content">
          <!-- Report Issue Form -->
          <div class="report-form-container">
            <h4>Report an Issue</h4>
            <form id="issue-report-form" class="issue-form">
              <div class="form-group">
                <label for="issue-title">Issue Summary</label>
                <input 
                  type="text" 
                  id="issue-title" 
                  class="form-input" 
                  placeholder="Brief description of the issue"
                  required
                >
              </div>

              <div class="form-group">
                <label for="issue-category">Category</label>
                <select id="issue-category" class="form-select">
                  <option value="translation">Translation Issues</option>
                  <option value="ocr">Text Recognition (OCR)</option>
                  <option value="ui">User Interface</option>
                  <option value="network">Network/Connection</option>
                  <option value="storage">Settings/Storage</option>
                  <option value="unknown">Other</option>
                </select>
              </div>

              <div class="form-group">
                <label for="issue-description">Detailed Description</label>
                <textarea 
                  id="issue-description" 
                  class="form-textarea" 
                  rows="4"
                  placeholder="Please provide as much detail as possible about the issue..."
                  required
                ></textarea>
              </div>

              <div class="form-group">
                <label for="reproduction-steps">Steps to Reproduce</label>
                <textarea 
                  id="reproduction-steps" 
                  class="form-textarea" 
                  rows="4"
                  placeholder="1. Go to...&#10;2. Click on...&#10;3. See error..."
                ></textarea>
              </div>

              <div class="form-group">
                <label for="expected-behavior">Expected Behavior</label>
                <textarea 
                  id="expected-behavior" 
                  class="form-textarea" 
                  rows="2"
                  placeholder="What should have happened instead?"
                ></textarea>
              </div>

              <div class="form-group checkbox-group">
                <label class="checkbox-label">
                  <input type="checkbox" id="include-system-info" checked>
                  <span>Include system information (browser, OS, extension version)</span>
                </label>
              </div>

              <div class="form-group checkbox-group">
                <label class="checkbox-label">
                  <input type="checkbox" id="include-settings">
                  <span>Include current settings (API keys will be excluded)</span>
                </label>
              </div>

              <div class="form-actions">
                <button type="button" id="cancel-report" class="btn btn-secondary">Cancel</button>
                <button type="submit" class="btn btn-primary">
                  <span class="btn-icon">📧</span>
                  Submit Report
                </button>
              </div>
            </form>
          </div>

          <!-- Recent Errors -->
          <div class="recent-errors-container">
            <h4>Recent Errors</h4>
            <div id="recent-errors-list" class="errors-list">
              <!-- Will be populated by JavaScript -->
            </div>
          </div>

          <!-- Error Statistics -->
          <div class="error-stats-container">
            <h4>Error Statistics</h4>
            <div class="stats-grid">
              <div class="stat-item">
                <span class="stat-value" id="total-errors">0</span>
                <span class="stat-label">Total Errors</span>
              </div>
              <div class="stat-item">
                <span class="stat-value" id="critical-errors">0</span>
                <span class="stat-label">Critical</span>
              </div>
              <div class="stat-item">
                <span class="stat-value" id="resolved-errors">0</span>
                <span class="stat-label">Resolved</span>
              </div>
            </div>
          </div>

          <!-- Actions -->
          <div class="error-actions">
            <button id="export-errors" class="btn btn-secondary">
              <span class="btn-icon">📋</span>
              Export Error Log
            </button>
            <button id="clear-errors" class="btn btn-warning">
              <span class="btn-icon">🗑️</span>
              Clear Error Log
            </button>
          </div>
        </div>
      </div>
    `;

    // Load initial data
    this.loadRecentErrors();
    this.updateErrorStats();
  }

  private setupEventListeners(): void {
    const form = this.container.querySelector('#issue-report-form') as HTMLFormElement;
    const cancelBtn = this.container.querySelector('#cancel-report');
    const exportBtn = this.container.querySelector('#export-errors');
    const clearBtn = this.container.querySelector('#clear-errors');

    form?.addEventListener('submit', (e) => this.handleReportSubmit(e));
    cancelBtn?.addEventListener('click', () => this.clearForm());
    exportBtn?.addEventListener('click', () => this.exportErrors());
    clearBtn?.addEventListener('click', () => this.clearErrors());
  }

  private async handleReportSubmit(event: Event): Promise<void> {
    event.preventDefault();
    
    const form = event.target as HTMLFormElement;
    const formData = new FormData(form);
    
    const title = (this.container.querySelector('#issue-title') as HTMLInputElement).value;
    const category = (this.container.querySelector('#issue-category') as HTMLSelectElement).value;
    const description = (this.container.querySelector('#issue-description') as HTMLTextAreaElement).value;
    const steps = (this.container.querySelector('#reproduction-steps') as HTMLTextAreaElement).value;
    const expected = (this.container.querySelector('#expected-behavior') as HTMLTextAreaElement).value;
    const includeSystemInfo = (this.container.querySelector('#include-system-info') as HTMLInputElement).checked;
    const includeSettings = (this.container.querySelector('#include-settings') as HTMLInputElement).checked;

    if (!title || !description) {
      this.showNotification('Please fill in required fields', 'error');
      return;
    }

    try {
      const fullDescription = `${title}\n\n${description}${expected ? '\n\nExpected: ' + expected : ''}`;
      const reproductionSteps = steps ? steps.split('\n').filter(step => step.trim()) : [];
      
      const reportId = await reportIssue(fullDescription, reproductionSteps, category as any);
      
      if (reportId) {
        this.showNotification('Issue report submitted successfully!', 'success');
        this.clearForm();
        this.loadRecentErrors(); // Refresh the list
        this.updateErrorStats();
      } else {
        throw new Error('Failed to create report');
      }
    } catch (error) {
      console.error('Error submitting report:', error);
      this.showNotification('Failed to submit report. Please try again.', 'error');
    }
  }

  private clearForm(): void {
    const form = this.container.querySelector('#issue-report-form') as HTMLFormElement;
    form?.reset();
  }

  private loadRecentErrors(): void {
    const errorsList = this.container.querySelector('#recent-errors-list');
    if (!errorsList || !this.errorReporter) return;

    const reports = this.errorReporter.getReports()
      .sort((a, b) => b.timestamp - a.timestamp)
      .slice(0, 10); // Show last 10 errors

    if (reports.length === 0) {
      errorsList.innerHTML = `
        <div class="empty-state">
          <span class="empty-icon">✨</span>
          <p>No errors reported yet. Great job!</p>
        </div>
      `;
      return;
    }

    errorsList.innerHTML = reports.map(report => `
      <div class="error-item ${report.severity}" data-report-id="${report.id}">
        <div class="error-header">
          <span class="error-category ${report.category}">${this.getCategoryIcon(report.category)} ${report.category}</span>
          <span class="error-severity ${report.severity}">${report.severity}</span>
          <span class="error-time">${this.formatTime(report.timestamp)}</span>
        </div>
        <div class="error-message">
          <strong>${report.error.name}</strong>: ${report.error.message}
        </div>
        <div class="error-context">
          <span>Component: ${report.context.component}</span>
          <span>Action: ${report.context.action}</span>
        </div>
        <div class="error-actions">
          <button class="btn btn-sm btn-secondary view-details" data-report-id="${report.id}">
            View Details
          </button>
          ${!report.resolved ? `
            <button class="btn btn-sm btn-primary submit-report" data-report-id="${report.id}">
              Submit Report
            </button>
          ` : '<span class="resolved-badge">✓ Reported</span>'}
        </div>
      </div>
    `).join('');

    // Setup event listeners for error items
    errorsList.querySelectorAll('.view-details').forEach(btn => {
      btn.addEventListener('click', (e) => {
        const reportId = (e.target as HTMLElement).dataset.reportId;
        if (reportId) this.showErrorDetails(reportId);
      });
    });

    errorsList.querySelectorAll('.submit-report').forEach(btn => {
      btn.addEventListener('click', async (e) => {
        const reportId = (e.target as HTMLElement).dataset.reportId;
        if (reportId) await this.submitErrorReport(reportId);
      });
    });
  }

  private updateErrorStats(): void {
    if (!this.errorReporter) return;

    const reports = this.errorReporter.getReports();
    const totalErrors = reports.length;
    const criticalErrors = reports.filter(r => r.severity === 'critical').length;
    const resolvedErrors = reports.filter(r => r.resolved).length;

    const totalEl = this.container.querySelector('#total-errors');
    const criticalEl = this.container.querySelector('#critical-errors');
    const resolvedEl = this.container.querySelector('#resolved-errors');

    if (totalEl) totalEl.textContent = totalErrors.toString();
    if (criticalEl) criticalEl.textContent = criticalErrors.toString();
    if (resolvedEl) resolvedEl.textContent = resolvedErrors.toString();
  }

  private getCategoryIcon(category: string): string {
    const icons: Record<string, string> = {
      'translation': '🔤',
      'ocr': '👁️',
      'ui': '🖼️',
      'network': '🌐',
      'storage': '💾',
      'unknown': '❓'
    };
    return icons[category] || '❓';
  }

  private formatTime(timestamp: number): string {
    const now = Date.now();
    const diff = now - timestamp;
    
    if (diff < 60000) return 'just now';
    if (diff < 3600000) return `${Math.floor(diff / 60000)}m ago`;
    if (diff < 86400000) return `${Math.floor(diff / 3600000)}h ago`;
    return `${Math.floor(diff / 86400000)}d ago`;
  }

  private showErrorDetails(reportId: string): void {
    if (!this.errorReporter) return;

    const report = this.errorReporter.getReport(reportId);
    if (!report) return;

    // Create modal dialog
    const modal = document.createElement('div');
    modal.className = 'error-details-modal';
    modal.innerHTML = `
      <div class="modal-backdrop"></div>
      <div class="modal-content">
        <div class="modal-header">
          <h3>Error Details</h3>
          <button class="modal-close">×</button>
        </div>
        <div class="modal-body">
          <div class="detail-group">
            <strong>Error:</strong> ${report.error.name}
          </div>
          <div class="detail-group">
            <strong>Message:</strong> ${report.error.message}
          </div>
          <div class="detail-group">
            <strong>Component:</strong> ${report.context.component}
          </div>
          <div class="detail-group">
            <strong>Action:</strong> ${report.context.action}
          </div>
          <div class="detail-group">
            <strong>Severity:</strong> <span class="badge ${report.severity}">${report.severity}</span>
          </div>
          <div class="detail-group">
            <strong>Time:</strong> ${new Date(report.timestamp).toLocaleString()}
          </div>
          ${report.error.stack ? `
            <div class="detail-group">
              <strong>Stack Trace:</strong>
              <pre class="stack-trace">${report.error.stack}</pre>
            </div>
          ` : ''}
          ${report.metadata.additionalInfo ? `
            <div class="detail-group">
              <strong>Additional Info:</strong>
              <pre class="additional-info">${JSON.stringify(report.metadata.additionalInfo, null, 2)}</pre>
            </div>
          ` : ''}
        </div>
        <div class="modal-footer">
          <button class="btn btn-secondary close-modal">Close</button>
          ${!report.resolved ? `
            <button class="btn btn-primary submit-this-report" data-report-id="${reportId}">
              Submit This Report
            </button>
          ` : ''}
        </div>
      </div>
    `;

    document.body.appendChild(modal);

    // Setup event listeners
    const closeModal = () => modal.remove();
    modal.querySelector('.modal-close')?.addEventListener('click', closeModal);
    modal.querySelector('.close-modal')?.addEventListener('click', closeModal);
    modal.querySelector('.modal-backdrop')?.addEventListener('click', closeModal);
    
    modal.querySelector('.submit-this-report')?.addEventListener('click', async (e) => {
      const reportId = (e.target as HTMLElement).dataset.reportId;
      if (reportId) {
        await this.submitErrorReport(reportId);
        closeModal();
      }
    });
  }

  private async submitErrorReport(reportId: string): Promise<void> {
    if (!this.errorReporter) return;

    try {
      const success = await this.errorReporter.submitReport(reportId);
      if (success) {
        this.showNotification('Error report submitted successfully!', 'success');
        this.loadRecentErrors(); // Refresh the list
        this.updateErrorStats();
      } else {
        throw new Error('Submission failed');
      }
    } catch (error) {
      console.error('Failed to submit error report:', error);
      this.showNotification('Failed to submit error report', 'error');
    }
  }

  private async exportErrors(): Promise<void> {
    if (!this.errorReporter) return;

    try {
      const exportData = await this.errorReporter.exportReports();
      const blob = new Blob([exportData], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      
      const a = document.createElement('a');
      a.href = url;
      a.download = `paneltranslate-errors-${new Date().toISOString().split('T')[0]}.json`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);

      this.showNotification('Error log exported successfully!', 'success');
    } catch (error) {
      console.error('Failed to export errors:', error);
      this.showNotification('Failed to export error log', 'error');
    }
  }

  private clearErrors(): void {
    if (!this.errorReporter) return;

    if (confirm('Are you sure you want to clear all error reports? This cannot be undone.')) {
      this.errorReporter.clearReports();
      this.loadRecentErrors();
      this.updateErrorStats();
      this.showNotification('Error log cleared', 'success');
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

  // Public method to refresh the UI
  public refresh(): void {
    this.loadRecentErrors();
    this.updateErrorStats();
  }
}