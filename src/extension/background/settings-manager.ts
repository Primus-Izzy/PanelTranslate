import { UserSettings, RateLimitSettings, PrivacySettings, SessionSettings } from '@core/types';
import { DEFAULT_ANTHROPIC_MODEL, isRetiredAnthropicModel } from '@core/translation/anthropic';
// Typed storage reads: @types/chrome 0.3 infers an empty object type for a bare string key.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type StorageItems = Record<string, any>;

/** One day's usage counters, stored under usage_<yyyy-mm-dd>. */
export interface DailyUsage {
  translations: number;
  ocr: number;
  api_calls: number;
}

export class SettingsManager {
  private settings: UserSettings | null = null;
  private readonly STORAGE_KEY = 'paneltranslate_settings';

  async loadSettings(): Promise<UserSettings> {
    if (this.settings) {
      return this.settings;
    }

    try {
      const result = await chrome.storage.sync.get(this.STORAGE_KEY);
      const storedSettings = result[this.STORAGE_KEY] || {};

      const defaultSettings = this.getDefaultSettings();
      this.settings = {
        ...defaultSettings,
        ...(storedSettings as Partial<UserSettings>),
      } as UserSettings;
      // Shortcuts used to be saved here but never did anything (Chrome owns
      // them); drop any stored copy so it is not written back.
      delete (this.settings as unknown as Record<string, unknown>).keyboardShortcuts;

      await this.applyOneTimeMigrations();
      await this.replaceRetiredModels();

      console.log('Loaded user settings:', this.settings);
      return this.settings;
    } catch (error) {
      console.error('Failed to load settings:', error);
      this.settings = this.getDefaultSettings();
      return this.settings;
    }
  }

  async getSettings(): Promise<UserSettings> {
    if (!this.settings) {
      await this.loadSettings();
    }
    return this.settings!;
  }

  async updateSettings(partialSettings: Partial<UserSettings>): Promise<void> {
    if (!this.settings) {
      await this.loadSettings();
    }

    this.settings = {
      ...this.settings!,
      ...partialSettings,
    };

    try {
      await chrome.storage.sync.set({
        [this.STORAGE_KEY]: this.settings,
      });

      console.log('Settings updated:', partialSettings);

      // Notify other parts of the extension about settings change
      chrome.runtime.sendMessage({
        type: 'SETTINGS_CHANGED',
        payload: { settings: this.settings },
      });
    } catch (error) {
      console.error('Failed to save settings:', error);
      throw new Error('Failed to save settings');
    }
  }

  async resetSettings(): Promise<void> {
    this.settings = this.getDefaultSettings();

    try {
      await chrome.storage.sync.set({
        [this.STORAGE_KEY]: this.settings,
      });

      console.log('Settings reset to defaults');
    } catch (error) {
      console.error('Failed to reset settings:', error);
      throw new Error('Failed to reset settings');
    }
  }

  async exportSettings(): Promise<string> {
    const settings = await this.getSettings();
    return JSON.stringify(settings, null, 2);
  }

  async importSettings(settingsJson: string): Promise<void> {
    try {
      const importedSettings = JSON.parse(settingsJson) as Partial<UserSettings>;

      // Validate imported settings
      const validatedSettings = this.validateSettings(importedSettings);

      await this.updateSettings(validatedSettings);
      console.log('Settings imported successfully');
    } catch (error) {
      console.error('Failed to import settings:', error);
      throw new Error('Invalid settings format');
    }
  }

  async getSiteSettings(hostname: string): Promise<Partial<SessionSettings>> {
    const settings = await this.getSettings();
    const siteSettings = settings.siteSpecificSettings || {};
    return siteSettings[hostname] || {};
  }

  async updateSiteSettings(
    hostname: string,
    siteSettings: Partial<SessionSettings>
  ): Promise<void> {
    const settings = await this.getSettings();
    const allSiteSettings = settings.siteSpecificSettings || {};

    allSiteSettings[hostname] = {
      ...allSiteSettings[hostname],
      ...siteSettings,
    };

    await this.updateSettings({
      siteSpecificSettings: allSiteSettings,
    });
  }

