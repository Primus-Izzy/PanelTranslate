import { ExtensionMessage, UserSettings } from '@core/types';
import {
  maskApiKey,
  isLikelyValidApiKey,
  sanitizeApiKey,
  providerLabel,
  apiKeyFormatHint,
  type ProviderKey,
} from '@extension/shared/api-keys';
import { DEFAULT_GEMINI_MODEL } from '@core/translation/gemini';
import { DEFAULT_OPENAI_MODEL } from '@core/translation/openai';
import { DEFAULT_ANTHROPIC_MODEL } from '@core/translation/anthropic';

/** The vision providers' model fields. Each id is also the name of its setting. */
const MODEL_FIELDS: Partial<
  Record<ProviderKey, { id: 'geminiModel' | 'openaiModel' | 'anthropicModel'; fallback: string }>
> = {
  gemini: { id: 'geminiModel', fallback: DEFAULT_GEMINI_MODEL },
  openai: { id: 'openaiModel', fallback: DEFAULT_OPENAI_MODEL },
  anthropic: { id: 'anthropicModel', fallback: DEFAULT_ANTHROPIC_MODEL },
};

class OptionsApp {
  private settings: UserSettings | null = null;
  private apiKeyState: Record<ProviderKey, { present: boolean; lastFour?: string }> = {
    google: { present: false },
    deepl: { present: false },
    gemini: { present: false },
    openai: { present: false },
    anthropic: { present: false },
  };
  private apiKeyTouched: Record<ProviderKey, boolean> = {
    google: false,
    deepl: false,
    gemini: false,
    openai: false,
    anthropic: false,
  };
  private readonly apiProviders: ProviderKey[] = [
    'google',
    'deepl',
    'gemini',
    'openai',
    'anthropic',
  ];
  private isDirty = false;

  constructor() {
    this.initialize();
  }

  private async initialize(): Promise<void> {
    try {
      await this.loadSettings();
      await this.loadApiKeys();
      this.setupEventListeners();
      this.updateUI();
      const footerVersion = document.getElementById('footerVersion');
      if (footerVersion) {
        footerVersion.textContent = `PanelTranslate v${chrome.runtime.getManifest().version}`;
      }
      await this.renderHistory();
      console.log('Options page initialized');
    } catch (error) {
      console.error('Failed to initialize options page:', error);
      this.showError('Failed to load settings');
    }
  }

  private async loadSettings(): Promise<void> {
    try {
      const response = await this.sendMessage<UserSettings | undefined>({ type: 'GET_SETTINGS' });
      this.settings = response && response.defaultLanguage ? response : this.getDefaultSettings();
    } catch (error) {
      console.error('Failed to load settings:', error);
      this.settings = this.getDefaultSettings();
    }
  }

