import {
  ExtensionMessage,
  RenderOptions,
  SessionStats,
  TranslationProvider,
  UsageSummary,
  UserSettings,
} from '@core/types';
import { initializeAnalytics, trackEvent } from '@core/analytics';
import { PopupPerformanceMonitor } from './analytics';

const TRANSLATION_PROVIDERS: readonly string[] = [
  'google',
  'deepl',
  'gemini',
  'openai',
  'anthropic',
  'test',
  'custom_llm',
  'offline',
] satisfies readonly TranslationProvider[];

function isTranslationProvider(value: string): value is TranslationProvider {
  return TRANSLATION_PROVIDERS.includes(value);
}

class PopupApp {
  private settings: UserSettings | null = null;
  private currentTab: chrome.tabs.Tab | null = null;
  private sessionStats: SessionStats | null = null;
  private usageStats: UsageSummary | undefined;
  /** Translatable images the content script sees; null = script unreachable. */
  private pageImageCount: number | null = null;
  private performanceMonitor: PopupPerformanceMonitor | null = null;

  constructor() {
    this.initialize();
  }

  private async initialize(): Promise<void> {
    this.showVersion();

    try {
      // Get current tab
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      this.currentTab = tab;

      // Load settings and stats
      await Promise.all([
        this.loadSettings(),
        this.loadSessionStats(),
        this.loadUsageStats(),
        this.loadPageImageCount(),
      ]);

      // The limit comes from settings, which load alongside the usage numbers.
      this.updateUsageDisplay(this.usageStats);

      // Analytics only after the user's preference is known. The popup is its
      // own module instance, so a bare initializeAnalytics() here built one
      // from the built-in defaults (enabled: true) and quietly overrode the
      // telemetry toggle for everything the popup recorded, even while the
      // background honoured it. trackEvent no-ops until this runs, so nothing
      // is recorded before the preference is loaded.
      initializeAnalytics({
        enabled: this.settings?.privacySettings?.enableTelemetry ?? false,
        collectPerformanceMetrics: true,
        collectErrorReports: this.settings?.privacySettings?.shareUsageData ?? false,
      });
      trackEvent('popup_open', 'ui', 'show');

      this.performanceMonitor = new PopupPerformanceMonitor();

      // Setup UI
      this.setupEventListeners();
      this.updateUI();

      console.log('Popup initialized');
    } catch (error) {
      console.error('Failed to initialize popup:', error);
      this.showError('Failed to initialize extension popup');
    }
  }

  /** Footer version label, taken from the manifest so it can never drift. */
  private showVersion(): void {
    const label = document.getElementById('footerVersion');
    if (label) {
      label.textContent = `v${chrome.runtime.getManifest().version}`;
    }
  }

  private async loadSettings(): Promise<void> {
    try {
      const response = await this.sendMessage<UserSettings | undefined>({ type: 'GET_SETTINGS' });
      this.settings = response || this.getDefaultSettings();
    } catch (error) {
      console.error('Failed to load settings:', error);
      this.settings = this.getDefaultSettings();
    }
  }

  private async loadSessionStats(): Promise<void> {
    try {
      const response = await this.sendMessage<SessionStats | null>({
        type: 'GET_SESSION_STATS',
        payload: { tabId: this.currentTab?.id },
      });
      this.sessionStats = response;
    } catch (error) {
      console.error('Failed to load session stats:', error);
    }
  }

  /**
   * Ask the page's content script how many translatable images it currently
   * sees. Replaces a session counter that nothing ever populated, which made
   * the popup claim "No images found" on every page. null means the script is
   * unreachable: a browser-internal page, or a tab that was open before the
   * extension loaded and needs one refresh.
   */
  private async loadPageImageCount(): Promise<void> {
    this.pageImageCount = null;
    const url = this.currentTab?.url || '';
    if (!this.currentTab?.id || !/^https?:/i.test(url)) {
      return;
    }

    try {
      const response = await chrome.tabs.sendMessage(this.currentTab.id, {
        type: 'GET_PAGE_INFO',
      });
      if (response?.success) {
        this.pageImageCount = Number(response.primaryImages ?? response.processableImages ?? 0);
      }
    } catch {
      this.pageImageCount = null;
    }
  }