  /**
   * v1.1.1 one-time migrations, guarded by a storage flag so they run once
   * per profile and user choices made afterwards stick.
   *
   * - Translation history became opt-in. Profiles still carrying the old
   *   default (true) are flipped off once; re-enabling later is permanent.
   * - The default Gemini model moved to gemini-2.5-flash. Profiles still on
   *   the old default are moved with it (an explicitly chosen other model is
   *   left alone, and retired models fall back automatically at call time).
   */
  private async applyOneTimeMigrations(): Promise<void> {
    const FLAG = 'pt_migrated_v1_1_1';
    try {
      const stored = await chrome.storage.local.get(FLAG);
      if (stored[FLAG] || !this.settings) {
        return;
      }

      let changed = false;

      if (this.settings.privacySettings?.saveTranslationHistory) {
        this.settings.privacySettings = {
          ...this.settings.privacySettings,
          saveTranslationHistory: false,
        };
        changed = true;
      }

      if (this.settings.geminiModel === 'gemini-2.0-flash') {
        this.settings.geminiModel = 'gemini-2.5-flash';
        changed = true;
      }

      if (changed) {
        await chrome.storage.sync.set({ [this.STORAGE_KEY]: this.settings });
      }
      await chrome.storage.local.set({ [FLAG]: true });
    } catch (error) {
      console.warn('One-time settings migration skipped:', error);
    }
  }

  /**
   * The Claude API retires model IDs on a schedule, and a saved retired one
   * (the old default, claude-sonnet-4-5, was saved for everyone) would 404 on
   * every request. Unlike the one-time migrations this runs on every load, so
   * it also catches IDs that retire later.
   */
  private async replaceRetiredModels(): Promise<void> {
    if (!this.settings?.anthropicModel || !isRetiredAnthropicModel(this.settings.anthropicModel)) {
      return;
    }
    this.settings.anthropicModel = DEFAULT_ANTHROPIC_MODEL;
    try {
      await chrome.storage.sync.set({ [this.STORAGE_KEY]: this.settings });
    } catch (error) {
      console.warn('Could not save the updated Claude model:', error);
    }
  }

  private getDefaultSettings(): UserSettings {
    const defaultRateLimits: RateLimitSettings = {
      dailyLimit: 100,
      monthlyLimit: 3000,
      requestsPerMinute: 10,
      charactersPerDay: 50000,
    };

    const defaultPrivacySettings: PrivacySettings = {
      // Off by default: nothing is recorded unless the user opts in.
      saveTranslationHistory: false,
      shareUsageData: false,
      enableTelemetry: false,
      cacheTranslations: true,
    };

    return {
      defaultLanguage: 'en',
      preferredProvider: 'google',
      engineMode: 'classic',
      geminiModel: 'gemini-2.5-flash',
      openaiModel: 'gpt-4o-mini',
      anthropicModel: DEFAULT_ANTHROPIC_MODEL,
      saveTranslatedImages: false,
      overlaySettings: {
        mode: 'overlay',
        fontMatching: true,
        opacity: 0.9,
        backgroundColor: '#ffffff',
        textColor: '#000000',
        fontScale: 1,
      },
      rateLimits: defaultRateLimits,
      privacySettings: defaultPrivacySettings,
      autoTranslateSites: [],
      siteSpecificSettings: {},
      performance: {
        session: {
          ocrAccuracy: 0,
          translationTime: 0,
          renderingTime: 0,
          totalProcessingTime: 0,
          memoryUsage: 0,
          cacheHitRate: 0,
        },
        overall: {
          ocrAccuracy: 0,
          translationTime: 0,
          renderingTime: 0,
          totalProcessingTime: 0,
          memoryUsage: 0,
          cacheHitRate: 0,
        },
        lastUpdated: new Date(),
      },
    };
  }

