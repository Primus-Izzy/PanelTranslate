import {
  ExtensionMessage,
  TranslateImageMessage,
  TranslationCompleteMessage,
  SettingsUpdateMessage,
  ErrorMessage,
  UserSettings,
  TranslationProvider,
  ApiKeysSaveMessage,
  ApiKeyTestMessage,
  TranslateTextsMessage,
  ImageSource,
  OcrRegionResult,
  TextRegion,
  Translation,
  TranslationOptions,
  HistoryEntry,
  EngineMode,
  UsageSummary,
  LIMIT_REACHED_CODE,
} from '@core/types';
import { isoToTesseractLanguages, isBundledLanguageSet } from '@core/ocr/languages';
import { createTranslationEngine, GoogleTranslateProvider, DeepLProvider } from '@core/translation';
import {
  GeminiProvider,
  PassthroughProvider,
  translateImageWithGemini,
  checkGeminiKey,
  DEFAULT_GEMINI_MODEL,
} from '@core/translation/gemini';
import {
  OpenAIProvider,
  translateImageWithOpenAI,
  checkOpenAIKey,
  DEFAULT_OPENAI_MODEL,
} from '@core/translation/openai';
import {
  AnthropicProvider,
  translateImageWithAnthropic,
  checkAnthropicKey,
  DEFAULT_ANTHROPIC_MODEL,
} from '@core/translation/anthropic';
import type { VisionResult } from '@core/translation/vision';
import { snapRegionsToBubbles } from '@core/translation/bubble-snap';
import { addHistoryEntry, getHistory, clearHistory } from '@core/history';
import { initializeAnalytics, trackEvent, trackError } from '@core/analytics';
import { initializeErrorReporter, reportError } from '@core/error-reporting/error-reporter';
import { payloadRecord, isImageSource } from '@core/message-payload';
import { MessageRouter } from './message-router';
import { SessionManager } from './session-manager';
import { SettingsManager } from './settings-manager';
import { ContextMenuManager } from './context-menu-manager';
import { UsageLimiter, LimitReachedError } from './usage-limiter';

type ProviderKey = 'google' | 'deepl' | 'gemini' | 'openai' | 'anthropic';

/** Every provider that accepts a key, in the order the settings page lists them. */
const PROVIDER_KEYS: ProviderKey[] = ['google', 'deepl', 'gemini', 'openai', 'anthropic'];

/** Providers that can read an image directly, so AI mode can use them. */
const VISION_PROVIDERS: ProviderKey[] = ['gemini', 'openai', 'anthropic'];

/** Reserved session-rule id range for the temporary Referer rules. */
const REFERER_RULE_ID_BASE = 940_000;
const REFERER_RULE_ID_SPAN = 1000;

class BackgroundService {
  private messageRouter: MessageRouter;
  private sessionManager: SessionManager;
  private settingsManager: SettingsManager;
  private contextMenuManager: ContextMenuManager;
  private translationEngine = createTranslationEngine();
  private usageLimiter = new UsageLimiter();
  private initializePromise: Promise<void> | null = null;

  constructor() {
    this.messageRouter = new MessageRouter();
    this.sessionManager = new SessionManager();
    this.settingsManager = new SettingsManager();
    this.contextMenuManager = new ContextMenuManager();

    this.setupMessageHandlers();
    this.setupContextMenus();
    this.setupKeyboardShortcuts();
  }

  /**
   * MV3 service workers are killed and restarted constantly. Everything the
   * worker needs is re-derived from storage here, and every message waits on
   * this before running, so a cold worker behaves exactly like a warm one.
   */
  ensureInitialized(): Promise<void> {
    if (!this.initializePromise) {
      this.initializePromise = this.initialize().catch((error) => {
        this.initializePromise = null;
        throw error;
      });
    }
    return this.initializePromise;
  }

  private async initialize(): Promise<void> {
    const settings = await this.settingsManager.loadSettings();

    await this.applyPrivacySettings(settings);
    trackEvent('extension_startup', 'performance', 'initialize');

    await this.clearStaleRefererRules();
    await this.seedPersonalKeys();
    await this.setupTranslationProviders();
    await this.contextMenuManager.install();

    console.log('PanelTranslate background service initialized');
  }

  /**
   * Apply the Privacy & Data settings, at startup and again whenever they
   * change. Switching something off also deletes what it kept.
   */
  private async applyPrivacySettings({ privacySettings }: UserSettings): Promise<void> {
    const keepStatistics = privacySettings.enableTelemetry ?? false;
    const keepErrors = privacySettings.shareUsageData ?? false;

    this.translationEngine.setCacheEnabled(privacySettings.cacheTranslations !== false);
    initializeAnalytics({
      enabled: keepStatistics,
      collectPerformanceMetrics: true,
      collectErrorReports: keepErrors,
    });
    initializeErrorReporter({
      enabled: true,
      autoReport: keepErrors,
      includeUserData: false,
      includeSystemInfo: true,
    });

    const unwanted = [
      ...(keepStatistics ? [] : ['paneltranslate_analytics']),
      ...(keepErrors ? [] : ['error_reports']),
    ];
    if (unwanted.length > 0) {
      await chrome.storage.local.remove(unwanted);
    }
  }