  private async loadUsageStats(): Promise<void> {
    try {
      const response = await this.sendMessage<UsageSummary | undefined>({
        type: 'GET_USAGE_STATS',
      });
      this.usageStats = response;
      if (this.settings) {
        this.updateUsageDisplay(response);
      }
    } catch (error) {
      console.error('Failed to load usage stats:', error);
    }
  }

  private setupEventListeners(): void {
    // Auto-translate toggle
    const autoTranslateToggle = document.getElementById('autoTranslateToggle') as HTMLInputElement;
    if (autoTranslateToggle) {
      autoTranslateToggle.addEventListener('change', this.handleAutoTranslateToggle.bind(this));
    }

    // Target language selector
    const languageSelect = document.getElementById('targetLanguage') as HTMLSelectElement;
    if (languageSelect) {
      languageSelect.addEventListener('change', this.handleLanguageChange.bind(this));
    }

    // Translation provider selector
    const providerSelect = document.getElementById('translationProvider') as HTMLSelectElement;
    if (providerSelect) {
      providerSelect.addEventListener('change', this.handleProviderChange.bind(this));
    }

    // Display mode selector
    const displayModeSelect = document.getElementById('overlayMode') as HTMLSelectElement;
    if (displayModeSelect) {
      displayModeSelect.addEventListener('change', this.handleDisplayModeChange.bind(this));
    }

    // Translate current page button
    const translatePageBtn = document.getElementById('translatePage');
    if (translatePageBtn) {
      translatePageBtn.addEventListener('click', this.handleTranslatePage.bind(this));
    }

    // Clear cache button
    const clearCacheBtn = document.getElementById('clearCache');
    if (clearCacheBtn) {
      clearCacheBtn.addEventListener('click', this.handleClearCache.bind(this));
    }

    const openLocalFileBtn = document.getElementById('openLocalFile');
    if (openLocalFileBtn) {
      openLocalFileBtn.addEventListener('click', () => {
        chrome.tabs.create({ url: chrome.runtime.getURL('local.html') });
      });
    }

    // Settings button
    const settingsBtn = document.getElementById('openSettings');
    if (settingsBtn) {
      settingsBtn.addEventListener('click', this.handleOpenSettings.bind(this));
    }

    // Help button
    const helpBtn = document.getElementById('openHelp');
    if (helpBtn) {
      helpBtn.addEventListener('click', this.handleOpenHelp.bind(this));
    }

    // Refresh stats button
    const refreshBtn = document.getElementById('refreshStats');
    if (refreshBtn) {
      refreshBtn.addEventListener('click', this.handleRefreshStats.bind(this));
    }

    // Toggle advanced options
    const advancedToggle = document.getElementById('advancedToggle');
    if (advancedToggle) {
      advancedToggle.addEventListener('click', this.handleToggleAdvanced.bind(this));
    }
  }

  private updateUI(): void {
    this.updateSettingsDisplay();
    this.updateSessionDisplay();
    this.updateCurrentPageInfo();
    this.updateQuickActions();
  }

  private updateSettingsDisplay(): void {
    if (!this.settings) return;

    // Auto-translate toggle, for the site in the current tab
    const autoTranslateToggle = document.getElementById('autoTranslateToggle') as HTMLInputElement;
    if (autoTranslateToggle) {
      const hostname = this.getSiteHostname();
      autoTranslateToggle.disabled = !hostname;
      autoTranslateToggle.checked = this.isAutoTranslateEnabledForSite(hostname);
    }

    // Target language
    const languageSelect = document.getElementById('targetLanguage') as HTMLSelectElement;
    if (languageSelect) {
      languageSelect.value = this.settings.defaultLanguage;
    }

    // Translation provider
    const providerSelect = document.getElementById('translationProvider') as HTMLSelectElement;
    if (providerSelect) {
      providerSelect.value = this.settings.preferredProvider;
    }

    // Overlay settings
    const overlayModeSelect = document.getElementById('overlayMode') as HTMLSelectElement;
    if (overlayModeSelect && this.settings.overlaySettings) {
      overlayModeSelect.value = this.settings.overlaySettings.mode;
    }
  }