  private async loadApiKeys(): Promise<void> {
    try {
      const response = await this.sendMessage<Partial<Record<ProviderKey, string>>>({
        type: 'GET_API_KEYS',
      });

      this.apiProviders.forEach((provider) => {
        const key = typeof response?.[provider] === 'string' ? response[provider]! : '';
        this.apiKeyState[provider] = this.deriveApiKeyState(provider, key);
      });
      this.resetApiKeyTouched();
    } catch (error) {
      console.error('Failed to load API keys:', error);
      this.clearApiKeyState();
      this.resetApiKeyTouched();
    }
  }
  private setupEventListeners(): void {
    // Form submission
    const form = document.getElementById('settingsForm') as HTMLFormElement;
    if (form) {
      form.addEventListener('submit', this.handleSaveSettings.bind(this));
    }

    // Save lives in the sticky header, which sits outside <form>, and is a
    // type="button". It could therefore neither submit the form implicitly nor
    // be associated with it, so clicking it did nothing whatsoever: the button
    // enabled itself and relabelled to "Save Changes" while nothing listened.
    // Route it through the same submit path the form uses.
    const saveBtn = document.getElementById('saveSettings');
    if (form && saveBtn) {
      saveBtn.addEventListener('click', () => form.requestSubmit());
    }

    // Reset button
    const resetBtn = document.getElementById('resetSettings');
    if (resetBtn) {
      resetBtn.addEventListener('click', this.handleResetSettings.bind(this));
    }

    // Export/Import buttons
    const exportBtn = document.getElementById('exportSettings');
    const importBtn = document.getElementById('importSettings');
    const importFile = document.getElementById('importFile') as HTMLInputElement;

    if (exportBtn) {
      exportBtn.addEventListener('click', this.handleExportSettings.bind(this));
    }

    if (importBtn && importFile) {
      importBtn.addEventListener('click', () => importFile.click());
      importFile.addEventListener('change', this.handleImportSettings.bind(this));
    }

    // Track changes for dirty state
    this.setupChangeTracking();

    // The number beside a slider follows it while it is dragged
    document.querySelectorAll<HTMLInputElement>('input[type="range"]').forEach((slider) => {
      slider.addEventListener('input', () => this.showSliderValue(slider));
    });

    this.apiProviders.forEach((provider) => {
      const input = this.getApiKeyInput(provider);
      if (input) {
        input.addEventListener('input', () => this.handleApiKeyFieldChange(provider));
      }
    });

    // API key testing
    const testButtons: Array<[string, ProviderKey]> = [
      ['testGoogleApi', 'google'],
      ['testDeepLApi', 'deepl'],
      ['testGeminiApi', 'gemini'],
      ['testOpenAIApi', 'openai'],
      ['testAnthropicApi', 'anthropic'],
    ];
    testButtons.forEach(([id, provider]) => {
      const button = document.getElementById(id) as HTMLButtonElement | null;
      button?.addEventListener('click', () => this.testApiKey(provider, button));
    });

    // History refresh
    const refreshHistoryBtn = document.getElementById('refreshHistory');
    if (refreshHistoryBtn) {
      refreshHistoryBtn.addEventListener('click', () => void this.renderHistory());
    }

    // Local file mode link
    const localModeBtn = document.getElementById('openLocalMode');
    if (localModeBtn) {
      localModeBtn.addEventListener('click', () => {
        chrome.tabs.create({ url: chrome.runtime.getURL('local.html') });
      });
    }

    // Clear cache/data buttons
    const clearCacheBtn = document.getElementById('clearCache');
    const clearHistoryBtn = document.getElementById('clearHistory');

    if (clearCacheBtn) {
      clearCacheBtn.addEventListener('click', this.handleClearCache.bind(this));
    }

    if (clearHistoryBtn) {
      clearHistoryBtn.addEventListener('click', this.handleClearHistory.bind(this));
    }

    // Keyboard shortcuts
    this.setupKeyboardShortcuts();

    // Shortcuts are owned by Chrome: show them read-only and link to its page.
    const openShortcutsBtn = document.getElementById('openShortcuts');
    if (openShortcutsBtn) {
      openShortcutsBtn.addEventListener('click', () => {
        void chrome.tabs.create({ url: 'chrome://extensions/shortcuts' });
      });
    }
    void this.renderShortcuts();
  }

  /** Read-only list of the extension's commands and their current keys, from chrome.commands. */
  private async renderShortcuts(): Promise<void> {
    const list = document.getElementById('shortcutsList');
    if (!list) return;

    list.textContent = '';
    try {
      const commands = (await chrome.commands.getAll()).filter((c) => c.description);
      if (commands.length === 0) {
        const empty = document.createElement('p');
        empty.className = 'setting-description';
        empty.textContent = 'No shortcuts are defined.';
        list.appendChild(empty);
        return;
      }

      for (const command of commands) {
        const row = document.createElement('div');
        row.className = 'shortcut-row';
        row.setAttribute('role', 'listitem');

        const name = document.createElement('span');
        name.className = 'shortcut-name';
        name.textContent = command.description ?? command.name ?? '';

        const keys = document.createElement('span');
        keys.className = command.shortcut ? 'shortcut-keys' : 'shortcut-keys is-unset';
        keys.textContent = command.shortcut || 'Not set';

        row.append(name, keys);
        list.appendChild(row);
      }
    } catch (error) {
      console.error('Failed to read shortcuts:', error);
      const failed = document.createElement('p');
      failed.className = 'setting-description';
      failed.textContent = 'Could not read shortcuts. Use the button below to see them in Chrome.';
      list.appendChild(failed);
    }
  }