  private setupMessageHandlers(): void {
    this.messageRouter.register('TRANSLATE_IMAGE', this.handleTranslateImage.bind(this));
    this.messageRouter.register('TRANSLATE_TEXTS', this.handleTranslateTexts.bind(this));
    this.messageRouter.register('SETTINGS_UPDATE', this.handleSettingsUpdate.bind(this));
    this.messageRouter.register('GET_SETTINGS', this.handleGetSettings.bind(this));
    this.messageRouter.register('SESSION_START', this.handleSessionStart.bind(this));
    this.messageRouter.register('SESSION_END', this.handleSessionEnd.bind(this));
    this.messageRouter.register('GET_USAGE_STATS', this.handleGetUsageStats.bind(this));
    this.messageRouter.register('CHECK_RATE_LIMIT', this.handleCheckRateLimit.bind(this));
    this.messageRouter.register('CLEAR_CACHE', this.handleClearCache.bind(this));
    this.messageRouter.register('RESET_SETTINGS', this.handleResetSettings.bind(this));
    this.messageRouter.register('IMPORT_SETTINGS', this.handleImportSettings.bind(this));
    this.messageRouter.register('GET_API_KEYS', this.handleGetApiKeys.bind(this));
    this.messageRouter.register('SAVE_API_KEYS', this.handleSaveApiKeys.bind(this));
    this.messageRouter.register('TEST_API_KEY', this.handleTestApiKey.bind(this));
    this.messageRouter.register('GET_HISTORY', this.handleGetHistory.bind(this));
    this.messageRouter.register('CLEAR_HISTORY', this.handleClearHistory.bind(this));
    this.messageRouter.register('SAVE_TRANSLATED_IMAGE', this.handleSaveTranslatedImage.bind(this));
    this.messageRouter.register(
      'GET_SITE_AUTO_TRANSLATE_STATUS',
      this.handleGetSiteAutoTranslateStatus.bind(this)
    );
    this.messageRouter.register('CONTENT_SCRIPT_READY', () => ({ acknowledged: true }));

    chrome.runtime.onMessage.addListener((message: ExtensionMessage, sender, sendResponse) => {
      // OFFSCREEN_* messages are for the offscreen document's listener; if the
      // background answered them too, its reply could race and clobber the
      // offscreen response (first sendResponse wins across listeners).
      if (message.type.startsWith('OFFSCREEN_')) {
        return false;
      }

      this.ensureInitialized()
        .then(() => this.messageRouter.route(message, sender, sendResponse))
        .catch((error) => {
          console.error('Message handling failed during init:', error);
          sendResponse({ error: error instanceof Error ? error.message : 'Initialization failed' });
        });
      return true; // respond asynchronously
    });
  }

  /**
   * Declare the menu, do not build it. Creating menu items here ran on every
   * worker start, and because menus outlive the worker that meant a duplicate
   * id error on every restart after the first. install() does the creating.
   */
  private setupContextMenus(): void {
    this.contextMenuManager.register({
      id: 'translate-image',
      title: 'Translate with PanelTranslate',
      contexts: ['image'],
      onclick: this.handleContextMenuTranslate.bind(this),
    });

    this.contextMenuManager.register({
      id: 'auto-translate-site',
      title: 'Enable auto-translate for this site',
      contexts: ['page'],
      onclick: this.handleAutoTranslateSite.bind(this),
    });
  }

  private setupKeyboardShortcuts(): void {
    chrome.commands.onCommand.addListener((command) => {
      switch (command) {
        case 'toggle-auto-translate':
          this.handleToggleAutoTranslate();
          break;
        case 'translate-current-image':
          this.handleTranslateCurrentImage();
          break;
        case 'show-hide-original':
          this.handleShowHideOriginal();
          break;
      }
    });
  }

  // ---------------------------------------------------------------- providers

  private async setupTranslationProviders(): Promise<void> {
    this.translationEngine.clearProviders();
    this.translationEngine.clearCache();

    const [googleApiKey, deeplApiKey, geminiApiKey, openaiApiKey, anthropicApiKey, flags] =
      await Promise.all([
        this.getApiKey('google'),
        this.getApiKey('deepl'),
        this.getApiKey('gemini'),
        this.getApiKey('openai'),
        this.getApiKey('anthropic'),
        chrome.storage.local.get(['pt_test_mode', 'pt_google_endpoint']),
      ]);

    const settings = await this.settingsManager.getSettings();
    const availableProviders: TranslationProvider[] = [];

    if (flags.pt_test_mode) {
      // Test mode is exclusive: real providers (including keys seeded by a
      // personal build) must never answer, or automated runs lose determinism.
      this.translationEngine.addProvider('test', new PassthroughProvider());
      this.translationEngine.setProvider('test');
      console.warn('PanelTranslate test mode active: translations are passthrough.');
      return;
    }

    if (googleApiKey) {
      const endpointOverride =
        typeof flags.pt_google_endpoint === 'string' && flags.pt_google_endpoint
          ? flags.pt_google_endpoint
          : undefined;
      this.translationEngine.addProvider(
        'google',
        new GoogleTranslateProvider(googleApiKey, endpointOverride)
      );
      availableProviders.push('google');
    }

    if (deeplApiKey) {
      const isProKey = !deeplApiKey.endsWith(':fx');
      this.translationEngine.addProvider('deepl', new DeepLProvider(deeplApiKey, isProKey));
      availableProviders.push('deepl');
    }

    if (geminiApiKey) {
      this.translationEngine.addProvider(
        'gemini',
        new GeminiProvider(geminiApiKey, settings.geminiModel || DEFAULT_GEMINI_MODEL)
      );
      availableProviders.push('gemini');
    }

    if (openaiApiKey) {
      this.translationEngine.addProvider(
        'openai',
        new OpenAIProvider(openaiApiKey, settings.openaiModel || DEFAULT_OPENAI_MODEL)
      );
      availableProviders.push('openai');
    }

    if (anthropicApiKey) {
      this.translationEngine.addProvider(
        'anthropic',
        new AnthropicProvider(anthropicApiKey, settings.anthropicModel || DEFAULT_ANTHROPIC_MODEL)
      );
      availableProviders.push('anthropic');
    }

    if (availableProviders.length > 0) {
      const preferredProvider = availableProviders.includes(settings.preferredProvider)
        ? settings.preferredProvider
        : availableProviders[0];

      this.translationEngine.setProvider(preferredProvider);

      if (preferredProvider !== settings.preferredProvider) {
        await this.settingsManager.updateSettings({ preferredProvider });
      }
    } else {
      console.warn('No translation providers configured. Add an API key in Settings.');
    }
  }