  private updateSessionDisplay(): void {
    const sessionContainer = document.getElementById('sessionStats');
    if (!sessionContainer) return;

    if (this.sessionStats) {
      sessionContainer.innerHTML = `
        <div class="stat-item">
          <span class="stat-label">Images Processed:</span>
          <span class="stat-value">${this.sessionStats.imagesProcessed || 0}</span>
        </div>
        <div class="stat-item">
          <span class="stat-label">Translations:</span>
          <span class="stat-value">${this.sessionStats.translationsCompleted || 0}</span>
        </div>
        <div class="stat-item">
          <span class="stat-label">Session Time:</span>
          <span class="stat-value">${this.formatDuration(this.sessionStats.duration || 0)}</span>
        </div>
      `;
    } else {
      sessionContainer.innerHTML = `
        <div class="stat-item">
          <span class="stat-label">No active session</span>
        </div>
      `;
    }
  }

  private updateCurrentPageInfo(): void {
    const pageInfoContainer = document.getElementById('pageInfo');
    if (!pageInfoContainer || !this.currentTab) return;

    const hostname = this.currentTab.url ? new URL(this.currentTab.url).hostname : 'Unknown';
    const isAutoTranslateEnabled = this.isAutoTranslateEnabledForSite(hostname);

    pageInfoContainer.innerHTML = `
      <div class="page-info">
        <div class="page-hostname">${hostname}</div>
        <div class="page-status ${isAutoTranslateEnabled ? 'enabled' : 'disabled'}">
          Auto-translate: ${isAutoTranslateEnabled ? 'Enabled' : 'Disabled'}
        </div>
      </div>
    `;
  }

  private updateQuickActions(): void {
    const translatePageBtn = document.getElementById('translatePage') as HTMLButtonElement;
    if (!translatePageBtn) {
      return;
    }

    if (this.pageImageCount === null) {
      translatePageBtn.disabled = true;
      translatePageBtn.textContent = 'Refresh the page to activate';
    } else if (this.pageImageCount === 0) {
      translatePageBtn.disabled = true;
      translatePageBtn.textContent = 'No images on this page';
    } else {
      translatePageBtn.disabled = false;
      const count = this.pageImageCount;
      translatePageBtn.textContent = `Translate Page (${count} image${count === 1 ? '' : 's'})`;
    }
  }

  private updateUsageDisplay(usageStats: UsageSummary | undefined): void {
    const usageContainer = document.getElementById('usageStats');
    if (!usageContainer || !usageStats) return;

    const dailyUsed = Number(usageStats.imagesTranslatedToday) || 0;
    // 0 means no limit (same rule the background enforces); only a missing value defaults to 100.
    const configuredLimit = this.settings?.rateLimits?.dailyLimit;
    const dailyLimit =
      configuredLimit === undefined || configuredLimit === null
        ? 100
        : Math.max(0, Math.floor(Number(configuredLimit)) || 0);

    if (dailyLimit === 0) {
      usageContainer.innerHTML = `
      <div class="usage-item">
        <div class="usage-label">Daily Usage</div>
        <div class="usage-text">${dailyUsed} images (no daily limit)</div>
      </div>
    `;
      return;
    }

    const percentage = Math.min(100, Math.round((dailyUsed / dailyLimit) * 100));

    usageContainer.innerHTML = `
      <div class="usage-item">
        <div class="usage-label">Daily Usage</div>
        <div class="usage-bar">
          <div class="usage-fill" style="width: ${percentage}%"></div>
        </div>
        <div class="usage-text">${dailyUsed}/${dailyLimit} images</div>
      </div>
    `;

    // Show warning if approaching limit
    if (percentage > 80) {
      this.showWarning('Approaching daily usage limit');
    }
  }