  private validateSettings(settings: Partial<UserSettings>): Partial<UserSettings> {
    const validated: Partial<UserSettings> = {};

    // Validate language
    if (settings.defaultLanguage && typeof settings.defaultLanguage === 'string') {
      validated.defaultLanguage = settings.defaultLanguage;
    }

    // Validate boolean settings
    if (typeof settings.saveTranslatedImages === 'boolean') {
      validated.saveTranslatedImages = settings.saveTranslatedImages;
    }

    // Validate the engine and the models
    if (settings.engineMode === 'classic' || settings.engineMode === 'ai') {
      validated.engineMode = settings.engineMode;
    }
    for (const key of ['geminiModel', 'openaiModel', 'anthropicModel'] as const) {
      const model = settings[key];
      if (typeof model === 'string' && model.trim()) {
        validated[key] = model.trim();
      }
    }

    // Validate provider (every provider the popup and Settings offer, plus two older values)
    if (
      settings.preferredProvider &&
      ['google', 'deepl', 'gemini', 'openai', 'anthropic', 'custom_llm', 'offline'].includes(
        settings.preferredProvider
      )
    ) {
      validated.preferredProvider = settings.preferredProvider;
    }

    // Validate overlay settings
    if (settings.overlaySettings && typeof settings.overlaySettings === 'object') {
      validated.overlaySettings = {
        ...this.getDefaultSettings().overlaySettings,
        ...settings.overlaySettings,
      };
    }

    // Validate rate limits
    if (settings.rateLimits && typeof settings.rateLimits === 'object') {
      // 0 means "no limit" for the two enforced limits, so only a missing value
      // falls back to the default.
      const limitOrDefault = (value: unknown, fallback: number): number =>
        value === undefined || value === null
          ? fallback
          : Math.max(0, Math.floor(Number(value)) || 0);
      validated.rateLimits = {
        dailyLimit: limitOrDefault(settings.rateLimits.dailyLimit, 100),
        monthlyLimit: Math.max(0, settings.rateLimits.monthlyLimit || 3000),
        requestsPerMinute: limitOrDefault(settings.rateLimits.requestsPerMinute, 10),
        charactersPerDay: Math.max(0, settings.rateLimits.charactersPerDay || 50000),
      };
    }

    // Validate privacy settings
    if (settings.privacySettings && typeof settings.privacySettings === 'object') {
      validated.privacySettings = {
        saveTranslationHistory: Boolean(settings.privacySettings.saveTranslationHistory),
        shareUsageData: Boolean(settings.privacySettings.shareUsageData),
        enableTelemetry: Boolean(settings.privacySettings.enableTelemetry),
        cacheTranslations: Boolean(settings.privacySettings.cacheTranslations ?? true),
      };
    }

    // Validate auto-translate sites
    if (Array.isArray(settings.autoTranslateSites)) {
      validated.autoTranslateSites = settings.autoTranslateSites.filter(
        (site) => typeof site === 'string' && site.length > 0
      );
    }

    return validated;
  }

  async migrateSettings(oldVersion: string, newVersion: string): Promise<void> {
    console.log(`Migrating settings from ${oldVersion} to ${newVersion}`);

    const settings = await this.getSettings();

    // Add migration logic here for future versions
    if (oldVersion < '1.0.0') {
      // Example migration: add new default settings
      if (!settings.performance) {
        settings.performance = {
          session: {
            ocrAccuracy: 0,
            translationTime: 0,
            renderingTime: 0,
            totalProcessingTime: 0,
            memoryUsage: 0,
            cacheHitRate: 0,
          },
          overall: {
            ocrAccuracy: 0,
            translationTime: 0,
            renderingTime: 0,
            totalProcessingTime: 0,
            memoryUsage: 0,
            cacheHitRate: 0,
          },
          lastUpdated: new Date(),
        };
      }
    }

    await this.updateSettings(settings);
    console.log('Settings migration completed');
  }

  // Usage tracking
  private usageWrites: Promise<void> = Promise.resolve();

  /** Adds one to today's counter. Calls run one after another so simultaneous increments are not lost. */
  incrementUsageCounter(type: 'translation' | 'ocr' | 'api_call'): Promise<void> {
    const run = this.usageWrites.then(() => this.writeUsageIncrement(type));
    this.usageWrites = run.catch(() => undefined);
    return run;
  }

  private async writeUsageIncrement(type: 'translation' | 'ocr' | 'api_call'): Promise<void> {
    const today = new Date().toISOString().split('T')[0];
    const usageKey = `usage_${today}`;

    try {
      const result = await chrome.storage.local.get(usageKey);
      const usage = {
        translations: 0,
        ocr: 0,
        api_calls: 0,
        ...(result[usageKey] || {}),
      };

      const usageKeyMap: Record<typeof type, 'translations' | 'ocr' | 'api_calls'> = {
        translation: 'translations',
        ocr: 'ocr',
        api_call: 'api_calls',
      };

      const metricKey = usageKeyMap[type];
      usage[metricKey] = (Number(usage[metricKey]) || 0) + 1;

      await chrome.storage.local.set({ [usageKey]: usage });
    } catch (error) {
      console.error('Failed to update usage counter:', error);
    }
  }

  async getUsageStats(): Promise<DailyUsage> {
    const today = new Date().toISOString().split('T')[0];
    const usageKey = `usage_${today}`;

    try {
      const result = await chrome.storage.local.get<StorageItems>(usageKey);
      return result[usageKey] || { translations: 0, ocr: 0, api_calls: 0 };
    } catch (error) {
      console.error('Failed to get usage stats:', error);
      return { translations: 0, ocr: 0, api_calls: 0 };
    }
  }

  async clearUsageHistory(): Promise<void> {
    try {
      const allKeys = await chrome.storage.local.get();
      const usageKeys = Object.keys(allKeys).filter((key) => key.startsWith('usage_'));

      await chrome.storage.local.remove(usageKeys);
      console.log(`Cleared ${usageKeys.length} usage history entries`);
    } catch (error) {
      console.error('Failed to clear usage history:', error);
    }
  }
}