  /**
   * Personal builds (scripts/build-personal.js) embed the owner's API keys at
   * compile time; on first run they are copied into chrome.storage.local
   * exactly once, and only where no key is already stored. Store builds
   * compile with __PT_SEEDED_KEYS__ === null, so this is a no-op there and
   * published zips stay strictly bring-your-own-key.
   */
  private async seedPersonalKeys(): Promise<void> {
    if (typeof __PT_SEEDED_KEYS__ === 'undefined' || !__PT_SEEDED_KEYS__) {
      return;
    }

    try {
      const flag = await chrome.storage.local.get('pt_personal_keys_seeded');
      if (flag.pt_personal_keys_seeded) {
        return;
      }

      const seeded = __PT_SEEDED_KEYS__;
      const applied: string[] = [];
      for (const provider of PROVIDER_KEYS) {
        const value = seeded[provider];
        if (typeof value === 'string' && value.trim() && !(await this.getApiKey(provider))) {
          await this.setApiKey(provider, value);
          applied.push(provider);
        }
      }

      await chrome.storage.local.set({ pt_personal_keys_seeded: true });
      if (applied.length > 0) {
        console.log(`PanelTranslate personal build: seeded ${applied.join(', ')} key(s).`);
      }
    } catch (error) {
      console.warn('Personal key seeding skipped:', error);
    }
  }

  /**
   * Which vision provider AI mode should use. The preferred provider wins when
   * it can read images and has a key; otherwise the first one with a key does.
   * When that provider fails, the image is not sent to another one.
   */
  private async resolveVisionProvider(
    preferred: TranslationProvider
  ): Promise<{ provider: ProviderKey; apiKey: string } | null> {
    const order = VISION_PROVIDERS.includes(preferred as ProviderKey)
      ? [preferred as ProviderKey, ...VISION_PROVIDERS.filter((p) => p !== preferred)]
      : VISION_PROVIDERS;

    for (const provider of order) {
      const apiKey = await this.getApiKey(provider);
      if (apiKey) {
        return { provider, apiKey };
      }
    }
    return null;
  }

  private async getApiKey(provider: ProviderKey): Promise<string | null> {
    const result = await chrome.storage.local.get(`${provider}_api_key`);
    const value = result[`${provider}_api_key`];
    if (typeof value !== 'string') {
      return null;
    }
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : null;
  }

  private async setApiKey(provider: ProviderKey, value: string | null | undefined): Promise<void> {
    const storageKey = `${provider}_api_key`;
    if (!value || value.trim().length === 0) {
      await chrome.storage.local.remove(storageKey);
      return;
    }
    await chrome.storage.local.set({ [storageKey]: value.trim() });
  }

  /**
   * Driven off PROVIDER_KEYS rather than a hand-written list. The list version
   * silently omitted openai and anthropic when they were added, so the settings
   * page reported saved Claude and OpenAI keys as "not set".
   */
  /**
   * The settings page has always sent RESET_SETTINGS and IMPORT_SETTINGS, and
   * nothing registered a handler for either. The router answered "Unknown
   * message type", the page ignored the response and reported success, so both
   * buttons claimed to work while changing nothing. SettingsManager already
   * implemented the operations; only the wiring was missing.
   */
  private async handleResetSettings(): Promise<{ success: true }> {
    await this.settingsManager.resetSettings();
    await this.applyPrivacySettings(await this.settingsManager.getSettings());
    // Keys and provider choice may have changed, so rebuild the engine.
    await this.setupTranslationProviders();
    await this.tellOpenPages();
    return { success: true };
  }

  private async handleImportSettings(message: ExtensionMessage): Promise<{ success: true }> {
    const payload = message.payload as { settingsJson?: string } | undefined;
    const settingsJson = payload?.settingsJson;

    if (typeof settingsJson !== 'string' || !settingsJson.trim()) {
      throw new Error('No settings data was provided to import.');
    }

    await this.settingsManager.importSettings(settingsJson);
    await this.applyPrivacySettings(await this.settingsManager.getSettings());
    await this.setupTranslationProviders();
    await this.tellOpenPages();
    return { success: true };
  }

  private async handleGetApiKeys(): Promise<Record<ProviderKey, string>> {
    const values = await Promise.all(PROVIDER_KEYS.map((provider) => this.getApiKey(provider)));

    return PROVIDER_KEYS.reduce(
      (keys, provider, index) => {
        keys[provider] = values[index] ?? '';
        return keys;
      },
      {} as Record<ProviderKey, string>
    );
  }

  private async handleSaveApiKeys(
    message: ExtensionMessage
  ): Promise<{ success: boolean; updatedProviders: string[] }> {
    const payload = (message as ApiKeysSaveMessage).payload || {};
    const updatedProviders: string[] = [];

    for (const provider of PROVIDER_KEYS) {
      if (Object.prototype.hasOwnProperty.call(payload, provider)) {
        await this.setApiKey(provider, payload[provider] ?? null);
        updatedProviders.push(provider);
      }
    }

    await this.setupTranslationProviders();
    return { success: true, updatedProviders };
  }