  private async handleAutoTranslateToggle(event: Event): Promise<void> {
    const toggle = event.target as HTMLInputElement;
    const isEnabled = toggle.checked;
    const hostname = this.getSiteHostname();
    if (!hostname) return;

    try {
      // The site list is all there is to change: the background passes it on to
      // every open page, and the pages of this site start or stop.
      const otherSites = (this.settings?.autoTranslateSites ?? []).filter(
        (site) => site !== hostname
      );
      await this.updateSetting(
        'autoTranslateSites',
        isEnabled ? [...otherSites, hostname] : otherSites
      );
      this.updateCurrentPageInfo();
      this.showSuccess(`Auto-translate ${isEnabled ? 'enabled' : 'disabled'} for ${hostname}`);
    } catch (error) {
      console.error('Failed to toggle auto-translate:', error);
      toggle.checked = !isEnabled; // Revert
      this.showError('Failed to update auto-translate setting');
    }
  }

  private async handleLanguageChange(event: Event): Promise<void> {
    const select = event.target as HTMLSelectElement;
    const language = select.value;

    try {
      await this.updateSetting('defaultLanguage', language);
      this.showSuccess(`Target language changed to ${this.getLanguageName(language)}`);
    } catch (error) {
      console.error('Failed to change language:', error);
      this.showError('Failed to update language setting');
    }
  }

  private async handleProviderChange(event: Event): Promise<void> {
    const select = event.target as HTMLSelectElement;
    const provider = select.value;
    if (!isTranslationProvider(provider)) {
      console.warn('Unknown translation provider:', provider);
      return;
    }

    try {
      await this.updateSetting('preferredProvider', provider);
      const label = select.selectedOptions[0]?.textContent || provider;
      this.showSuccess(`Translation provider changed to ${label}`);
    } catch (error) {
      console.error('Failed to change provider:', error);
      this.showError('Failed to update provider setting');
    }
  }

  private async handleDisplayModeChange(event: Event): Promise<void> {
    if (!this.settings) return;
    const select = event.target as HTMLSelectElement;
    const mode = select.value as RenderOptions['mode'];

    try {
      await this.updateSetting('overlaySettings', { ...this.settings.overlaySettings, mode });
      this.showSuccess(`Display mode changed to ${select.selectedOptions[0]?.textContent || mode}`);
    } catch (error) {
      console.error('Failed to change display mode:', error);
      select.value = this.settings.overlaySettings.mode; // Revert
      this.showError('Failed to update the display mode');
    }
  }

  private async handleTranslatePage(): Promise<void> {
    if (!this.currentTab?.id) return;

    try {
      const translateBtn = document.getElementById('translatePage') as HTMLButtonElement;
      translateBtn.disabled = true;
      translateBtn.textContent = 'Translating...';

      await chrome.tabs.sendMessage(this.currentTab.id, {
        type: 'TRANSLATE_ALL_IMAGES',
      });

      this.showSuccess('Page translation started');

      // Refresh stats after a delay
      setTimeout(() => {
        void this.loadSessionStats();
        void this.loadPageImageCount().then(() => this.updateQuickActions());
      }, 2000);
    } catch (error) {
      console.error('Failed to translate page:', error);
      this.showError('Failed to start page translation');
    }
  }

  private async handleClearCache(): Promise<void> {
    try {
      await this.sendMessage({ type: 'CLEAR_CACHE' });
      this.showSuccess('Translation cache cleared');
    } catch (error) {
      console.error('Failed to clear cache:', error);
      this.showError('Failed to clear cache');
    }
  }

  private async handleOpenSettings(): Promise<void> {
    try {
      await chrome.runtime.openOptionsPage();
      window.close();
    } catch (error) {
      console.error('Failed to open settings:', error);
      this.showError('Failed to open settings page');
    }
  }

  private handleOpenHelp(): void {
    chrome.tabs.create({ url: 'https://github.com/Primus-Izzy/PanelTranslate#readme' });
    window.close();
  }

