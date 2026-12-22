export class UIController {
  private notificationContainer: HTMLElement | null = null;
  private progressContainer: HTMLElement | null = null;
  private indicators = new Map<HTMLImageElement, HTMLElement>();
  private indicatorCleanups = new Map<HTMLImageElement, () => void>();
  private currentNotification: HTMLElement | null = null;

  constructor() {
    this.createNotificationContainer();
    this.injectStyles();
  }

  showTranslationIndicator(img: HTMLImageElement): void {
    // Remove existing indicator
    this.hideTranslationIndicator(img);

    const indicator = document.createElement('div');
    indicator.className = 'paneltranslate-indicator';
    indicator.innerHTML = `
      <div class="paneltranslate-spinner"></div>
      <span>Translating...</span>
    `;

    // Position indicator over the image
    this.positionIndicator(indicator, img);

    // Add to page
    document.body.appendChild(indicator);
    this.indicators.set(img, indicator);

    // Update position on scroll/resize, keeping a way to detach the listeners
    // again when the indicator is hidden or removed.
    const updatePosition = () => this.positionIndicator(indicator, img);
    window.addEventListener('scroll', updatePosition);
    window.addEventListener('resize', updatePosition);
    this.indicatorCleanups.set(img, () => {
      window.removeEventListener('scroll', updatePosition);
      window.removeEventListener('resize', updatePosition);
    });
  }

  hideTranslationIndicator(img: HTMLImageElement): void {
    this.indicatorCleanups.get(img)?.();
    this.indicatorCleanups.delete(img);

    const indicator = this.indicators.get(img);
    if (indicator) {
      indicator.remove();
      this.indicators.delete(img);
    }
  }

  showTranslationComplete(
    img: HTMLImageElement,
    translationCount: number,
    onSave?: () => void
  ): void {
    this.hideTranslationIndicator(img);

    const completeIndicator = document.createElement('div');
    completeIndicator.className = 'paneltranslate-complete';

    const check = document.createElement('div');
    check.className = 'paneltranslate-check';
    check.textContent = '✓';
    completeIndicator.appendChild(check);

    const label = document.createElement('span');
    label.textContent = `${translationCount} text${translationCount > 1 ? 's' : ''} translated`;
    completeIndicator.appendChild(label);

    if (onSave) {
      completeIndicator.classList.add('pt-has-save');
      const saveBtn = document.createElement('button');
      saveBtn.className = 'paneltranslate-save-btn';
      saveBtn.textContent = 'Save';
      saveBtn.title = 'Save translated image to Downloads/PanelTranslate';
      saveBtn.addEventListener('click', (event) => {
        event.stopPropagation();
        saveBtn.textContent = 'Saving…';
        saveBtn.disabled = true;
        onSave();
        setTimeout(() => completeIndicator.remove(), 1200);
      });
      completeIndicator.appendChild(saveBtn);
    }

    this.positionIndicator(completeIndicator, img, 'bottom');
    document.body.appendChild(completeIndicator);

    // Auto-hide, with enough time to reach the Save button
    setTimeout(
      () => {
        completeIndicator.remove();
      },
      onSave ? 6000 : 3000
    );
  }

  showError(error: string, code?: string, action?: { label: string; onClick: () => void }): void {
    // Built with textContent, never innerHTML: error strings can contain
    // page-derived text (URLs, provider messages) and must render inert.
    const errorDiv = document.createElement('div');
    errorDiv.className = 'paneltranslate-error';

    const icon = document.createElement('div');
    icon.className = 'paneltranslate-error-icon';
    icon.textContent = '⚠';

    const content = document.createElement('div');
    content.className = 'paneltranslate-error-content';

    const title = document.createElement('div');
    title.className = 'paneltranslate-error-title';
    title.textContent = 'Translation Failed';
    content.appendChild(title);

    const messageEl = document.createElement('div');
    messageEl.className = 'paneltranslate-error-message';
    messageEl.textContent = error;
    content.appendChild(messageEl);

    if (code) {
      const codeEl = document.createElement('div');
      codeEl.className = 'paneltranslate-error-code';
      codeEl.textContent = `Error: ${code}`;
      content.appendChild(codeEl);
    }

    if (action) {
      const actionBtn = document.createElement('button');
      actionBtn.className = 'paneltranslate-action-btn';
      actionBtn.textContent = action.label;
      actionBtn.addEventListener('click', () => {
        errorDiv.remove();
        action.onClick();
      });
      content.appendChild(actionBtn);
    }

    const closeBtn = document.createElement('button');
    closeBtn.className = 'paneltranslate-error-close';
    closeBtn.textContent = '×';
    closeBtn.addEventListener('click', () => errorDiv.remove());

    errorDiv.appendChild(icon);
    errorDiv.appendChild(content);
    errorDiv.appendChild(closeBtn);

    this.showNotification(errorDiv, 'error', !action);
  }

  showMessage(message: string, type: 'info' | 'success' | 'warning' = 'info'): void {
    const messageDiv = document.createElement('div');
    messageDiv.className = `paneltranslate-message paneltranslate-message-${type}`;

    const icon = type === 'success' ? '✓' : type === 'warning' ? '⚠' : 'ℹ';

    const iconEl = document.createElement('div');
    iconEl.className = 'paneltranslate-message-icon';
    iconEl.textContent = icon;

    const textEl = document.createElement('div');
    textEl.className = 'paneltranslate-message-text';
    textEl.textContent = message;

    const closeBtn = document.createElement('button');
    closeBtn.className = 'paneltranslate-message-close';
    closeBtn.textContent = '×';
    closeBtn.addEventListener('click', () => messageDiv.remove());

    messageDiv.appendChild(iconEl);
    messageDiv.appendChild(textEl);
    messageDiv.appendChild(closeBtn);

    this.showNotification(messageDiv, type);
  }

  showProgress(message: string, progress: number): void {
    if (!this.progressContainer) {
      this.createProgressContainer();
    }

    if (this.progressContainer) {
      this.progressContainer.replaceChildren();

      const content = document.createElement('div');
      content.className = 'paneltranslate-progress-content';

      const messageEl = document.createElement('div');
      messageEl.className = 'paneltranslate-progress-message';
      messageEl.textContent = message;

      const bar = document.createElement('div');
      bar.className = 'paneltranslate-progress-bar';

      const fill = document.createElement('div');
      fill.className = 'paneltranslate-progress-fill';
      fill.style.width = `${progress}%`;
      bar.appendChild(fill);

      const text = document.createElement('div');
      text.className = 'paneltranslate-progress-text';
      text.textContent = `${Math.round(progress)}%`;

      const closeBtn = document.createElement('button');
      closeBtn.className = 'paneltranslate-progress-close';
      closeBtn.textContent = '×';
      closeBtn.addEventListener('click', () => {
        if (this.progressContainer) {
          this.progressContainer.style.display = 'none';
        }
      });

      content.appendChild(messageEl);
      content.appendChild(bar);
      content.appendChild(text);

      this.progressContainer.appendChild(content);
      this.progressContainer.appendChild(closeBtn);

      this.progressContainer.style.display = 'block';
    }
  }

  updateProgress(progress: number, message?: string): void {
    if (!this.progressContainer) return;

    const progressFill = this.progressContainer.querySelector(
      '.paneltranslate-progress-fill'
    ) as HTMLElement;
    const progressText = this.progressContainer.querySelector(
      '.paneltranslate-progress-text'
    ) as HTMLElement;
    const messageElement = this.progressContainer.querySelector(
      '.paneltranslate-progress-message'
    ) as HTMLElement;

    if (progressFill) {
      progressFill.style.width = `${progress}%`;
    }

    if (progressText) {
      progressText.textContent = `${Math.round(progress)}%`;
    }

    if (message && messageElement) {
      messageElement.textContent = message;
    }
  }

  hideProgress(): void {
    if (this.progressContainer) {
      this.progressContainer.style.display = 'none';
    }
  }

  showAutoTranslateNotification(hostname: string, onEnable: () => void): void {
    const notification = document.createElement('div');
    notification.className = 'paneltranslate-auto-notification';

    const content = document.createElement('div');
    content.className = 'paneltranslate-auto-content';

    const icon = document.createElement('div');
    icon.className = 'paneltranslate-auto-icon';
    icon.textContent = '🌐';

    const text = document.createElement('div');
    text.className = 'paneltranslate-auto-text';

    const title = document.createElement('div');
    title.className = 'paneltranslate-auto-title';
    title.textContent = 'Auto-translate available';

    const message = document.createElement('div');
    message.className = 'paneltranslate-auto-message';
    message.textContent = `Would you like to automatically translate images on ${hostname}?`;

    text.appendChild(title);
    text.appendChild(message);

    const actions = document.createElement('div');
    actions.className = 'paneltranslate-auto-actions';

    const enableBtn = document.createElement('button');
    enableBtn.className = 'paneltranslate-auto-enable';
    enableBtn.textContent = 'Enable';
    enableBtn.addEventListener('click', () => {
      onEnable();
      notification.remove();
    });

    const dismissBtn = document.createElement('button');
    dismissBtn.className = 'paneltranslate-auto-dismiss';
    dismissBtn.textContent = 'Not now';
    dismissBtn.addEventListener('click', () => {
      notification.remove();
    });

    actions.appendChild(enableBtn);
    actions.appendChild(dismissBtn);

    content.appendChild(icon);
    content.appendChild(text);
    content.appendChild(actions);

    notification.appendChild(content);

    // Show at top of page
    this.showNotification(notification, 'auto-translate', false);
  }

  showLanguageSelector(onSelect: (language: string) => void): void {
    const selector = document.createElement('div');
    selector.className = 'paneltranslate-language-selector';

    const languages = [
      { code: 'en', name: 'English' },
      { code: 'es', name: 'Spanish' },
      { code: 'fr', name: 'French' },
      { code: 'de', name: 'German' },
      { code: 'ja', name: 'Japanese' },
      { code: 'ko', name: 'Korean' },
      { code: 'zh', name: 'Chinese' },
      { code: 'ru', name: 'Russian' },
    ];

    const languageOptions = languages
      .map((lang) => `<option value="${lang.code}">${lang.name}</option>`)
      .join('');

    selector.innerHTML = `
      <div class="paneltranslate-selector-content">
        <div class="paneltranslate-selector-title">Select target language:</div>
        <select class="paneltranslate-language-select">
          ${languageOptions}
        </select>
        <div class="paneltranslate-selector-actions">
          <button class="paneltranslate-selector-ok">OK</button>
          <button class="paneltranslate-selector-cancel">Cancel</button>
        </div>
      </div>
    `;

    // Add event listeners
    const select = selector.querySelector('.paneltranslate-language-select') as HTMLSelectElement;
    const okBtn = selector.querySelector('.paneltranslate-selector-ok') as HTMLElement;
    const cancelBtn = selector.querySelector('.paneltranslate-selector-cancel') as HTMLElement;

    okBtn.onclick = () => {
      onSelect(select.value);
      selector.remove();
    };

    cancelBtn.onclick = () => {
      selector.remove();
    };

    this.showNotification(selector, 'language-selector', false);
  }

  private createNotificationContainer(): void {
    this.notificationContainer = document.createElement('div');
    this.notificationContainer.className = 'paneltranslate-notifications';
    this.notificationContainer.style.cssText = `
      position: fixed;
      top: 20px;
      right: 20px;
      z-index: 10000;
      pointer-events: none;
    `;

    document.body.appendChild(this.notificationContainer);
  }

  private createProgressContainer(): void {
    this.progressContainer = document.createElement('div');
    this.progressContainer.className = 'paneltranslate-progress-container';
    this.progressContainer.style.cssText = `
      position: fixed;
      top: 50%;
      left: 50%;
      transform: translate(-50%, -50%);
      z-index: 10001;
      background: white;
      border-radius: 8px;
      box-shadow: 0 4px 20px rgba(0,0,0,0.3);
      padding: 20px;
      min-width: 300px;
      display: none;
    `;

    document.body.appendChild(this.progressContainer);
  }

  private showNotification(element: HTMLElement, type: string, autoHide: boolean = true): void {
    if (!this.notificationContainer) return;

    element.style.pointerEvents = 'auto';
    element.style.marginBottom = '10px';

    // Add to container
    this.notificationContainer.appendChild(element);

    // Auto-hide for certain types
    if (autoHide && (type === 'info' || type === 'success')) {
      setTimeout(() => {
        element.remove();
      }, 5000);
    }

    // Store current notification reference
    if (type === 'auto-translate' || type === 'language-selector') {
      this.currentNotification = element;
    }
  }

  /**
   * Put a note on the part of the image that is on screen, since a webtoon strip
   * can be far taller than the window: in the middle while the translation is on
   * its way, along the bottom edge once there is one to read.
   */
  private positionIndicator(
    indicator: HTMLElement,
    img: HTMLImageElement,
    place: 'middle' | 'bottom' = 'middle'
  ): void {
    const rect = img.getBoundingClientRect();
    const isOnScreen = rect.top < window.innerHeight && rect.bottom > 0;
    const top = isOnScreen ? Math.max(rect.top, 0) : rect.top;
    const bottom = isOnScreen ? Math.min(rect.bottom, window.innerHeight) : rect.bottom;
    const y = place === 'middle' ? (top + bottom) / 2 : bottom - 12;
    const scrollTop = window.pageYOffset || document.documentElement.scrollTop;
    const scrollLeft = window.pageXOffset || document.documentElement.scrollLeft;

    indicator.style.cssText = `
      position: absolute;
      top: ${y + scrollTop}px;
      left: ${rect.left + scrollLeft + rect.width / 2}px;
      transform: translate(-50%, ${place === 'middle' ? '-50%' : '-100%'});
      z-index: 9999;
      background: rgba(0, 0, 0, 0.8);
      color: white;
      padding: 8px 12px;
      border-radius: 4px;
      font-size: 12px;
      display: flex;
      align-items: center;
      gap: 8px;
      pointer-events: none;
    `;
  }

  private injectStyles(): void {
    if (document.querySelector('#paneltranslate-ui-styles')) return;

    const styles = document.createElement('style');
    styles.id = 'paneltranslate-ui-styles';
    styles.textContent = `
      .paneltranslate-spinner {
        width: 16px;
        height: 16px;
        border: 2px solid #ffffff40;
        border-top: 2px solid #ffffff;
        border-radius: 50%;
        animation: paneltranslate-spin 1s linear infinite;
      }
      
      @keyframes paneltranslate-spin {
        0% { transform: rotate(0deg); }
        100% { transform: rotate(360deg); }
      }
      
      .paneltranslate-complete {
        background: rgba(0, 128, 0, 0.9);
        color: white;
        padding: 8px 12px;
        border-radius: 4px;
        font-size: 12px;
        display: flex;
        align-items: center;
        gap: 8px;
        animation: paneltranslate-fadeout 3s ease-out forwards;
      }
      
      @keyframes paneltranslate-fadeout {
        0%, 70% { opacity: 1; }
        100% { opacity: 0; }
      }
      
      .paneltranslate-error {
        background: white;
        border: 1px solid #ff4444;
        border-radius: 8px;
        padding: 16px;
        box-shadow: 0 4px 12px rgba(0,0,0,0.15);
        display: flex;
        align-items: center;
        gap: 12px;
        max-width: 400px;
      }
      
      .paneltranslate-error-icon {
        color: #ff4444;
        font-size: 24px;
        flex-shrink: 0;
      }
      
      .paneltranslate-error-title {
        font-weight: bold;
        margin-bottom: 4px;
      }
      
      .paneltranslate-error-message {
        color: #666;
        font-size: 14px;
      }
      
      .paneltranslate-error-code {
        color: #999;
        font-size: 12px;
        margin-top: 4px;
      }
      
      .paneltranslate-error-close {
        background: none;
        border: none;
        font-size: 18px;
        cursor: pointer;
        padding: 4px;
        margin-left: auto;
      }
      
      .paneltranslate-message {
        background: white;
        border-radius: 8px;
        padding: 12px 16px;
        box-shadow: 0 2px 8px rgba(0,0,0,0.1);
        display: flex;
        align-items: center;
        gap: 12px;
        max-width: 300px;
      }
      
      .paneltranslate-message-info {
        border-left: 4px solid #2196F3;
      }
      
      .paneltranslate-message-success {
        border-left: 4px solid #4CAF50;
      }
      
      .paneltranslate-message-warning {
        border-left: 4px solid #FF9800;
      }
      
      .paneltranslate-message-icon {
        font-size: 18px;
        flex-shrink: 0;
      }
      
      .paneltranslate-message-close {
        background: none;
        border: none;
        font-size: 16px;
        cursor: pointer;
        padding: 2px;
        margin-left: auto;
      }
      
      .paneltranslate-auto-notification {
        background: white;
        border: 1px solid #ddd;
        border-radius: 8px;
        padding: 16px;
        box-shadow: 0 4px 12px rgba(0,0,0,0.15);
        max-width: 400px;
      }
      
      .paneltranslate-auto-content {
        display: flex;
        align-items: center;
        gap: 12px;
      }
      
      .paneltranslate-auto-icon {
        font-size: 24px;
        flex-shrink: 0;
      }
      
      .paneltranslate-auto-title {
        font-weight: bold;
        margin-bottom: 4px;
      }
      
      .paneltranslate-auto-message {
        color: #666;
        font-size: 14px;
        margin-bottom: 12px;
      }
      
      .paneltranslate-auto-actions {
        display: flex;
        gap: 8px;
      }
      
      .paneltranslate-auto-enable {
        background: #2196F3;
        color: white;
        border: none;
        padding: 8px 16px;
        border-radius: 4px;
        cursor: pointer;
      }
      
      .paneltranslate-auto-dismiss {
        background: #f5f5f5;
        color: #666;
        border: none;
        padding: 8px 16px;
        border-radius: 4px;
        cursor: pointer;
      }
      
      .paneltranslate-progress-content {
        text-align: center;
      }
      
      .paneltranslate-progress-message {
        margin-bottom: 12px;
        font-weight: bold;
      }
      
      .paneltranslate-progress-bar {
        background: #f0f0f0;
        border-radius: 10px;
        height: 8px;
        margin: 12px 0;
        overflow: hidden;
      }
      
      .paneltranslate-progress-fill {
        background: #2196F3;
        height: 100%;
        border-radius: 10px;
        transition: width 0.3s ease;
      }
      
      .paneltranslate-progress-text {
        font-size: 14px;
        color: #666;
      }
      
      .paneltranslate-progress-close {
        position: absolute;
        top: 8px;
        right: 8px;
        background: none;
        border: none;
        font-size: 18px;
        cursor: pointer;
      }
    `;

    document.head.appendChild(styles);
  }

  // Cleanup method
  destroy(): void {
    this.indicatorCleanups.forEach((cleanup) => cleanup());
    this.indicatorCleanups.clear();

    this.indicators.forEach((indicator) => indicator.remove());
    this.indicators.clear();

    if (this.notificationContainer) {
      this.notificationContainer.remove();
    }

    if (this.progressContainer) {
      this.progressContainer.remove();
    }

    const styles = document.querySelector('#paneltranslate-ui-styles');
    if (styles) {
      styles.remove();
    }
  }
}