  private async handleTestApiKey(
    message: ExtensionMessage
  ): Promise<{ success: boolean; error?: string; detail?: string; usedOverride?: boolean }> {
    const payload = (message as ApiKeyTestMessage).payload;
    const provider = payload?.provider;

    if (!provider || !PROVIDER_KEYS.includes(provider as ProviderKey)) {
      return { success: false, error: 'Unknown provider' };
    }

    // An unsaved value typed into the options field wins over the stored key,
    // so "Test" checks what the user is looking at, not what they saved last.
    const override = typeof payload?.keyOverride === 'string' ? payload.keyOverride.trim() : '';
    const usedOverride = override.length > 0;
    const apiKey = override || (await this.getApiKey(provider));
    if (!apiKey) {
      return {
        success: false,
        error: 'No key to test. Paste a key in the field above or save one first.',
      };
    }

    try {
      const settings = await this.settingsManager.getSettings();

      // The three vision providers all answer with a model list, so a failed
      // test can report the provider's own words and name the model that will
      // actually be used rather than the one that was asked for.
      if (VISION_PROVIDERS.includes(provider as ProviderKey)) {
        const savedModel =
          provider === 'gemini'
            ? settings.geminiModel || DEFAULT_GEMINI_MODEL
            : provider === 'openai'
              ? settings.openaiModel || DEFAULT_OPENAI_MODEL
              : settings.anthropicModel || DEFAULT_ANTHROPIC_MODEL;
        // Same rule as the key: check the model in the field, saved or not.
        const typedModel =
          typeof payload.modelOverride === 'string' ? payload.modelOverride.trim() : '';
        const preferredModel = typedModel || savedModel;

        const check =
          provider === 'gemini'
            ? await checkGeminiKey(apiKey, preferredModel)
            : provider === 'openai'
              ? await checkOpenAIKey(apiKey, preferredModel)
              : await checkAnthropicKey(apiKey, preferredModel);

        if (!check.ok) {
          return { success: false, error: check.error ?? 'Key rejected', usedOverride };
        }
        const detail = check.resolvedModel
          ? check.resolvedModel === preferredModel
            ? `Model ${preferredModel} is available`
            : `Model ${preferredModel} is not available to this key, so ${check.resolvedModel} is used instead`
          : check.modelCount
            ? `Neither model ${preferredModel} nor its replacements are available to this key`
            : `The list of models could not be read, so model ${preferredModel} was not checked`;
        return { success: true, detail, usedOverride };
      }

      const instance =
        provider === 'google'
          ? new GoogleTranslateProvider(apiKey)
          : new DeepLProvider(apiKey, !apiKey.endsWith(':fx'));

      const available = await instance.isAvailable();
      if (!available) {
        return {
          success: false,
          error:
            'Provider rejected the key or is unreachable. Check the key and any restrictions set on it.',
          usedOverride,
        };
      }
      return { success: true, usedOverride };
    } catch (error) {
      const messageText = error instanceof Error ? error.message : 'Unknown error';
      trackError(error instanceof Error ? error : new Error(messageText), 'api_key_test', {
        provider,
      });
      await reportError(
        error instanceof Error ? error : new Error(messageText),
        'background',
        'api_key_test'
      );
      return { success: false, error: messageText, usedOverride };
    }
  }

  // ---------------------------------------------------------------- offscreen

  private offscreenReady: Promise<void> | null = null;

  /**
   * Create the offscreen document exactly once (concurrent callers share one
   * promise) and wait until its message listener actually answers a ping.
   * Auto-translate fires several requests at once; without the ping, the
   * second request can race the document's script load and get
   * "Receiving end does not exist".
   */
  private ensureOffscreenDocument(): Promise<void> {
    if (!this.offscreenReady) {
      this.offscreenReady = this.createAndAwaitOffscreen().catch((error) => {
        this.offscreenReady = null;
        throw error;
      });
    }
    return this.offscreenReady;
  }