  private async handleRefreshStats(): Promise<void> {
    const refreshBtn = document.getElementById('refreshStats') as HTMLButtonElement;
    refreshBtn.disabled = true;

    try {
      await Promise.all([this.loadSessionStats(), this.loadUsageStats()]);

      this.updateSessionDisplay();
      this.showSuccess('Stats refreshed');
    } catch (error) {
      console.error('Failed to refresh stats:', error);
      this.showError('Failed to refresh stats');
    } finally {
      refreshBtn.disabled = false;
    }
  }

  private handleToggleAdvanced(): void {
    const advancedSection = document.getElementById('advancedSection');
    // The label only: the button also holds the arrow.
    const toggleLabel = document.querySelector('#advancedToggle span');

    if (advancedSection && toggleLabel) {
      const isHidden = advancedSection.classList.contains('hidden');
      advancedSection.classList.toggle('hidden', !isHidden);
      toggleLabel.textContent = isHidden ? 'Hide Advanced' : 'Show Advanced';
    }
  }

  private async updateSetting<K extends keyof UserSettings>(
    key: K,
    value: UserSettings[K]
  ): Promise<void> {
    if (!this.settings) return;

    const reply = await this.sendMessage<{ error?: string } | undefined>({
      type: 'SETTINGS_UPDATE',
      payload: { settings: { [key]: value } },
    });
    if (reply?.error) {
      throw new Error(reply.error);
    }
    this.settings[key] = value;
  }

  /** The site in the current tab, or '' where the extension cannot run. */
  private getSiteHostname(): string {
    const url = this.currentTab?.url ?? '';
    return /^https?:/i.test(url) ? new URL(url).hostname : '';
  }

  private isAutoTranslateEnabledForSite(hostname: string): boolean {
    return this.settings?.autoTranslateSites?.includes(hostname) || false;
  }

  private getLanguageName(code: string): string {
    const languages: Record<string, string> = {
      en: 'English',
      es: 'Spanish',
      fr: 'French',
      de: 'German',
      ja: 'Japanese',
      ko: 'Korean',
      zh: 'Chinese',
      ru: 'Russian',
      pt: 'Portuguese',
      it: 'Italian',
    };

    return languages[code] || code;
  }

  private formatDuration(seconds: number): string {
    const minutes = Math.floor(seconds / 60);
    const remainingSeconds = seconds % 60;

    if (minutes > 0) {
      return `${minutes}m ${remainingSeconds}s`;
    } else {
      return `${remainingSeconds}s`;
    }
  }

  private showSuccess(message: string): void {
    this.showNotification(message, 'success');
  }

  private showError(message: string): void {
    this.showNotification(message, 'error');
  }

  private showWarning(message: string): void {
    this.showNotification(message, 'warning');
  }

  private showNotification(message: string, type: 'success' | 'error' | 'warning'): void {
    const notification = document.createElement('div');
    notification.className = `notification notification-${type}`;
    notification.textContent = message;

    const container = document.getElementById('notifications');
    if (container) {
      container.appendChild(notification);

      // Auto-remove after 3 seconds
      setTimeout(() => {
        notification.remove();
      }, 3000);
    }
  }

  private sendMessage<T = Record<string, unknown>>(message: ExtensionMessage): Promise<T> {
    return new Promise((resolve, reject) => {
      chrome.runtime.sendMessage(message, (response) => {
        if (chrome.runtime.lastError) {
          reject(chrome.runtime.lastError);
        } else {
          resolve(response);
        }
      });
    });
  }

  private getDefaultSettings(): UserSettings {
    return {
      defaultLanguage: 'en',
      preferredProvider: 'google',
      overlaySettings: {
        mode: 'overlay',
        fontMatching: true,
        opacity: 0.9,
        backgroundColor: '#ffffff',
        textColor: '#000000',
      },
      rateLimits: {
        dailyLimit: 100,
        monthlyLimit: 3000,
        requestsPerMinute: 10,
        charactersPerDay: 50000,
      },
      privacySettings: {
        saveTranslationHistory: false,
        shareUsageData: false,
        enableTelemetry: false,
        cacheTranslations: true,
      },
      autoTranslateSites: [],
    } as unknown as UserSettings;
  }
}

// Initialize popup when DOM is ready
document.addEventListener('DOMContentLoaded', () => {
  new PopupApp();
});