  private setupChangeTracking(): void {
    const inputs = document.querySelectorAll('input, select, textarea');
    inputs.forEach((input) => {
      input.addEventListener('change', () => {
        this.isDirty = true;
        this.updateSaveButtonState();
      });
    });

    // Warn before leaving with unsaved changes
    window.addEventListener('beforeunload', (e) => {
      if (this.isDirty) {
        e.preventDefault();
        e.returnValue = 'You have unsaved changes. Are you sure you want to leave?';
      }
    });
  }

  private setupKeyboardShortcuts(): void {
    document.addEventListener('keydown', (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key === 's') {
        e.preventDefault();
        // Go through the form rather than calling the handler with this
        // keydown event: its target is whatever had focus, not the form.
        const form = document.getElementById('settingsForm') as HTMLFormElement | null;
        form?.requestSubmit();
      }
    });
  }

  private updateUI(): void {
    if (!this.settings) return;

    // General settings
    this.setInputValue('defaultLanguage', this.settings.defaultLanguage);
    this.setInputValue('autoTranslateEnabled', this.settings.autoTranslateEnabled);
    this.setInputValue('preferredProvider', this.settings.preferredProvider);
    this.setInputValue('engineMode', this.settings.engineMode ?? 'classic');
    this.setInputValue('geminiModel', this.settings.geminiModel ?? DEFAULT_GEMINI_MODEL);
    this.setInputValue('openaiModel', this.settings.openaiModel ?? DEFAULT_OPENAI_MODEL);
    this.setInputValue('anthropicModel', this.settings.anthropicModel ?? DEFAULT_ANTHROPIC_MODEL);
    this.setInputValue('saveTranslatedImages', this.settings.saveTranslatedImages ?? false);

    // Overlay settings
    if (this.settings.overlaySettings) {
      this.setInputValue('overlayMode', this.settings.overlaySettings.mode);
      this.setInputValue(
        'preserveOriginal',
        this.settings.overlaySettings.preserveOriginal ?? false
      );
      this.setInputValue('fontMatching', this.settings.overlaySettings.fontMatching ?? true);
      this.setInputValue('bubbleDetection', this.settings.overlaySettings.bubbleDetection ?? true);
      this.setInputValue('overlayOpacity', this.settings.overlaySettings.opacity ?? 0.9);
      this.setInputValue(
        'overlayFontScale',
        Math.round((this.settings.overlaySettings.fontScale ?? 1) * 100)
      );
      this.setInputValue(
        'backgroundColor',
        this.settings.overlaySettings.backgroundColor ?? '#ffffff'
      );
      this.setInputValue('textColor', this.settings.overlaySettings.textColor ?? '#000000');
    }

    // Rate limits
    if (this.settings.rateLimits) {
      this.setInputValue('dailyLimit', this.settings.rateLimits.dailyLimit);
      this.setInputValue('monthlyLimit', this.settings.rateLimits.monthlyLimit);
      this.setInputValue('requestsPerMinute', this.settings.rateLimits.requestsPerMinute);
      this.setInputValue('charactersPerDay', this.settings.rateLimits.charactersPerDay);
    }

    // Privacy settings
    if (this.settings.privacySettings) {
      this.setInputValue(
        'saveTranslationHistory',
        this.settings.privacySettings.saveTranslationHistory
      );
      this.setInputValue('shareUsageData', this.settings.privacySettings.shareUsageData);
      this.setInputValue('enableTelemetry', this.settings.privacySettings.enableTelemetry);
      this.setInputValue('cacheTranslations', this.settings.privacySettings.cacheTranslations);
      this.setInputValue('cacheDuration', this.settings.privacySettings.cacheDuration);
    }

    // Auto-translate sites
    if (this.settings.autoTranslateSites) {
      const sitesList = document.getElementById('autoTranslateSites') as HTMLTextAreaElement;
      if (sitesList) {
        sitesList.value = this.settings.autoTranslateSites.join('\n');
      }
    }

    this.syncApiKeyUI();

    this.isDirty = false;
    this.updateSaveButtonState();
  }

  private setInputValue(id: string, value: string | number | boolean): void {
    const element = document.getElementById(id) as
      HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;
    if (!element) return;

    if (element.type === 'checkbox') {
      (element as HTMLInputElement).checked = Boolean(value);
    } else if (element.type === 'range') {
      element.value = String(value);
      this.showSliderValue(element as HTMLInputElement);
    } else {
      element.value = String(value);
    }
  }

  private showSliderValue(slider: HTMLInputElement): void {
    const display = document.getElementById(`${slider.id}Display`);
    if (display) {
      display.textContent = slider.value;
    }
  }

  private async handleSaveSettings(e: Event): Promise<void> {
    e.preventDefault();

    if (!this.settings) return;

    // Resolve the form instead of trusting e.target. This handler is reached
    // from the form's submit event, from the header button and from Ctrl+S,
    // and only the first of those has the form as its target; the others made
    // `new FormData(e.target)` throw.
    const form = document.getElementById('settingsForm') as HTMLFormElement | null;
    if (!form) return;

    try {
      const formData = new FormData(form);
      const updatedSettings = this.parseFormData(formData);
      const { changes: apiKeyChanges, nextState: apiKeyNextState } =
        this.prepareApiKeyChanges(formData);

      await this.sendMessage({
        type: 'SETTINGS_UPDATE',
        payload: { settings: updatedSettings },
      });

      const changedProviders = Object.keys(apiKeyChanges) as ProviderKey[];
      if (changedProviders.length > 0) {
        await this.sendMessage({
          type: 'SAVE_API_KEYS',
          payload: apiKeyChanges,
        });

        this.applyApiKeyStateUpdates(apiKeyNextState);
      } else {
        this.syncApiKeyUI();
      }

      this.settings = { ...this.settings, ...updatedSettings };
      this.isDirty = false;
      this.updateSaveButtonState();

      this.showSuccess('Settings saved successfully');
    } catch (error) {
      console.error('Failed to save settings:', error);
      const message = error instanceof Error ? error.message : 'Failed to save settings';
      this.showError(message);
    }
  }

  private prepareApiKeyChanges(formData: FormData): {
    changes: Partial<Record<ProviderKey, string | null>>;
    nextState: Partial<Record<ProviderKey, { present: boolean; lastFour?: string }>>;
  } {
    const changes: Partial<Record<ProviderKey, string | null>> = {};
    const nextState: Partial<Record<ProviderKey, { present: boolean; lastFour?: string }>> = {};

    this.apiProviders.forEach((provider) => {
      if (!this.apiKeyTouched[provider]) {
        return;
      }

      const rawValue = (formData.get(`${provider}ApiKey`) as string | null) ?? '';
      const sanitized = sanitizeApiKey(provider, rawValue);

      if (sanitized.length === 0) {
        if (this.apiKeyState[provider].present) {
          changes[provider] = null;
          nextState[provider] = { present: false };
        }
        return;
      }

      if (!isLikelyValidApiKey(provider, sanitized)) {
        throw new Error(this.getValidationMessage(provider));
      }

      changes[provider] = sanitized;
      nextState[provider] = { present: true, lastFour: sanitized.slice(-4) };
    });

    return { changes, nextState };
  }

  private applyApiKeyStateUpdates(
    updates: Partial<Record<ProviderKey, { present: boolean; lastFour?: string }>>
  ): void {
    this.apiProviders.forEach((provider) => {
      if (updates[provider]) {
        this.apiKeyState[provider] = updates[provider]!;
      }

      this.apiKeyTouched[provider] = false;
      const input = this.getApiKeyInput(provider);
      if (input) {
        input.value = '';
        input.dataset.keyState = this.apiKeyState[provider].present ? 'stored' : 'empty';
        input.setAttribute('aria-invalid', 'false');
      }
    });

    this.updateApiKeyIndicators();
  }

  private handleApiKeyFieldChange(provider: ProviderKey): void {
    this.apiKeyTouched[provider] = true;
    this.isDirty = true;
    this.updateSaveButtonState();
    this.updateApiKeyIndicator(provider);
  }

  private updateApiKeyIndicators(): void {
    this.apiProviders.forEach((provider) => this.updateApiKeyIndicator(provider));
  }

  private updateApiKeyIndicator(provider: ProviderKey): void {
    const input = this.getApiKeyInput(provider);
    const status = this.getApiKeyStatus(provider);

    if (!input || !status) {
      return;
    }

    const touched = this.apiKeyTouched[provider];
    const sanitized = sanitizeApiKey(provider, input.value);
    const providerLabel = this.getProviderLabel(provider);

    if (touched) {
      if (sanitized.length === 0) {
        if (this.apiKeyState[provider].present) {
          status.textContent = `${providerLabel} key will be removed`;
          status.className = 'setting-status setting-status--warning';
          input.dataset.keyState = 'remove';
        } else {
          status.textContent = `${providerLabel} key not provided`;
          status.className = 'setting-status setting-status--empty';
          input.dataset.keyState = 'empty';
        }
        input.setAttribute('aria-invalid', 'false');
        return;
      }

      const masked = maskApiKey(sanitized);
      const looksValid = isLikelyValidApiKey(provider, sanitized);

      status.textContent = looksValid
        ? `${providerLabel} key will be updated (${masked})`
        : `${providerLabel} key format looks unusual (${masked})`;

      status.className = looksValid
        ? 'setting-status setting-status--pending'
        : 'setting-status setting-status--warning';

      input.dataset.keyState = looksValid ? 'pending' : 'warning';
      input.setAttribute('aria-invalid', looksValid ? 'false' : 'true');
      return;
    }

    if (this.apiKeyState[provider].present) {
      const tail = this.apiKeyState[provider].lastFour;
      const masked = tail ? maskApiKey(tail) : '****';
      status.textContent = `${providerLabel} key stored (${masked})`;
      status.className = 'setting-status setting-status--stored';
      input.dataset.keyState = 'stored';
      input.setAttribute('aria-invalid', 'false');
    } else {
      status.textContent = `${providerLabel} key not set`;
      status.className = 'setting-status setting-status--empty';
      input.dataset.keyState = 'empty';
      input.setAttribute('aria-invalid', 'false');
    }
  }

  private syncApiKeyUI(): void {
    this.resetApiKeyTouched();

    this.apiProviders.forEach((provider) => {
      const input = this.getApiKeyInput(provider);
      if (input) {
        input.value = '';
        input.dataset.keyState = this.apiKeyState[provider].present ? 'stored' : 'empty';
        input.setAttribute('aria-invalid', 'false');
      }
    });

    this.updateApiKeyIndicators();
  }

  private resetApiKeyTouched(): void {
    this.apiProviders.forEach((provider) => {
      this.apiKeyTouched[provider] = false;
    });
  }

  private clearApiKeyState(): void {
    this.apiProviders.forEach((provider) => {
      this.apiKeyState[provider] = { present: false };
    });
  }

  private deriveApiKeyState(
    provider: ProviderKey,
    value: string
  ): { present: boolean; lastFour?: string } {
    const sanitized = sanitizeApiKey(provider, value);
    if (!sanitized) {
      return { present: false };
    }

    return {
      present: true,
      lastFour: sanitized.slice(-4),
    };
  }

  private getApiKeyInput(provider: ProviderKey): HTMLInputElement | null {
    return document.getElementById(`${provider}ApiKey`) as HTMLInputElement | null;
  }

  private getApiKeyStatus(provider: ProviderKey): HTMLElement | null {
    return document.getElementById(`${provider}ApiKeyStatus`);
  }

  private getProviderLabel(provider: ProviderKey): string {
    return providerLabel(provider);
  }

  private getValidationMessage(provider: ProviderKey): string {
    return apiKeyFormatHint(provider);
  }

  private parseFormData(formData: FormData): Partial<UserSettings> {
    const getString = (key: string): string => {
      const value = formData.get(key);
      return typeof value === 'string' ? value : '';
    };

    const getNumber = (key: string, fallback = 0): number => {
      const parsed = Number(getString(key));
      return Number.isFinite(parsed) ? parsed : fallback;
    };

    const settings: Partial<UserSettings> = {};

    // General settings
    settings.defaultLanguage = getString('defaultLanguage') as UserSettings['defaultLanguage'];
    settings.autoTranslateEnabled = formData.has('autoTranslateEnabled');
    settings.preferredProvider = getString(
      'preferredProvider'
    ) as UserSettings['preferredProvider'];
    settings.engineMode = (
      getString('engineMode') === 'ai' ? 'ai' : 'classic'
    ) as UserSettings['engineMode'];
    const geminiModel = getString('geminiModel').trim();
    settings.geminiModel = geminiModel || DEFAULT_GEMINI_MODEL;

    const openaiModel = getString('openaiModel').trim();
    settings.openaiModel = openaiModel || DEFAULT_OPENAI_MODEL;

    const anthropicModel = getString('anthropicModel').trim();
    settings.anthropicModel = anthropicModel || DEFAULT_ANTHROPIC_MODEL;
    settings.saveTranslatedImages = formData.has('saveTranslatedImages');

    // Overlay settings
    settings.overlaySettings = {
      mode: getString('overlayMode') as UserSettings['overlaySettings']['mode'],
      preserveOriginal: formData.has('preserveOriginal'),
      fontMatching: formData.has('fontMatching'),
      bubbleDetection: formData.has('bubbleDetection'),
      opacity: getNumber('overlayOpacity', 0.9),
      fontScale: getNumber('overlayFontScale', 100) / 100,
      backgroundColor: getString('backgroundColor'),
      textColor: getString('textColor'),
    };

    // Rate limits
    settings.rateLimits = {
      dailyLimit: getNumber('dailyLimit', 0),
      monthlyLimit: getNumber('monthlyLimit', 0),
      requestsPerMinute: getNumber('requestsPerMinute', 0),
      charactersPerDay: getNumber('charactersPerDay', 0),
    };

    // Privacy settings
    settings.privacySettings = {
      saveTranslationHistory: formData.has('saveTranslationHistory'),
      shareUsageData: formData.has('shareUsageData'),
      enableTelemetry: formData.has('enableTelemetry'),
      cacheTranslations: formData.has('cacheTranslations'),
      cacheDuration: getNumber('cacheDuration', 7),
    };

    // Auto-translate sites
    const sitesText = getString('autoTranslateSites');
    settings.autoTranslateSites = sitesText
      .split('\n')
      .map((site) => site.trim())
      .filter((site) => site.length > 0);

    return settings;
  }

  private async handleResetSettings(): Promise<void> {
    if (
      !confirm('Are you sure you want to reset all settings to defaults? This cannot be undone.')
    ) {
      return;
    }

    try {
      const response = await this.sendMessage<{ error?: string }>({ type: 'RESET_SETTINGS' });
      if (response?.error) {
        throw new Error(response.error);
      }
      await this.loadSettings();
      this.updateUI();
      this.showSuccess('Settings reset to defaults');
    } catch (error) {
      console.error('Failed to reset settings:', error);
      this.showError('Failed to reset settings');
    }
  }

  private async handleExportSettings(): Promise<void> {
    try {
      const response = await this.sendMessage<{ data?: string }>({ type: 'EXPORT_SETTINGS' });
      const settingsJson = response?.data ?? JSON.stringify(this.settings, null, 2);

      const blob = new Blob([settingsJson], { type: 'application/json' });
      const url = URL.createObjectURL(blob);

      const a = document.createElement('a');
      a.href = url;
      a.download = `paneltranslate-settings-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();

      URL.revokeObjectURL(url);
      this.showSuccess('Settings exported successfully');
    } catch (error) {
      console.error('Failed to export settings:', error);
      this.showError('Failed to export settings');
    }
  }

  private async handleImportSettings(e: Event): Promise<void> {
    const input = e.target as HTMLInputElement;
    const file = input.files?.[0];

    if (!file) return;

    try {
      const text = await file.text();

      const response = await this.sendMessage<{ error?: string }>({
        type: 'IMPORT_SETTINGS',
        payload: { settingsJson: text },
      });
      if (response?.error) {
        throw new Error(response.error);
      }

      await this.loadSettings();
      this.updateUI();
      this.showSuccess('Settings imported successfully');
    } catch (error) {
      console.error('Failed to import settings:', error);
      this.showError('Failed to import settings. Please check the file format.');
    } finally {
      input.value = ''; // Clear file input
    }
  }

  /** The model a vision provider would use if the settings were saved as they stand. */
  private getModelInField(provider: ProviderKey): { name: string; unsaved: boolean } | null {
    const field = MODEL_FIELDS[provider];
    if (!field) return null;
    const input = document.getElementById(field.id) as HTMLInputElement | null;
    const name = input?.value.trim() || field.fallback;
    return { name, unsaved: name !== (this.settings?.[field.id] ?? field.fallback) };
  }

  private async testApiKey(provider: ProviderKey, button: HTMLButtonElement): Promise<void> {
    const originalText = button.textContent;
    button.disabled = true;
    button.textContent = 'Testing...';

    // Test the value sitting in the field when the user has typed one, so an
    // unsaved key can be validated before saving. Falls back to the stored key.
    const input = this.getApiKeyInput(provider);
    const pendingValue =
      input && this.apiKeyTouched[provider] ? sanitizeApiKey(provider, input.value) : '';
    const model = this.getModelInField(provider);

    try {
      const response = await this.sendMessage<{
        success?: boolean;
        error?: string;
        detail?: string;
        usedOverride?: boolean;
      }>({
        type: 'TEST_API_KEY',
        payload: {
          provider,
          ...(pendingValue && { keyOverride: pendingValue }),
          ...(model && { modelOverride: model.name }),
        },
      });

      if (response?.success) {
        const parts = [`${this.getProviderLabel(provider)} API key is valid`];
        if (response.detail) {
          parts.push(response.detail);
        }
        if (response.usedOverride || model?.unsaved) {
          parts.push('Click Save Changes to store it');
        }
        this.showSuccess(parts.join('. '));

        // Reflect the verification on the field's own status line, replacing
        // any "format looks unusual" heuristic guess with the real verdict.
        if (response.usedOverride) {
          const status = this.getApiKeyStatus(provider);
          if (status) {
            status.textContent = `${this.getProviderLabel(provider)} key verified. Click Save Changes to store it.`;
            status.className = 'setting-status setting-status--stored';
          }
          if (input) {
            input.dataset.keyState = 'pending';
            input.setAttribute('aria-invalid', 'false');
          }
        }
      } else {
        this.showError(
          `${this.getProviderLabel(provider)} API key test failed: ${response?.error ?? 'unknown error'}`
        );
      }
    } catch (error) {
      console.error(`Failed to test ${provider} API key:`, error);
      this.showError(`Failed to test ${this.getProviderLabel(provider)} API key`);
    } finally {
      button.disabled = false;
      button.textContent = originalText;
    }
  }

  private async handleClearCache(): Promise<void> {
    if (!confirm('Are you sure you want to clear the translation cache?')) {
      return;
    }

    try {
      await this.sendMessage({ type: 'CLEAR_CACHE' });
      this.showSuccess('Translation cache cleared');
    } catch (error) {
      console.error('Failed to clear cache:', error);
      this.showError('Failed to clear cache');
    }
  }

  private async handleClearHistory(): Promise<void> {
    if (
      !confirm('Are you sure you want to clear your translation history? This cannot be undone.')
    ) {
      return;
    }

    try {
      await this.sendMessage({ type: 'CLEAR_HISTORY' });
      await this.renderHistory();
      this.showSuccess('Translation history cleared');
    } catch (error) {
      console.error('Failed to clear history:', error);
      this.showError('Failed to clear history');
    }
  }

  private async renderHistory(): Promise<void> {
    const container = document.getElementById('historyList');
    if (!container) return;

    interface HistoryEntryView {
      time: number;
      pageUrl: string;
      imageUrl: string;
      sourceLanguage: string;
      targetLanguage: string;
      provider: string;
      engineMode: string;
      pairs: Array<{ original: string; translated: string }>;
    }

    try {
      const response = await this.sendMessage<{ entries?: HistoryEntryView[] }>({
        type: 'GET_HISTORY',
      });
      const entries = response?.entries ?? [];

      if (entries.length === 0) {
        container.innerHTML =
          '<p class="history-empty">No translations yet. Translate an image and it will show up here.</p>';
        return;
      }

      container.innerHTML = '';
      entries.forEach((entry) => {
        const item = document.createElement('details');
        item.className = 'history-entry';

        const summary = document.createElement('summary');
        const when = new Date(entry.time).toLocaleString();
        let host = entry.pageUrl;
        try {
          host = entry.pageUrl === 'local' ? 'Local file' : new URL(entry.pageUrl).hostname;
        } catch {
          // keep raw value
        }
        summary.textContent = `${when} · ${host} · ${entry.pairs.length} region${entry.pairs.length === 1 ? '' : 's'} · ${entry.provider} (${entry.engineMode})`;
        item.appendChild(summary);

        const list = document.createElement('div');
        list.className = 'history-pairs';
        entry.pairs.forEach((pair) => {
          const row = document.createElement('div');
          row.className = 'history-pair';

          const original = document.createElement('div');
          original.className = 'history-original';
          original.textContent = pair.original;

          const translated = document.createElement('div');
          translated.className = 'history-translated';
          translated.textContent = pair.translated;

          row.appendChild(original);
          row.appendChild(translated);
          list.appendChild(row);
        });
        item.appendChild(list);
        container.appendChild(item);
      });
    } catch (error) {
      console.error('Failed to load history:', error);
      container.innerHTML = '<p class="history-empty">Could not load history.</p>';
    }
  }

  private updateSaveButtonState(): void {
    const saveBtn = document.getElementById('saveSettings') as HTMLButtonElement;
    if (saveBtn) {
      saveBtn.disabled = !this.isDirty;
      saveBtn.textContent = this.isDirty ? 'Save Changes' : 'Saved';
    }
  }

  private showSuccess(message: string): void {
    this.showNotification(message, 'success');
  }

  private showError(message: string): void {
    this.showNotification(message, 'error');
  }

  private showNotification(message: string, type: 'success' | 'error'): void {
    const notification = document.createElement('div');
    notification.className = `notification notification-${type}`;
    notification.textContent = message;

    const container = document.getElementById('notifications');
    if (container) {
      container.appendChild(notification);

      setTimeout(() => {
        notification.remove();
      }, 5000);
    }
  }

  private sendMessage<TResponse = unknown>(message: ExtensionMessage): Promise<TResponse> {
    return new Promise((resolve, reject) => {
      chrome.runtime.sendMessage(message, (response) => {
        if (chrome.runtime.lastError) {
          reject(chrome.runtime.lastError);
        } else {
          resolve(response as TResponse);
        }
      });
    });
  }

  private getDefaultSettings(): UserSettings {
    return {
      defaultLanguage: 'en',
      autoTranslateEnabled: false,
      preferredProvider: 'google',
      engineMode: 'classic',
      geminiModel: DEFAULT_GEMINI_MODEL,
      openaiModel: DEFAULT_OPENAI_MODEL,
      anthropicModel: DEFAULT_ANTHROPIC_MODEL,
      saveTranslatedImages: false,
      overlaySettings: {
        mode: 'overlay',
        preserveOriginal: false,
        fontMatching: true,
        bubbleDetection: true,
        opacity: 0.9,
        fontScale: 1,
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
        saveTranslationHistory: true,
        shareUsageData: false,
        enableTelemetry: false,
        cacheTranslations: true,
        cacheDuration: 7,
      },
    } as UserSettings;
  }
}

// Initialize when DOM is ready
document.addEventListener('DOMContentLoaded', () => {
  new OptionsApp();
});