  private async createAndAwaitOffscreen(): Promise<void> {
    let exists = false;
    if (chrome.offscreen.hasDocument) {
      exists = await chrome.offscreen.hasDocument();
    }

    if (!exists) {
      try {
        await chrome.offscreen.createDocument({
          url: 'offscreen.html',
          reasons: ['BLOBS' as chrome.offscreen.Reason],
          justification:
            'Decode manga page images and run Tesseract OCR in a web worker, which service workers cannot host.',
        });
      } catch (error) {
        const text = error instanceof Error ? error.message : '';
        if (!text.includes('single offscreen')) {
          throw error;
        }
      }
    }

    // Wait for the document's listener to come up.
    for (let attempt = 0; attempt < 40; attempt++) {
      try {
        const reply = (await chrome.runtime.sendMessage({ type: 'OFFSCREEN_PING' })) as
          { pong?: boolean } | undefined;
        if (reply?.pong) return;
      } catch {
        // listener not up yet
      }
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    throw new Error('Offscreen OCR document did not become ready');
  }

  /**
   * Runs a fetch-dependent task with a temporary declarativeNetRequest rule
   * that sets the Referer header to the page the image came from. Cross-origin
   * hotlink-protected images cannot be canvas-captured (tainted) and 403 a
   * refererless fetch, so this is the only way to read them. The rule is
   * scoped to the image's host and removed immediately afterwards.
   */
  /**
   * Drop Referer rules left behind by a worker that was killed mid-fetch.
   *
   * withRefererRule removes its rule in a finally, but MV3 terminates workers
   * without running one, and session rules outlive the worker. A rule left
   * armed would keep rewriting the Referer on requests to that host for the
   * rest of the browser session. Every rule this class installs sits in a
   * reserved id range, so anything found there at startup is a leftover.
   */
  private async clearStaleRefererRules(): Promise<void> {
    if (!chrome.declarativeNetRequest?.getSessionRules) return;

    try {
      const existing = await chrome.declarativeNetRequest.getSessionRules();
      const stale = existing
        .map((rule) => rule.id)
        .filter(
          (id) => id >= REFERER_RULE_ID_BASE && id < REFERER_RULE_ID_BASE + REFERER_RULE_ID_SPAN
        );

      if (stale.length > 0) {
        await chrome.declarativeNetRequest.updateSessionRules({ removeRuleIds: stale });
        console.warn(`Cleared ${stale.length} stale Referer rule(s) from a previous worker.`);
      }
    } catch (error) {
      console.warn('Could not sweep stale Referer rules:', error);
    }
  }

  private async withRefererRule<T>(
    imageUrl: string | undefined,
    pageUrl: string | undefined,
    task: () => Promise<T>
  ): Promise<T> {
    if (!imageUrl || !pageUrl || !chrome.declarativeNetRequest) {
      return task();
    }

    let domain: string;
    let referer: string;
    try {
      domain = new URL(imageUrl).hostname;
      // Origin only. Clearing just the hash left the path and query string in
      // place, so the reader's full page URL went to the image host: more than
      // Chrome sends itself under strict-origin-when-cross-origin. Hotlink
      // protection checks the referring site, not the path.
      referer = new URL(pageUrl).origin;
    } catch {
      return task();
    }

    const ruleId = REFERER_RULE_ID_BASE + (this.refererRuleCounter++ % REFERER_RULE_ID_SPAN);
    try {
      await chrome.declarativeNetRequest.updateSessionRules({
        removeRuleIds: [ruleId],
        addRules: [
          {
            id: ruleId,
            priority: 1,
            action: {
              type: chrome.declarativeNetRequest.RuleActionType.MODIFY_HEADERS,
              requestHeaders: [
                {
                  header: 'referer',
                  operation: chrome.declarativeNetRequest.HeaderOperation.SET,
                  value: referer,
                },
              ],
            },
            condition: {
              requestDomains: [domain],
              resourceTypes: [chrome.declarativeNetRequest.ResourceType.XMLHTTPREQUEST],
            },
          },
        ],
      });
    } catch (error) {
      console.warn('Referer rule could not be installed:', error);
      return task();
    }

    try {
      return await task();
    } finally {
      chrome.declarativeNetRequest
        .updateSessionRules({ removeRuleIds: [ruleId] })
        .catch(() => undefined);
    }
  }

  private refererRuleCounter = 0;

  private async runOffscreenOcr(
    source: ImageSource,
    sourceLanguage: string | undefined,
    pageUrl?: string
  ): Promise<OcrRegionResult> {
    await this.ensureOffscreenDocument();

    // Offscreen documents cannot read chrome.storage; resolve overrides here.
    const overrides = await chrome.storage.local.get(['pt_lang_path', 'pt_ocr_languages']);
    const languages =
      typeof overrides.pt_ocr_languages === 'string' && overrides.pt_ocr_languages
        ? overrides.pt_ocr_languages
        : isoToTesseractLanguages(sourceLanguage);
    // Personal builds carry traineddata inside the extension: when it covers
    // the requested languages, OCR needs no network at all. The engine still
    // walks the remote fallback chain if anything goes wrong.
    const langPath =
      typeof overrides.pt_lang_path === 'string' && overrides.pt_lang_path
        ? overrides.pt_lang_path
        : isBundledLanguageSet(languages)
          ? chrome.runtime.getURL('tessdata')
          : undefined;

    const response = (await this.withRefererRule(
      source.kind === 'url' ? source.url : undefined,
      pageUrl,
      () =>
        chrome.runtime.sendMessage({
          type: 'OFFSCREEN_OCR',
          payload: {
            source,
            languages,
            minConfidence: 0.6,
            langPath,
          },
        })
    )) as { success: boolean; result?: OcrRegionResult; error?: string };

    if (!response?.success || !response.result) {
      throw new Error(response?.error || 'OCR failed');
    }
    return response.result;
  }

  // ---------------------------------------------------------------- pipeline

  private async handleTranslateImage(
    message: ExtensionMessage,
    sender: chrome.runtime.MessageSender
  ): Promise<{ accepted: boolean; imageId: string }> {
    const { payload } = message as TranslateImageMessage;

    // Run the pipeline without blocking the ack; completion is pushed to the caller.
    void this.processTranslateImage(payload, sender).catch(() => undefined);

    return { accepted: true, imageId: payload.imageId };
  }

  private async processTranslateImage(
    payload: TranslateImageMessage['payload'],
    sender: chrome.runtime.MessageSender
  ): Promise<void> {
    const { imageId, source, naturalWidth, naturalHeight, options } = payload;
    const settings = await this.settingsManager.getSettings();
    const engineMode: EngineMode = settings.engineMode === 'ai' ? 'ai' : 'classic';
    const targetLanguage = options.targetLanguage || settings.defaultLanguage || 'en';
    const sourceLanguage = options.sourceLanguage || 'auto';
    const reservation: { current?: { release: () => void } } = {};
    // Called right before the provider call (Classic translation or AI vision).
    const reserveProviderCall = async (): Promise<void> => {
      reservation.current = await this.reserveProviderCall();
    };

    try {
      let regions: TextRegion[];
      let translations: Translation[];
      let providerUsed: TranslationProvider;

      const pageUrl = sender.tab?.url ?? sender.url;

      if (engineMode === 'ai') {
        const result = await this.withRefererRule(
          source.kind === 'url' ? source.url : undefined,
          pageUrl,
          () =>
            this.translateWithAi(
              source,
              sourceLanguage,
              targetLanguage,
              naturalWidth,
              naturalHeight,
              reserveProviderCall
            )
        );
        regions = result.regions;
        translations = result.translations;
        providerUsed = translations[0]?.provider ?? 'gemini';
      } else {
        // Say so before downloading language data and reading the whole image.
        if (this.translationEngine.listProviders().length === 0) {
          throw new Error('No translation providers configured. Add an API key in Settings.');
        }

        const ocr = await this.runOffscreenOcr(source, sourceLanguage, pageUrl);
        if (ocr.regions.length === 0) {
          throw new Error('No text detected in image');
        }

        const texts = ocr.regions.map((region) => region.text);
        await reserveProviderCall();
        const batch = await this.translateTexts(texts, sourceLanguage, targetLanguage, options);

        // A failed item carries the original text back as its "translation".
        // Rendering it would paint the source language over itself, so drop it.
        const kept = batch
          .map((translation, index) => ({ translation, region: ocr.regions[index] }))
          .filter((pair) => pair.region && !pair.translation.failed);

        translations = kept.map((pair) => pair.translation);
        regions = kept.map((pair) => pair.region);
        providerUsed = translations[0]?.provider ?? settings.preferredProvider;
      }

      if (regions.length === 0) {
        throw new Error('No text detected in image');
      }

      const response: TranslationCompleteMessage = {
        type: 'TRANSLATION_COMPLETE',
        payload: {
          sessionId: sender.tab?.id ? this.sessionManager.getActiveSessionId(sender.tab.id) : '',
          imageId,
          translations,
          regions,
        },
        tabId: sender.tab?.id,
      };

      await this.deliverToRequester(sender, response);
      this.sessionManager.recordTranslations(sender.tab?.id ?? 0, translations.length);
      await this.settingsManager.incrementUsageCounter('translation');
      reservation.current?.release();
      trackEvent('image_translated', 'translation', engineMode, { value: translations.length });

      if (settings.privacySettings.saveTranslationHistory) {
        const entry: HistoryEntry = {
          id: imageId,
          time: Date.now(),
          pageUrl: sender.tab?.url ?? sender.url ?? 'local',
          imageUrl: source.kind === 'url' ? source.url : 'local file',
          sourceLanguage,
          targetLanguage,
          provider: providerUsed,
          engineMode,
          pairs: translations.slice(0, 20).map((t) => ({
            original: t.originalText,
            translated: t.translatedText,
          })),
        };
        await addHistoryEntry(entry);
      }

      // No OS notification here: the on-page ✓ toast is the feedback channel.
      // System notification popups for routine translations were pure noise.

      // Optional: auto-save the composed result to Downloads/PanelTranslate.
      if (settings.saveTranslatedImages) {
        void this.composeAndDownload(source, regions, translations, sender.tab?.url ?? sender.url);
      }
    } catch (error) {
      console.error('Translation failed:', error);

      const rawMessage = error instanceof Error ? error.message : 'Unknown error';
      const isNoText = rawMessage.includes('No text detected');

      // Raw fetch failures mean nothing to a reader; say what actually helps.
      let messageText = rawMessage;
      if (
        /Failed to fetch|traineddata|loadLanguage|network/i.test(rawMessage) &&
        /OCR engine/i.test(rawMessage)
      ) {
        messageText =
          'Could not load OCR language data from any source. Check your internet connection and retry, or switch Engine Mode to AI in Settings.';
      } else if (/Failed to fetch image \((401|403)\)/.test(rawMessage)) {
        messageText =
          'This site blocks direct image downloads, and the on-page capture also failed. Scroll the panel fully into view, let it finish loading, and retry.';
      }

      const limitError = error instanceof LimitReachedError ? error : null;
      const errorResponse: ErrorMessage = {
        type: 'ERROR',
        payload: {
          error: messageText,
          code: limitError ? LIMIT_REACHED_CODE : isNoText ? 'NO_TEXT' : 'TRANSLATION_FAILED',
          details: limitError
            ? { imageId, limit: limitError.kind, retryAfterMs: limitError.retryAfterMs }
            : { imageId },
        },
        tabId: sender.tab?.id,
      };

      await this.deliverToRequester(sender, errorResponse);
      // Errors surface as the on-page toast (with Retry); no OS notification.

      // Keep Error Details, when it is on. A limit or an image without text is not an error.
      if (settings.privacySettings.shareUsageData && !limitError && !isNoText) {
        await reportError(
          error instanceof Error ? error : new Error(rawMessage),
          'translation',
          engineMode
        );
      }
    } finally {
      reservation.current?.release();
    }
  }

  /** Claim one provider call against the usage limits, or throw LimitReachedError. */
  private async reserveProviderCall(): Promise<{ release: () => void }> {
    const settings = await this.settingsManager.getSettings();
    const used = Number((await this.settingsManager.getUsageStats()).translations) || 0;
    return this.usageLimiter.acquire(settings.rateLimits, used);
  }

  /** Answers the content script's auto-translate pre-check without consuming a request. */
  private async handleCheckRateLimit(): Promise<{
    canProcess: boolean;
    reason?: string;
    limit?: string;
    retryAfterMs?: number;
  }> {
    const settings = await this.settingsManager.getSettings();
    const used = Number((await this.settingsManager.getUsageStats()).translations) || 0;
    const result = this.usageLimiter.check(settings.rateLimits, used);
    return {
      canProcess: result.allowed,
      reason: result.message,
      limit: result.kind,
      retryAfterMs: result.retryAfterMs,
    };
  }

  /** Content scripts get tabs.sendMessage; extension pages (local mode) get runtime broadcast. */
  private async deliverToRequester(
    sender: chrome.runtime.MessageSender,
    message: ExtensionMessage
  ): Promise<void> {
    if (sender.tab?.id) {
      await chrome.tabs.sendMessage(sender.tab.id, message).catch(() => undefined);
    } else {
      await chrome.runtime.sendMessage(message).catch(() => undefined);
    }
  }

  private async translateWithAi(
    source: ImageSource,
    sourceLanguage: string,
    targetLanguage: string,
    naturalWidth: number,
    naturalHeight: number,
    reserveProviderCall: () => Promise<void>
  ): Promise<{ regions: TextRegion[]; translations: Translation[] }> {
    const testMode = (await chrome.storage.local.get('pt_test_mode')).pt_test_mode;
    if (testMode) {
      // Deterministic AI-mode result so e2e tests can run without network.
      const region: TextRegion = {
        id: 'test_region',
        text: 'TEST',
        boundingBox: { x: 0, y: 0, width: naturalWidth, height: Math.max(24, naturalHeight * 0.2) },
        confidence: 1,
        orientation: 'horizontal',
        fontSize: 18,
        language: sourceLanguage,
      };
      return {
        regions: [region],
        translations: [
          {
            id: 'test_region',
            originalText: 'TEST',
            translatedText: `[${targetLanguage}] TEST`,
            confidence: 1,
            provider: 'test',
          },
        ],
      };
    }

    const settings = await this.settingsManager.getSettings();

    // Pick the vision provider: honour the preferred one when it has a key,
    // otherwise take the first that does. AI mode used to demand Gemini
    // specifically, which stranded anyone whose Gemini quota ran out even
    // when they had another usable key saved.
    const visionChoice = await this.resolveVisionProvider(settings.preferredProvider);
    if (!visionChoice) {
      throw new Error(
        'AI mode needs a Gemini, OpenAI, or Claude API key. Add one in Settings, or switch to Classic mode.'
      );
    }

    const { provider, apiKey } = visionChoice;
    const { base64Data, mimeType } = await this.fetchImageAsBase64(source);
    await reserveProviderCall();
    const visionParams = {
      apiKey,
      base64Data,
      mimeType,
      sourceLanguage,
      targetLanguage,
      naturalWidth,
      naturalHeight,
    };

    let result: VisionResult;
    if (provider === 'openai') {
      result = await translateImageWithOpenAI({
        ...visionParams,
        model: settings.openaiModel || DEFAULT_OPENAI_MODEL,
      });
    } else if (provider === 'anthropic') {
      result = await translateImageWithAnthropic({
        ...visionParams,
        model: settings.anthropicModel || DEFAULT_ANTHROPIC_MODEL,
      });
    } else {
      result = await translateImageWithGemini({
        ...visionParams,
        model: settings.geminiModel || DEFAULT_GEMINI_MODEL,
      });
    }

    if (result.regions.length === 0) {
      throw new Error('No text detected in image');
    }
    return { ...result, regions: await this.alignToBubbles(result.regions, visionParams) };
  }

  /** Line the model's text boxes up with the picture. If that fails, they stay as they came. */
  private async alignToBubbles(
    regions: TextRegion[],
    image: { base64Data: string; mimeType: string; naturalWidth: number; naturalHeight: number }
  ): Promise<TextRegion[]> {
    try {
      const bytes = Uint8Array.from(atob(image.base64Data), (char) => char.charCodeAt(0));
      return await snapRegionsToBubbles(
        new Blob([bytes], { type: image.mimeType }),
        regions,
        image.naturalWidth,
        image.naturalHeight
      );
    } catch (error) {
      console.warn("Kept the model's own text boxes:", error);
      return regions;
    }
  }

  private async fetchImageAsBase64(
    source: ImageSource
  ): Promise<{ base64Data: string; mimeType: string }> {
    if (source.kind === 'dataUrl') {
      const match = source.dataUrl.match(/^data:([^;,]+)?(;base64)?,(.*)$/);
      if (match && match[2] === ';base64') {
        return { base64Data: match[3], mimeType: match[1] || 'image/png' };
      }
    }

    const url = source.kind === 'url' ? source.url : source.dataUrl;
    const response = await fetch(url, { credentials: 'omit' });
    if (!response.ok) {
      throw new Error(`Failed to fetch image (${response.status})`);
    }

    const mimeType = response.headers.get('content-type')?.split(';')[0] || 'image/jpeg';
    const buffer = await response.arrayBuffer();
    return { base64Data: arrayBufferToBase64(buffer), mimeType };
  }

  /** Translate with the text providers. If not one text could be translated, that is an error. */
  private async translateTexts(
    texts: string[],
    sourceLanguage: string,
    targetLanguage: string,
    options: TranslationOptions
  ): Promise<Translation[]> {
    const translations = await this.translationEngine.translateBatch(
      texts,
      sourceLanguage,
      targetLanguage,
      options
    );
    if (translations.every((translation) => translation.failed)) {
      throw new Error(translations[0]?.error || 'Translation failed');
    }
    return translations;
  }

  private async handleTranslateTexts(
    message: ExtensionMessage
  ): Promise<{ translations?: Translation[]; error?: string; code?: string }> {
    const { texts, sourceLanguage, targetLanguage } = (message as TranslateTextsMessage).payload;

    let reservation: { release: () => void };
    try {
      reservation = await this.reserveProviderCall();
    } catch (error) {
      if (error instanceof LimitReachedError) {
        return { error: error.message, code: LIMIT_REACHED_CODE };
      }
      throw error;
    }

    try {
      const translations = await this.translateTexts(
        texts,
        sourceLanguage || 'auto',
        targetLanguage,
        { targetLanguage }
      );
      // A local-page image counts toward the daily total like any other.
      await this.settingsManager.incrementUsageCounter('translation');
      return { translations };
    } catch (error) {
      return { error: error instanceof Error ? error.message : 'Translation failed' };
    } finally {
      reservation.release();
    }
  }

  // ---------------------------------------------------------------- misc handlers

  private async handleSettingsUpdate(message: ExtensionMessage): Promise<{ success: boolean }> {
    await this.changeSettings((message as SettingsUpdateMessage).payload.settings);
    return { success: true };
  }

  /** Save changed settings, act on them here, and tell every open page. */
  private async changeSettings(changed: Partial<UserSettings>): Promise<void> {
    await this.settingsManager.updateSettings(changed);

    if (
      changed.preferredProvider ||
      changed.geminiModel !== undefined ||
      changed.openaiModel !== undefined ||
      changed.anthropicModel !== undefined
    ) {
      await this.setupTranslationProviders();
    }

    if (changed.privacySettings) {
      await this.applyPrivacySettings(await this.settingsManager.getSettings());
    }
    await this.tellOpenPages();
  }

  /**
   * Send the settings to every tab, so that open pages follow a change at once.
   * Runtime broadcasts do not reach content scripts.
   */
  private async tellOpenPages(): Promise<void> {
    const settings = await this.settingsManager.getSettings();
    const tabs = await chrome.tabs.query({});
    for (const tab of tabs) {
      if (tab.id) {
        chrome.tabs
          .sendMessage(tab.id, { type: 'SETTINGS_CHANGED', payload: { settings } })
          .catch(() => undefined);
      }
    }
  }

  private async handleGetSettings(): Promise<UserSettings> {
    return this.settingsManager.getSettings();
  }

  private async handleGetSiteAutoTranslateStatus(
    message: ExtensionMessage
  ): Promise<{ enabled: boolean }> {
    const { hostname } = payloadRecord(message);
    if (typeof hostname !== 'string' || !hostname) {
      return { enabled: false };
    }
    const settings = await this.settingsManager.getSettings();
    return { enabled: Boolean(settings.autoTranslateSites?.includes(hostname)) };
  }

  /** Compose the translated page in the offscreen document and download it. */
  private async composeAndDownload(
    source: ImageSource,
    regions: TextRegion[],
    translations: Translation[],
    pageUrl?: string
  ): Promise<{ success: boolean; error?: string }> {
    try {
      await this.ensureOffscreenDocument();
      const settings = await this.settingsManager.getSettings();

      const response = (await this.withRefererRule(
        source.kind === 'url' ? source.url : undefined,
        pageUrl,
        () =>
          chrome.runtime.sendMessage({
            type: 'OFFSCREEN_COMPOSE',
            payload: {
              source,
              regions,
              translations,
              overlay: settings.overlaySettings,
            },
          })
      )) as { success: boolean; dataUrl?: string; error?: string };

      if (!response?.success || !response.dataUrl) {
        throw new Error(response?.error || 'Compose failed');
      }

      let host = 'image';
      try {
        if (pageUrl) host = new URL(pageUrl).hostname.replace(/[^a-z0-9.-]/gi, '') || 'image';
      } catch {
        // keep default
      }
      const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);

      await chrome.downloads.download({
        url: response.dataUrl,
        filename: `PanelTranslate/${host}-${stamp}.png`,
        saveAs: false,
      });

      return { success: true };
    } catch (error) {
      const messageText = error instanceof Error ? error.message : 'Save failed';
      console.error('Save translated image failed:', error);
      return { success: false, error: messageText };
    }
  }

  private async handleSaveTranslatedImage(
    message: ExtensionMessage
  ): Promise<{ success: boolean; error?: string }> {
    const { source, regions, translations, pageUrl } = payloadRecord(message);
    if (!isImageSource(source) || !Array.isArray(regions) || !Array.isArray(translations)) {
      return { success: false, error: 'Nothing to save for this image yet' };
    }
    const result = await this.composeAndDownload(
      source,
      regions as TextRegion[],
      translations as Translation[],
      typeof pageUrl === 'string' ? pageUrl : undefined
    );
    // The content script shows "Saved to Downloads/PanelTranslate" in-page.
    return result;
  }

  private async handleGetHistory(): Promise<{ entries: HistoryEntry[] }> {
    return { entries: await getHistory() };
  }

  private async handleClearHistory(): Promise<{ success: boolean }> {
    await clearHistory();
    return { success: true };
  }

  private async handleSessionStart(
    message: ExtensionMessage,
    sender: chrome.runtime.MessageSender
  ): Promise<void> {
    if (sender.tab?.id && sender.tab.url) {
      this.sessionManager.createSession(sender.tab.id, sender.tab.url);
    }
  }

  private async handleSessionEnd(
    message: ExtensionMessage,
    sender: chrome.runtime.MessageSender
  ): Promise<void> {
    if (sender.tab?.id) {
      this.sessionManager.endSession(sender.tab.id);
    }
  }

  private async handleGetUsageStats(): Promise<UsageSummary> {
    const daily = await this.settingsManager.getUsageStats();
    return {
      sessionsToday: this.sessionManager.getSessionCount(),
      translationsToday: this.sessionManager.getTranslationCount(),
      imagesTranslatedToday: Number(daily.translations) || 0,
      processingQueue: 0,
    };
  }

  private async handleClearCache(): Promise<{ success: boolean }> {
    this.translationEngine.clearCache();
    // Settings/popup pages show their own confirmation; no OS notification.
    return { success: true };
  }

  private async handleContextMenuTranslate(
    info: chrome.contextMenus.OnClickData,
    tab?: chrome.tabs.Tab
  ): Promise<void> {
    if (!tab?.id) return;
    await this.ensureInitialized();

    chrome.tabs.sendMessage(tab.id, {
      type: 'TRANSLATE_CONTEXT_IMAGE',
      payload: {
        srcUrl: info.srcUrl,
        targetLanguage: (await this.settingsManager.getSettings()).defaultLanguage,
      },
    });
  }

  private async handleAutoTranslateSite(
    info: chrome.contextMenus.OnClickData,
    tab?: chrome.tabs.Tab
  ): Promise<void> {
    if (!tab?.id || !tab.url) return;
    await this.ensureInitialized();

    const { protocol, hostname } = new URL(tab.url);
    if (!/^https?:$/.test(protocol)) return;

    const { autoTranslateSites = [] } = await this.settingsManager.getSettings();
    if (!autoTranslateSites.includes(hostname)) {
      await this.changeSettings({ autoTranslateSites: [...autoTranslateSites, hostname] });
    }

    // Also starts it again on a page of a listed site where it was switched off.
    chrome.tabs.sendMessage(tab.id, { type: 'AUTO_TRANSLATE_ENABLED' }).catch(() => undefined);
  }

  private async handleToggleAutoTranslate(): Promise<void> {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab?.id) return;
    chrome.tabs.sendMessage(tab.id, { type: 'TOGGLE_AUTO_TRANSLATE' });
  }

  private async handleTranslateCurrentImage(): Promise<void> {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab?.id) return;
    chrome.tabs.sendMessage(tab.id, { type: 'TRANSLATE_CURRENT_IMAGE' });
  }

  private async handleShowHideOriginal(): Promise<void> {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab?.id) return;
    chrome.tabs.sendMessage(tab.id, { type: 'TOGGLE_ORIGINAL_VIEW' });
  }
}

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

// Instantiate immediately so message handlers are registered synchronously on
// every service worker start; heavy setup is deferred to ensureInitialized().
const backgroundService = new BackgroundService();

// Exposed for automated tests and debugging from the service worker console.
(globalThis as unknown as { __ptService: BackgroundService }).__ptService = backgroundService;
void backgroundService.ensureInitialized().catch((error) => {
  console.error('Background initialization failed:', error);
});

chrome.runtime.onStartup.addListener(() => {
  void backgroundService.ensureInitialized();
});

chrome.runtime.onInstalled.addListener(async (details) => {
  if (details.reason === 'install') {
    chrome.runtime.openOptionsPage();
  }
  await backgroundService.ensureInitialized();
});

// React to key changes made by any surface (options page, sync, tests).
chrome.storage.onChanged.addListener((changes, areaName) => {
  if (areaName !== 'local') return;
  const providerKeys = [...PROVIDER_KEYS.map((p) => `${p}_api_key`), 'pt_test_mode'];
  if (providerKeys.some((key) => key in changes)) {
    void backgroundService
      .ensureInitialized()
      .then(() => backgroundService['setupTranslationProviders']());
  }
});

export default backgroundService;
