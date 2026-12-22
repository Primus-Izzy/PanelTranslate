/**
 * Drives the real background service entry point (src/extension/background/index.ts)
 * through the listeners it registers on the chrome mocks: runtime messages,
 * commands, context menus and storage changes.
 */
import type { ExtensionMessage, PrivacySettings } from '@core/types';

type Sender = chrome.runtime.MessageSender;
type MessageListener = (
  message: ExtensionMessage,
  sender: Sender,
  sendResponse: (response?: unknown) => void
) => boolean | void;

const fetchMock = global.fetch as jest.Mock;
const chromeAny = chrome as unknown as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

const TAB_SENDER: Sender = {
  tab: { id: 7, url: 'https://reader.example.com/ch/1' } as chrome.tabs.Tab,
};

interface Loaded {
  service: Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
  onMessage: MessageListener;
  onCommand: (command: string) => void;
  onMenuClick: (info: unknown, tab?: unknown) => void;
  onInstalled: (details: { reason: string }) => Promise<void>;
  onStartup: () => void;
  onStorageChanged: (changes: Record<string, unknown>, area: string) => void;
}

/** In-memory stand-in for a chrome.storage area. */
function installStorage(area: Record<string, jest.Mock>, store: Record<string, unknown>) {
  area.get.mockImplementation(async (keys?: string | string[] | null) => {
    if (keys === undefined || keys === null) return { ...store };
    const list = typeof keys === 'string' ? [keys] : keys;
    return Object.fromEntries(list.filter((k) => k in store).map((k) => [k, store[k]]));
  });
  area.set.mockImplementation(async (items: Record<string, unknown>) => {
    Object.assign(store, JSON.parse(JSON.stringify(items)));
  });
  area.remove.mockImplementation(async (keys: string | string[]) => {
    for (const key of typeof keys === 'string' ? [keys] : keys) delete store[key];
  });
}

describe('background service', () => {
  const realURL = global.URL;
  let local: Record<string, unknown>;
  let sync: Record<string, unknown>;
  let fetchCalls: Array<{ url: string; init?: RequestInit }>;
  let ocrReply: unknown;
  let composeReply: unknown;
  let sessionRules: Array<{ id: number }>;

  beforeAll(() => {
    // setup.ts replaces URL with a stub whose hostname is always example.com;
    // the Referer rule logic needs the real parser.
    global.URL = require('url').URL;
  });

  afterAll(() => {
    global.URL = realURL;
  });

  beforeEach(() => {
    local = {};
    sync = {};
    fetchCalls = [];
    sessionRules = [];
    ocrReply = { success: true, result: { regions: [] } };
    composeReply = { success: true, dataUrl: 'data:image/png;base64,QUJD' };

    installStorage(chromeAny.storage.local, local);
    installStorage(chromeAny.storage.sync, sync);

    chromeAny.tabs.query.mockResolvedValue([]);
    chromeAny.tabs.sendMessage.mockResolvedValue(undefined);
    chromeAny.contextMenus.removeAll.mockResolvedValue(undefined);
    chromeAny.runtime.getURL = jest.fn((p: string) => `chrome-extension://abc/${p}`);
    chromeAny.runtime.sendMessage.mockImplementation(async (message: ExtensionMessage) => {
      if (message.type === 'OFFSCREEN_PING') return { pong: true };
      if (message.type === 'OFFSCREEN_OCR') return ocrReply;
      if (message.type === 'OFFSCREEN_COMPOSE') return composeReply;
      return undefined;
    });
    chromeAny.offscreen = {
      hasDocument: jest.fn(async () => false),
      createDocument: jest.fn(async () => undefined),
    };
    chromeAny.downloads = { download: jest.fn(async () => 1) };
    chromeAny.declarativeNetRequest = {
      getSessionRules: jest.fn(async () => sessionRules),
      updateSessionRules: jest.fn(async () => undefined),
      RuleActionType: { MODIFY_HEADERS: 'modifyHeaders' },
      HeaderOperation: { SET: 'set' },
      ResourceType: { XMLHTTPREQUEST: 'xmlhttprequest' },
    };

    // Echoes "T:<text>" for Google translate calls; other hosts get their own
    // answers inside the tests via fetchHandlers.
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
      fetchCalls.push({ url, init });
      const handler = fetchHandlers.find((h) => h.match(url));
      if (handler) return handler.reply(url, init);
      if (url.includes('translation.googleapis.com')) {
        const q = JSON.parse(String(init?.body ?? '{}')).q ?? '';
        return {
          ok: true,
          status: 200,
          json: async () => ({ data: { translations: [{ translatedText: `T:${q}` }] } }),
        };
      }
      return { ok: false, status: 404, json: async () => ({}) };
    });
    fetchHandlers = [];
  });

  let fetchHandlers: Array<{
    match: (url: string) => boolean;
    reply: (url: string, init?: RequestInit) => unknown;
  }> = [];

  async function load(options: { firstInitFails?: boolean } = {}): Promise<Loaded> {
    const mocks = [
      chromeAny.runtime.onMessage.addListener,
      chromeAny.commands.onCommand.addListener,
      chromeAny.contextMenus.onClicked.addListener,
      chromeAny.runtime.onInstalled.addListener,
      chromeAny.runtime.onStartup.addListener,
      chromeAny.storage.onChanged.addListener,
    ] as jest.Mock[];
    mocks.forEach((m) => m.mockClear());

    let service!: Loaded['service'];
    jest.isolateModules(() => {
      service = require('@extension/background/index').default;
    });
    if (options.firstInitFails) {
      await expect(service.ensureInitialized()).rejects.toThrow('menus unavailable');
    }
    await service.ensureInitialized();

    const [onMessage, onCommand, onMenuClick, onInstalled, onStartup, onStorageChanged] = mocks.map(
      (m) => m.mock.calls[0][0]
    );
    return {
      service,
      onMessage,
      onCommand,
      onMenuClick,
      onInstalled,
      onStartup,
      onStorageChanged,
    } as Loaded;
  }

  /** Send a message through the registered runtime listener and wait for its reply. */
  function send(
    loaded: Loaded,
    message: ExtensionMessage,
    sender: Sender = TAB_SENDER
  ): Promise<any> {
    // eslint-disable-line @typescript-eslint/no-explicit-any
    return new Promise((resolve) => {
      loaded.onMessage(message, sender, resolve);
    });
  }

  const flush = async (times = 20) => {
    for (let i = 0; i < times; i++) await Promise.resolve();
    await new Promise((resolve) => setTimeout(resolve, 0));
  };

  /** Messages the service pushed to a tab, filtered by type. */
  const toTab = (type: string) =>
    chromeAny.tabs.sendMessage.mock.calls
      .map((c: unknown[]) => c[1] as ExtensionMessage)
      .filter((m: ExtensionMessage) => m.type === type);

  const setKey = (provider: string, value: string) => {
    local[`${provider}_api_key`] = value;
  };

  const imagePayload = (extra: Record<string, unknown> = {}) => ({
    type: 'TRANSLATE_IMAGE',
    payload: {
      imageId: 'img-1',
      source: { kind: 'url', url: 'https://cdn.example.net/p/1.png' },
      naturalWidth: 800,
      naturalHeight: 1200,
      options: { targetLanguage: 'en', sourceLanguage: 'ja' },
      ...extra,
    },
  });

  const ocrRegions = (...texts: string[]) => ({
    success: true,
    result: {
      regions: texts.map((text, i) => ({
        id: `r${i}`,
        text,
        boundingBox: { x: i * 10, y: 0, width: 50, height: 20 },
        confidence: 0.9,
        orientation: 'horizontal',
        fontSize: 16,
        language: 'ja',
      })),
    },
  });

  describe('startup', () => {
    it('registers every message type and declares the context menus', async () => {
      const loaded = await load();
      const registered = loaded.service.messageRouter.getRegisteredTypes();
      expect(registered).toEqual(
        expect.arrayContaining([
          'TRANSLATE_IMAGE',
          'TRANSLATE_TEXTS',
          'SETTINGS_UPDATE',
          'GET_SETTINGS',
          'CHECK_RATE_LIMIT',
          'RESET_SETTINGS',
          'IMPORT_SETTINGS',
          'SAVE_API_KEYS',
          'SAVE_TRANSLATED_IMAGE',
          'CONTENT_SCRIPT_READY',
        ])
      );
      expect(chromeAny.contextMenus.removeAll).toHaveBeenCalled();
      const titles = chromeAny.contextMenus.create.mock.calls.map((c: [{ id: string }]) => c[0].id);
      expect(titles).toEqual(['translate-image', 'auto-translate-site']);
    });

    it('sweeps leftover Referer rules in the reserved id range only', async () => {
      sessionRules = [{ id: 940_001 }, { id: 940_999 }, { id: 5 }, { id: 941_000 }];
      await load();
      expect(chromeAny.declarativeNetRequest.updateSessionRules).toHaveBeenCalledWith({
        removeRuleIds: [940_001, 940_999],
      });
    });

    it('does not touch session rules when none are stale', async () => {
      sessionRules = [{ id: 5 }];
      await load();
      expect(chromeAny.declarativeNetRequest.updateSessionRules).not.toHaveBeenCalled();
    });

    it('shares one initialisation between concurrent callers', async () => {
      const { service } = await load();
      expect(service.ensureInitialized()).toBe(service.ensureInitialized());
    });

    it('retries initialisation after a failure instead of caching the rejection', async () => {
      chromeAny.contextMenus.removeAll.mockRejectedValueOnce(new Error('menus unavailable'));
      const loaded = await load({ firstInitFails: true });
      // the second attempt succeeded, so messages are served normally
      expect(await send(loaded, { type: 'CONTENT_SCRIPT_READY' })).toEqual({ acknowledged: true });
      expect(chromeAny.contextMenus.removeAll).toHaveBeenCalledTimes(2);
    });

    it('answers messages with an error when initialisation keeps failing', async () => {
      const loaded = await load();
      // force a cold start that fails
      loaded.service.initializePromise = null;
      chromeAny.contextMenus.removeAll.mockRejectedValue(new Error('menus unavailable'));
      loaded.service.contextMenuManager.installPromise = null;
      const reply = await send(loaded, { type: 'GET_SETTINGS' });
      expect(reply).toEqual({ error: 'menus unavailable' });
      chromeAny.contextMenus.removeAll.mockResolvedValue(undefined);
    });

    it('answers CONTENT_SCRIPT_READY with an acknowledgement', async () => {
      const loaded = await load();
      expect(await send(loaded, { type: 'CONTENT_SCRIPT_READY' })).toEqual({ acknowledged: true });
    });

    it('leaves OFFSCREEN_* messages to the offscreen document', async () => {
      const loaded = await load();
      const respond = jest.fn();
      const result = loaded.onMessage({ type: 'OFFSCREEN_PING' }, TAB_SENDER, respond);
      await flush();
      expect(result).toBe(false);
      expect(respond).not.toHaveBeenCalled();
    });

    it('replies with an error for unknown message types', async () => {
      const loaded = await load();
      expect(await send(loaded, { type: 'NOPE' })).toEqual({ error: 'Unknown message type: NOPE' });
    });

    it('opens the options page on first install only', async () => {
      const loaded = await load();
      await loaded.onInstalled({ reason: 'update' });
      expect(chromeAny.runtime.openOptionsPage).not.toHaveBeenCalled();

      await loaded.onInstalled({ reason: 'install' });
      expect(chromeAny.runtime.openOptionsPage).toHaveBeenCalledTimes(1);
    });

    it('onStartup re-runs initialisation without throwing', async () => {
      const loaded = await load();
      expect(() => loaded.onStartup()).not.toThrow();
    });
  });

  describe('personal key seeding', () => {
    afterEach(() => {
      delete (globalThis as Record<string, unknown>).__PT_SEEDED_KEYS__;
    });

    it('copies embedded keys into storage once, never over an existing key', async () => {
      (globalThis as Record<string, unknown>).__PT_SEEDED_KEYS__ = {
        google: ' seeded-google ',
        gemini: 'seeded-gemini',
        openai: '',
      };
      setKey('gemini', 'user-own-gemini');

      await load();

      expect(local.google_api_key).toBe('seeded-google');
      expect(local.gemini_api_key).toBe('user-own-gemini');
      expect(local.openai_api_key).toBeUndefined();
      expect(local.pt_personal_keys_seeded).toBe(true);
    });

    it('does not seed again once the flag is set', async () => {
      (globalThis as Record<string, unknown>).__PT_SEEDED_KEYS__ = { google: 'seeded-google' };
      local.pt_personal_keys_seeded = true;
      await load();
      expect(local.google_api_key).toBeUndefined();
    });

    it('does nothing in store builds where no keys are embedded', async () => {
      (globalThis as Record<string, unknown>).__PT_SEEDED_KEYS__ = null;
      await load();
      expect(local.pt_personal_keys_seeded).toBeUndefined();
    });
  });

  describe('API keys', () => {
    it('returns an empty string for every provider that has no key', async () => {
      const loaded = await load();
      setKey('gemini', '  gem-key  ');
      expect(await send(loaded, { type: 'GET_API_KEYS' })).toEqual({
        google: '',
        deepl: '',
        gemini: 'gem-key',
        openai: '',
        anthropic: '',
      });
    });

    it('saves trimmed keys for the providers present and removes blank ones', async () => {
      const loaded = await load();
      setKey('deepl', 'old-deepl');

      const reply = await send(loaded, {
        type: 'SAVE_API_KEYS',
        payload: { google: '  test-key  ', deepl: '   ', openai: 'sk-test', unknown: 'x' },
      } as ExtensionMessage);

      expect(reply).toEqual({ success: true, updatedProviders: ['google', 'deepl', 'openai'] });
      expect(local.google_api_key).toBe('test-key');
      expect(local.openai_api_key).toBe('sk-test');
      expect('deepl_api_key' in local).toBe(false);
      expect('unknown_api_key' in local).toBe(false);
    });

    it('rebuilds the provider list: a freshly saved Google key is used for translation', async () => {
      const loaded = await load();
      await send(loaded, { type: 'SAVE_API_KEYS', payload: { google: 'test-key' } } as never);

      const reply = await send(loaded, {
        type: 'TRANSLATE_TEXTS',
        payload: { texts: ['hello'], sourceLanguage: 'en', targetLanguage: 'ja' },
      } as never);

      expect(reply.translations[0].translatedText).toBe('T:hello');
      expect(fetchCalls.some((c) => c.url.includes('key=test-key'))).toBe(true);
    });

    describe('TEST_API_KEY', () => {
      const test = (loaded: Loaded, payload: Record<string, unknown>) =>
        send(loaded, { type: 'TEST_API_KEY', payload } as never);

      it('rejects an unknown or missing provider', async () => {
        const loaded = await load();
        expect(await test(loaded, { provider: 'bing' })).toEqual({
          success: false,
          error: 'Unknown provider',
        });
        expect(await test(loaded, {})).toEqual({ success: false, error: 'Unknown provider' });
      });

      it('asks for a key when neither an override nor a saved key exists', async () => {
        const loaded = await load();
        const reply = await test(loaded, { provider: 'gemini' });
        expect(reply.success).toBe(false);
        expect(reply.error).toMatch(/No key to test/);
      });

      it('prefers the unsaved override over the stored key and reports usedOverride', async () => {
        const loaded = await load();
        setKey('openai', 'stored-key');
        fetchHandlers.push({
          match: (u) => u.includes('api.openai.com/v1/models'),
          reply: () => ({
            ok: true,
            status: 200,
            json: async () => ({ data: [{ id: 'gpt-4o-mini' }] }),
          }),
        });

        const reply = await test(loaded, { provider: 'openai', keyOverride: ' typed-key ' });

        expect(reply).toEqual({
          success: true,
          detail: 'Model gpt-4o-mini is available',
          usedOverride: true,
        });
        const call = fetchCalls.find((c) => c.url.includes('/v1/models'))!;
        expect((call.init!.headers as Record<string, string>).Authorization).toBe(
          'Bearer typed-key'
        );
      });

      it('checks the model typed in the field rather than the saved one', async () => {
        const loaded = await load();
        setKey('openai', 'stored-key');
        fetchHandlers.push({
          match: (u) => u.includes('api.openai.com/v1/models'),
          reply: () => ({
            ok: true,
            status: 200,
            json: async () => ({ data: [{ id: 'gpt-4o-mini' }, { id: 'gpt-4.1' }] }),
          }),
        });

        const typed = await test(loaded, { provider: 'openai', modelOverride: ' gpt-4.1 ' });
        expect(typed.detail).toBe('Model gpt-4.1 is available');

        const blank = await test(loaded, { provider: 'openai', modelOverride: ' ' });
        expect(blank.detail).toBe('Model gpt-4o-mini is available');
      });

      it('names the substitute model when the preferred one is not on the key', async () => {
        const loaded = await load();
        setKey('anthropic', 'sk-ant-test');
        fetchHandlers.push({
          match: (u) => u.includes('api.anthropic.com/v1/models'),
          reply: () => ({
            ok: true,
            status: 200,
            json: async () => ({ data: [{ id: 'claude-haiku-4-5' }] }),
          }),
        });
        const reply = await test(loaded, { provider: 'anthropic' });
        expect(reply.success).toBe(true);
        expect(reply.detail).toBe(
          'Model claude-sonnet-5-5 is not available to this key, so claude-haiku-4-5 is used instead'
        );
        expect(reply.usedOverride).toBe(false);
      });

      it("returns the provider's own error text for a rejected key", async () => {
        const loaded = await load();
        setKey('gemini', 'bad');
        fetchHandlers.push({
          match: (u) => u.includes('generativelanguage.googleapis.com'),
          reply: () => ({
            ok: false,
            status: 400,
            json: async () => ({ error: { message: 'API key not valid' } }),
          }),
        });
        expect(await test(loaded, { provider: 'gemini' })).toEqual({
          success: false,
          error: 'API key not valid',
          usedOverride: false,
        });
      });

      it.each([
        [
          'the key has none of the models',
          { models: [{ name: 'models/text-embedding-004' }] },
          'Neither model gemini-2.5-flash nor its replacements are available to this key',
        ],
        [
          'the provider sent no list of models',
          {},
          'The list of models could not be read, so model gemini-2.5-flash was not checked',
        ],
      ])('says so when %s', async (_when, body, detail) => {
        const loaded = await load();
        setKey('gemini', 'k');
        fetchHandlers.push({
          match: (u) => u.includes('generativelanguage.googleapis.com'),
          reply: () => ({ ok: true, status: 200, json: async () => body }),
        });
        expect((await test(loaded, { provider: 'gemini' })).detail).toBe(detail);
      });

      it('checks Google and DeepL keys through their providers', async () => {
        const loaded = await load();
        setKey('google', 'test-key');
        expect(await test(loaded, { provider: 'google' })).toEqual({
          success: true,
          usedOverride: false,
        });
        setKey('deepl', 'test-key:fx');
        expect(await test(loaded, { provider: 'deepl' })).toEqual({
          success: true,
          usedOverride: false,
        });
      });
    });
  });

  describe('settings messages', () => {
    it('moves a saved retired Claude model to the current default on load', async () => {
      sync.paneltranslate_settings = { anthropicModel: 'claude-sonnet-4-5' };
      const loaded = await load();
      const settings = await send(loaded, { type: 'GET_SETTINGS' });
      expect(settings.anthropicModel).toBe('claude-sonnet-5-5');
      expect((sync.paneltranslate_settings as { anthropicModel: string }).anthropicModel).toBe(
        'claude-sonnet-5-5'
      );
    });

    it('keeps a saved Claude model that is still served', async () => {
      sync.paneltranslate_settings = { anthropicModel: 'claude-haiku-4-5' };
      const loaded = await load();
      const settings = await send(loaded, { type: 'GET_SETTINGS' });
      expect(settings.anthropicModel).toBe('claude-haiku-4-5');
    });

    it('GET_SETTINGS returns defaults on a fresh install', async () => {
      const loaded = await load();
      const settings = await send(loaded, { type: 'GET_SETTINGS' });
      expect(settings).toMatchObject({
        defaultLanguage: expect.any(String),
        engineMode: expect.any(String),
        rateLimits: expect.objectContaining({ dailyLimit: expect.any(Number) }),
      });
    });

    it('SETTINGS_UPDATE persists changes and pushes the full settings to every tab', async () => {
      const loaded = await load();
      chromeAny.tabs.query.mockResolvedValue([{ id: 1 }, { id: 2 }, {}]);

      const reply = await send(loaded, {
        type: 'SETTINGS_UPDATE',
        payload: { settings: { defaultLanguage: 'fr' } },
      } as never);
      await flush();

      expect(reply).toEqual({ success: true });
      expect((sync.paneltranslate_settings as { defaultLanguage: string }).defaultLanguage).toBe(
        'fr'
      );
      const pushed = chromeAny.tabs.sendMessage.mock.calls.filter(
        (c: [number, ExtensionMessage]) => c[1].type === 'SETTINGS_CHANGED'
      );
      expect(pushed.map((c: [number]) => c[0])).toEqual([1, 2]);
      expect(pushed[0][1].payload.settings.defaultLanguage).toBe('fr');
    });

    it('switches to the newly preferred provider when it has a key', async () => {
      setKey('google', 'test-key');
      setKey('gemini', 'test-key-2');
      const loaded = await load();
      await send(loaded, {
        type: 'SETTINGS_UPDATE',
        payload: { settings: { preferredProvider: 'gemini' } },
      } as never);
      expect(loaded.service.translationEngine.currentProvider).toBe('gemini');
    });

    it('falls back to a configured provider when the preferred one has no key', async () => {
      setKey('gemini', 'test-key');
      const loaded = await load();
      const settings = await send(loaded, { type: 'GET_SETTINGS' });
      expect(loaded.service.translationEngine.currentProvider).toBe('gemini');
      expect(settings.preferredProvider).toBe('gemini');
    });

    it('RESET_SETTINGS restores defaults', async () => {
      const loaded = await load();
      await send(loaded, {
        type: 'SETTINGS_UPDATE',
        payload: { settings: { defaultLanguage: 'ko' } },
      } as never);
      expect(await send(loaded, { type: 'RESET_SETTINGS' })).toEqual({ success: true });
      const settings = await send(loaded, { type: 'GET_SETTINGS' });
      expect(settings.defaultLanguage).not.toBe('ko');
    });

    it.each([
      ['a change', 'SETTINGS_UPDATE', { settings: { defaultLanguage: 'de' } }, 'de'],
      ['an import', 'IMPORT_SETTINGS', { settingsJson: '{"defaultLanguage":"de"}' }, 'de'],
      ['a reset', 'RESET_SETTINGS', undefined, 'en'],
    ])('tells every open page about %s', async (_what, type, payload, language) => {
      const loaded = await load();
      chromeAny.tabs.query.mockResolvedValue([{ id: 1 }, {}, { id: 2 }]);
      // no content script in this one, for example a chrome:// page
      chromeAny.tabs.sendMessage.mockRejectedValueOnce(new Error('no receiver'));

      expect(await send(loaded, { type, payload } as never)).toEqual({ success: true });

      const told = chromeAny.tabs.sendMessage.mock.calls;
      expect(told.map(([tab]: [number]) => tab)).toEqual([1, 2]);
      const [first] = toTab('SETTINGS_CHANGED');
      expect(first.payload).toMatchObject({
        settings: { defaultLanguage: language, overlaySettings: { mode: 'overlay' } },
      });
    });

    it('IMPORT_SETTINGS applies valid JSON and rejects empty or invalid input', async () => {
      const loaded = await load();
      const ok = await send(loaded, {
        type: 'IMPORT_SETTINGS',
        payload: { settingsJson: JSON.stringify({ defaultLanguage: 'de' }) },
      } as never);
      expect(ok).toEqual({ success: true });
      expect((await send(loaded, { type: 'GET_SETTINGS' })).defaultLanguage).toBe('de');

      const empty = await send(loaded, { type: 'IMPORT_SETTINGS', payload: {} } as never);
      expect(empty).toEqual({ error: 'Message processing failed' });
      const bad = await send(loaded, {
        type: 'IMPORT_SETTINGS',
        payload: { settingsJson: '{nope' },
      } as never);
      expect(bad).toEqual({ error: 'Message processing failed' });
    });

    test('changing the OpenAI model takes effect for the live provider', async () => {
      setKey('openai', 'sk-test');
      const loaded = await load();
      await send(loaded, {
        type: 'SETTINGS_UPDATE',
        payload: { settings: { openaiModel: 'gpt-4o' } },
      } as never);
      const provider = loaded.service.translationEngine.providers.get('openai');
      expect(provider.model).toBe('gpt-4o');
    });

    test('changing the Claude model takes effect for the live provider', async () => {
      setKey('anthropic', 'sk-ant-test');
      const loaded = await load();
      await send(loaded, {
        type: 'SETTINGS_UPDATE',
        payload: { settings: { anthropicModel: 'claude-haiku-4-5' } },
      } as never);
      const provider = loaded.service.translationEngine.providers.get('anthropic');
      expect(provider.model).toBe('claude-haiku-4-5');
    });

    it('GET_SITE_AUTO_TRANSLATE_STATUS reports whether a hostname is enabled', async () => {
      const loaded = await load();
      await send(loaded, {
        type: 'SETTINGS_UPDATE',
        payload: { settings: { autoTranslateSites: ['manga.example.org'] } },
      } as never);
      const status = (hostname: unknown) =>
        send(loaded, { type: 'GET_SITE_AUTO_TRANSLATE_STATUS', payload: { hostname } } as never);
      expect(await status('manga.example.org')).toEqual({ enabled: true });
      expect(await status('other.example.org')).toEqual({ enabled: false });
      expect(await status('')).toEqual({ enabled: false });
      expect(await status(42)).toEqual({ enabled: false });
    });
  });

  describe('usage limits and stats', () => {
    it('CHECK_RATE_LIMIT allows work under the limit and blocks at the daily limit', async () => {
      const loaded = await load();
      expect((await send(loaded, { type: 'CHECK_RATE_LIMIT' })).canProcess).toBe(true);

      await send(loaded, {
        type: 'SETTINGS_UPDATE',
        payload: {
          settings: {
            rateLimits: {
              dailyLimit: 1,
              monthlyLimit: 0,
              requestsPerMinute: 0,
              charactersPerDay: 0,
            },
          },
        },
      } as never);
      const today = new Date().toISOString().split('T')[0];
      local[`usage_${today}`] = { translations: 1, ocr: 0, api_calls: 0 };

      const blocked = await send(loaded, { type: 'CHECK_RATE_LIMIT' });
      expect(blocked.canProcess).toBe(false);
      expect(blocked.limit).toBe('daily');
      expect(blocked.reason).toMatch(/Daily limit of 1/);
    });

    it('TRANSLATE_TEXTS reports LIMIT_REACHED instead of calling the provider', async () => {
      setKey('google', 'test-key');
      const loaded = await load();
      await send(loaded, {
        type: 'SETTINGS_UPDATE',
        payload: {
          settings: {
            rateLimits: {
              dailyLimit: 1,
              monthlyLimit: 0,
              requestsPerMinute: 0,
              charactersPerDay: 0,
            },
          },
        },
      } as never);
      const today = new Date().toISOString().split('T')[0];
      local[`usage_${today}`] = { translations: 1 };

      const reply = await send(loaded, {
        type: 'TRANSLATE_TEXTS',
        payload: { texts: ['hi'], targetLanguage: 'ja' },
      } as never);

      expect(reply.code).toBe('LIMIT_REACHED');
      expect(reply.error).toMatch(/Daily limit/);
      expect(fetchCalls.filter((c) => c.url.includes('googleapis'))).toHaveLength(0);
    });

    it('TRANSLATE_TEXTS answers with the error, and counts nothing, when every text fails', async () => {
      setKey('google', 'test-key');
      fetchHandlers.push({
        match: (u) => u.includes('googleapis'),
        reply: () => ({ ok: false, status: 403, json: async () => ({}) }),
      });
      const loaded = await load();
      const reply = await send(loaded, {
        type: 'TRANSLATE_TEXTS',
        payload: { texts: ['a', 'b'], sourceLanguage: 'en', targetLanguage: 'ja' },
      } as never);

      expect(reply).toEqual({ error: 'Translation failed: Google Translate API error: 403' });
      const stats = await send(loaded, { type: 'GET_USAGE_STATS' });
      expect(stats.imagesTranslatedToday).toBe(0);
    });

    it('TRANSLATE_TEXTS counts toward the daily total and GET_USAGE_STATS reflects it', async () => {
      setKey('google', 'test-key');
      const loaded = await load();
      await send(loaded, {
        type: 'TRANSLATE_TEXTS',
        payload: { texts: ['a', 'b'], sourceLanguage: 'en', targetLanguage: 'ja' },
      } as never);

      const stats = await send(loaded, { type: 'GET_USAGE_STATS' });
      expect(stats.imagesTranslatedToday).toBe(1);
      expect(stats).toMatchObject({ sessionsToday: 0, translationsToday: 0, processingQueue: 0 });
    });
  });

  describe('Privacy & Data settings', () => {
    const savePrivacy = (loaded: Loaded, changes: Partial<PrivacySettings>) =>
      send(loaded, {
        type: 'SETTINGS_UPDATE',
        payload: {
          settings: {
            privacySettings: {
              saveTranslationHistory: false,
              shareUsageData: false,
              enableTelemetry: false,
              cacheTranslations: true,
              ...changes,
            },
          },
        },
      } as never);

    /** Translate the same text and return how often Google was asked so far. */
    const translateSameText = async (loaded: Loaded) => {
      await send(loaded, {
        type: 'TRANSLATE_TEXTS',
        payload: { texts: ['same'], sourceLanguage: 'en', targetLanguage: 'ja' },
      } as never);
      return fetchCalls.filter((c) => c.url.includes('translation.googleapis.com')).length;
    };

    it('reuses a translation until the cache is cleared', async () => {
      setKey('google', 'test-key');
      const loaded = await load();
      const first = await translateSameText(loaded);
      expect(await translateSameText(loaded)).toBe(first);

      expect(await send(loaded, { type: 'CLEAR_CACHE' })).toEqual({ success: true });
      expect(await translateSameText(loaded)).toBeGreaterThan(first);
    });

    it('does not reuse one while Cache Translations is off', async () => {
      setKey('google', 'test-key');
      const loaded = await load();
      await savePrivacy(loaded, { cacheTranslations: false });
      const first = await translateSameText(loaded);
      const second = await translateSameText(loaded);
      expect(second).toBeGreaterThan(first);

      await savePrivacy(loaded, { cacheTranslations: true });
      const third = await translateSameText(loaded);
      expect(await translateSameText(loaded)).toBe(third);
    });

    it('keeps no log or errors by default, and drops what older versions kept', async () => {
      setKey('google', 'test-key');
      local.paneltranslate_analytics = { usageStats: { totalTranslations: 7 } };
      local.error_reports = [{ id: 'old' }];
      ocrReply = ocrRegions('a');
      const loaded = await load();
      await send(loaded, imagePayload() as never);
      await flush();

      expect(local).not.toHaveProperty('paneltranslate_analytics');
      expect(local).not.toHaveProperty('error_reports');
    });

    it('keeps a log from the moment it is switched on until it is switched off', async () => {
      setKey('google', 'test-key');
      ocrReply = ocrRegions('a');
      const loaded = await load();
      await savePrivacy(loaded, { enableTelemetry: true });
      await send(loaded, imagePayload() as never);
      await flush();
      expect(local.paneltranslate_analytics).toMatchObject({
        events: [{ name: 'image_translated', action: 'classic', value: 1 }],
      });

      await savePrivacy(loaded, { enableTelemetry: false });
      expect(local).not.toHaveProperty('paneltranslate_analytics');
    });

    it('keeps error details only once that is switched on', async () => {
      setKey('google', 'test-key');
      ocrReply = { success: false, error: 'ocr exploded' };
      const loaded = await load();
      await send(loaded, imagePayload() as never);
      await flush();
      expect(local).not.toHaveProperty('error_reports');

      await savePrivacy(loaded, { shareUsageData: true });
      await send(loaded, imagePayload() as never);
      await flush();
      expect(local.error_reports).toEqual([
        expect.objectContaining({
          error: expect.objectContaining({ message: expect.stringContaining('ocr exploded') }),
        }),
      ]);
    });

    it('does not count an image without text as an error', async () => {
      setKey('google', 'test-key');
      ocrReply = ocrRegions();
      const loaded = await load();
      await savePrivacy(loaded, { shareUsageData: true });
      await send(loaded, imagePayload() as never);
      await flush();
      expect(toTab('ERROR')).toHaveLength(1);
      expect(local).not.toHaveProperty('error_reports');
    });
  });

  describe('sessions', () => {
    it('SESSION_START and SESSION_END track sessions per tab', async () => {
      const loaded = await load();
      await send(loaded, { type: 'SESSION_START' });
      expect((await send(loaded, { type: 'GET_USAGE_STATS' })).sessionsToday).toBe(1);

      await send(loaded, { type: 'SESSION_END' });
      expect(loaded.service.sessionManager.getSession(7)).toBeUndefined();
    });

    it('ignores SESSION_START from a sender without a tab', async () => {
      const loaded = await load();
      await send(loaded, { type: 'SESSION_START' }, {});
      expect((await send(loaded, { type: 'GET_USAGE_STATS' })).sessionsToday).toBe(0);
    });
  });

  describe('history', () => {
    it('returns and clears stored entries', async () => {
      const loaded = await load();
      local.pt_history = [{ id: 'h1' }, { id: 'h2' }];
      expect((await send(loaded, { type: 'GET_HISTORY' })).entries).toHaveLength(2);
      expect(await send(loaded, { type: 'CLEAR_HISTORY' })).toEqual({ success: true });
      expect((await send(loaded, { type: 'GET_HISTORY' })).entries).toEqual([]);
    });
  });

  describe('test mode', () => {
    it('uses only the passthrough provider, even when real keys exist', async () => {
      setKey('google', 'test-key');
      local.pt_test_mode = true;
      const loaded = await load();

      const reply = await send(loaded, {
        type: 'TRANSLATE_TEXTS',
        payload: { texts: ['hello'], sourceLanguage: 'en', targetLanguage: 'ja' },
      } as never);

      expect(reply.translations[0].translatedText).toBe('[ja] hello');
      expect(fetchCalls).toHaveLength(0);
    });

    it('rebuilds providers when a key or the test flag changes in storage', async () => {
      const loaded = await load();
      expect(loaded.service.translationEngine.currentProvider).not.toBe('gemini');

      setKey('gemini', 'test-key');
      loaded.onStorageChanged({ gemini_api_key: {} }, 'local');
      await flush();
      expect(loaded.service.translationEngine.currentProvider).toBe('gemini');

      // other areas and unrelated keys are ignored
      const spy = jest.spyOn(loaded.service, 'setupTranslationProviders');
      loaded.onStorageChanged({ gemini_api_key: {} }, 'sync');
      loaded.onStorageChanged({ unrelated: {} }, 'local');
      await flush();
      expect(spy).not.toHaveBeenCalled();
    });
  });

  describe('Google endpoint override', () => {
    it('sends translations to the configured endpoint', async () => {
      setKey('google', 'test-key');
      local.pt_google_endpoint = 'https://proxy.test/v2/';
      fetchHandlers.push({
        match: (u) => u.startsWith('https://proxy.test/v2'),
        reply: () => ({
          ok: true,
          status: 200,
          json: async () => ({ data: { translations: [{ translatedText: 'via proxy' }] } }),
        }),
      });
      const loaded = await load();
      const reply = await send(loaded, {
        type: 'TRANSLATE_TEXTS',
        payload: { texts: ['x'], sourceLanguage: 'en', targetLanguage: 'ja' },
      } as never);
      expect(reply.translations[0].translatedText).toBe('via proxy');
    });
  });

  describe('classic image pipeline', () => {
    it('acknowledges immediately, then pushes TRANSLATION_COMPLETE to the requesting tab', async () => {
      setKey('google', 'test-key');
      ocrReply = ocrRegions('こんにちは', 'さようなら');
      const loaded = await load();

      const ack = await send(loaded, imagePayload() as never);
      expect(ack).toEqual({ accepted: true, imageId: 'img-1' });
      await flush();

      const [done] = toTab('TRANSLATION_COMPLETE');
      expect(done.payload).toMatchObject({ imageId: 'img-1' });
      expect(
        done.payload.translations.map((t: { translatedText: string }) => t.translatedText)
      ).toEqual(['T:こんにちは', 'T:さようなら']);
      expect(done.payload.regions).toHaveLength(2);
      expect(chromeAny.tabs.sendMessage.mock.calls.at(-1)[0]).toBe(7);
    });

    it('passes OCR the requested languages and the OCR source image', async () => {
      setKey('google', 'test-key');
      ocrReply = ocrRegions('a');
      const loaded = await load();
      await send(loaded, imagePayload() as never);
      await flush();

      const ocrCall = chromeAny.runtime.sendMessage.mock.calls
        .map((c: [ExtensionMessage]) => c[0])
        .find((m: ExtensionMessage) => m.type === 'OFFSCREEN_OCR');
      expect(ocrCall.payload.source).toEqual({
        kind: 'url',
        url: 'https://cdn.example.net/p/1.png',
      });
      expect(ocrCall.payload.languages).toEqual(expect.stringContaining('jpn'));
      expect(ocrCall.payload.minConfidence).toBe(0.6);
    });

    it('uses a configured OCR language override and traineddata path', async () => {
      setKey('google', 'test-key');
      local.pt_ocr_languages = 'eng+fra';
      local.pt_lang_path = 'https://tessdata.test/';
      ocrReply = ocrRegions('a');
      const loaded = await load();
      await send(loaded, imagePayload() as never);
      await flush();
      const ocrCall = chromeAny.runtime.sendMessage.mock.calls
        .map((c: [ExtensionMessage]) => c[0])
        .find((m: ExtensionMessage) => m.type === 'OFFSCREEN_OCR');
      expect(ocrCall.payload.languages).toBe('eng+fra');
      expect(ocrCall.payload.langPath).toBe('https://tessdata.test/');
    });

    it('installs a temporary Referer rule scoped to the image host and removes it afterwards', async () => {
      setKey('google', 'test-key');
      ocrReply = ocrRegions('a');
      const loaded = await load();
      await send(loaded, imagePayload() as never);
      await flush();

      const calls = chromeAny.declarativeNetRequest.updateSessionRules.mock.calls.map(
        (c: [Record<string, any>]) => c[0] // eslint-disable-line @typescript-eslint/no-explicit-any
      );
      const add = calls.find((c: Record<string, unknown>) => c.addRules);
      expect(add.addRules[0].condition.requestDomains).toEqual(['cdn.example.net']);
      // origin only: no path or query from the reader page leaks to the image host
      expect(add.addRules[0].action.requestHeaders[0].value).toBe('https://reader.example.com');
      const ruleId = add.addRules[0].id;
      expect(ruleId).toBeGreaterThanOrEqual(940_000);
      expect(calls.at(-1)).toEqual({ removeRuleIds: [ruleId] });
    });

    it('records history, when enabled, with the provider that translated', async () => {
      setKey('google', 'test-key');
      ocrReply = ocrRegions('a');
      const loaded = await load();
      await send(loaded, {
        type: 'SETTINGS_UPDATE',
        payload: {
          settings: {
            privacySettings: {
              saveTranslationHistory: true,
              shareUsageData: false,
              enableTelemetry: false,
              cacheTranslations: true,
            },
          },
        },
      } as never);

      await send(loaded, imagePayload() as never);
      await flush();

      const history = local.pt_history as Array<Record<string, any>>; // eslint-disable-line @typescript-eslint/no-explicit-any
      expect(history).toHaveLength(1);
      expect(history[0]).toMatchObject({
        id: 'img-1',
        pageUrl: 'https://reader.example.com/ch/1',
        imageUrl: 'https://cdn.example.net/p/1.png',
        sourceLanguage: 'ja',
        targetLanguage: 'en',
        provider: 'google',
        engineMode: 'classic',
        pairs: [{ original: 'a', translated: 'T:a' }],
      });
    });

    it('counts the image toward today usage and the session total', async () => {
      setKey('google', 'test-key');
      ocrReply = ocrRegions('a', 'b');
      const loaded = await load();
      await send(loaded, imagePayload() as never);
      await flush();
      const stats = await send(loaded, { type: 'GET_USAGE_STATS' });
      expect(stats.imagesTranslatedToday).toBe(1);
      expect(stats.translationsToday).toBe(2);
    });

    it('drops regions whose translation failed and keeps the rest', async () => {
      setKey('google', 'test-key');
      ocrReply = ocrRegions('good', 'bad');
      fetchHandlers.push({
        match: (u) => u.includes('googleapis'),
        reply: (_u, init) => {
          const q = JSON.parse(String(init?.body)).q;
          if (q === 'bad') return { ok: false, status: 400, json: async () => ({}) };
          return {
            ok: true,
            status: 200,
            json: async () => ({ data: { translations: [{ translatedText: `T:${q}` }] } }),
          };
        },
      });
      const loaded = await load();
      await send(loaded, imagePayload() as never);
      await flush();

      const [done] = toTab('TRANSLATION_COMPLETE');
      expect(
        done.payload.translations.map((t: { originalText: string }) => t.originalText)
      ).toEqual(['good']);
      expect(done.payload.regions.map((r: { text: string }) => r.text)).toEqual(['good']);
    });

    it("reports the provider's own error when every region fails to translate", async () => {
      setKey('google', 'test-key');
      ocrReply = ocrRegions('x');
      fetchHandlers.push({
        match: (u) => u.includes('googleapis'),
        reply: () => ({ ok: false, status: 400, json: async () => ({}) }),
      });
      const loaded = await load();
      await send(loaded, imagePayload() as never);
      await flush();

      const [error] = toTab('ERROR');
      expect(error.payload.code).toBe('TRANSLATION_FAILED');
      expect(error.payload.error).toBe('Translation failed: Google Translate API error: 400');
      expect(error.payload.details).toEqual({ imageId: 'img-1' });
      expect(toTab('TRANSLATION_COMPLETE')).toHaveLength(0);
    });

    it('asks for a key at once when none is saved, without reading the image', async () => {
      ocrReply = ocrRegions('x');
      const loaded = await load();
      await send(loaded, imagePayload() as never);
      await flush();

      const [error] = toTab('ERROR');
      expect(error.payload.error).toBe(
        'No translation providers configured. Add an API key in Settings.'
      );
      const sentTypes = chromeAny.runtime.sendMessage.mock.calls.map(
        (c: [ExtensionMessage]) => c[0].type
      );
      expect(sentTypes).not.toContain('OFFSCREEN_OCR');
    });

    it('reports NO_TEXT when OCR finds nothing', async () => {
      setKey('google', 'test-key');
      ocrReply = ocrRegions();
      const loaded = await load();
      await send(loaded, imagePayload() as never);
      await flush();
      const [error] = toTab('ERROR');
      expect(error.payload.code).toBe('NO_TEXT');
      expect(error.payload.error).toBe('No text detected in image');
    });

    it('surfaces OCR failures and translates language-data errors into advice', async () => {
      setKey('google', 'test-key');
      const loaded = await load();

      ocrReply = {
        success: false,
        error: 'OCR engine could not load traineddata: Failed to fetch',
      };
      await send(loaded, imagePayload() as never);
      await flush();
      expect(toTab('ERROR')[0].payload.error).toMatch(/Could not load OCR language data/);

      chromeAny.tabs.sendMessage.mockClear();
      ocrReply = { success: false };
      await send(loaded, imagePayload({ imageId: 'img-2' }) as never);
      await flush();
      expect(toTab('ERROR')[0].payload.error).toBe('OCR failed');
    });

    it('reports LIMIT_REACHED with the limit kind when the daily cap is hit', async () => {
      setKey('google', 'test-key');
      ocrReply = ocrRegions('a');
      const loaded = await load();
      await send(loaded, {
        type: 'SETTINGS_UPDATE',
        payload: {
          settings: {
            rateLimits: {
              dailyLimit: 1,
              monthlyLimit: 0,
              requestsPerMinute: 0,
              charactersPerDay: 0,
            },
          },
        },
      } as never);
      local[`usage_${new Date().toISOString().split('T')[0]}`] = { translations: 1 };

      await send(loaded, imagePayload() as never);
      await flush();

      const [error] = toTab('ERROR');
      expect(error.payload.code).toBe('LIMIT_REACHED');
      expect(error.payload.details).toMatchObject({ imageId: 'img-1', limit: 'daily' });
    });

    it('sends results over runtime messaging when the request did not come from a tab', async () => {
      setKey('google', 'test-key');
      ocrReply = ocrRegions('a');
      const loaded = await load();
      await send(loaded, imagePayload() as never, { url: 'chrome-extension://abc/local.html' });
      await flush();

      const runtimeMessages = chromeAny.runtime.sendMessage.mock.calls.map(
        (c: [ExtensionMessage]) => c[0].type
      );
      expect(runtimeMessages).toContain('TRANSLATION_COMPLETE');
      expect(toTab('TRANSLATION_COMPLETE')).toHaveLength(0);
    });

    it('auto-saves the composed image when the setting is on', async () => {
      setKey('google', 'test-key');
      ocrReply = ocrRegions('a');
      const loaded = await load();
      await send(loaded, {
        type: 'SETTINGS_UPDATE',
        payload: { settings: { saveTranslatedImages: true } },
      } as never);

      await send(loaded, imagePayload() as never);
      await flush();

      expect(chromeAny.downloads.download).toHaveBeenCalledWith(
        expect.objectContaining({
          url: 'data:image/png;base64,QUJD',
          saveAs: false,
          filename: expect.stringMatching(/^PanelTranslate\/reader\.example\.com-\d{4}-\d\d-\d\dT/),
        })
      );
    });

    it('creates the offscreen document once and waits for its ping', async () => {
      setKey('google', 'test-key');
      ocrReply = ocrRegions('a');
      const loaded = await load();
      await send(loaded, imagePayload() as never);
      await send(loaded, imagePayload({ imageId: 'img-2' }) as never);
      await flush();
      expect(chromeAny.offscreen.createDocument).toHaveBeenCalledTimes(1);
      expect(chromeAny.offscreen.createDocument).toHaveBeenCalledWith(
        expect.objectContaining({ url: 'offscreen.html' })
      );
    });

    it('reuses an existing offscreen document and tolerates the "single offscreen" race', async () => {
      setKey('google', 'test-key');
      ocrReply = ocrRegions('a');
      chromeAny.offscreen.hasDocument.mockResolvedValue(true);
      let loaded = await load();
      await send(loaded, imagePayload() as never);
      await flush();
      expect(chromeAny.offscreen.createDocument).not.toHaveBeenCalled();
      expect(toTab('TRANSLATION_COMPLETE')).toHaveLength(1);

      chromeAny.tabs.sendMessage.mockClear();
      chromeAny.offscreen.hasDocument.mockResolvedValue(false);
      chromeAny.offscreen.createDocument.mockRejectedValue(
        new Error('Only a single offscreen document may be created')
      );
      loaded = await load();
      await send(loaded, imagePayload() as never);
      await flush();
      expect(toTab('TRANSLATION_COMPLETE')).toHaveLength(1);
    });
  });

  describe('AI image pipeline', () => {
    const aiPayload = {
      type: 'TRANSLATE_IMAGE',
      payload: {
        imageId: 'ai-1',
        source: { kind: 'dataUrl', dataUrl: 'data:image/png;base64,QUJD' },
        naturalWidth: 1000,
        naturalHeight: 2000,
        options: { targetLanguage: 'en', sourceLanguage: 'ja' },
      },
    };

    const enableAi = (loaded: Loaded, extra: Record<string, unknown> = {}) =>
      send(loaded, {
        type: 'SETTINGS_UPDATE',
        payload: { settings: { engineMode: 'ai', ...extra } },
      } as never);

    it('explains that a vision key is needed when none is saved', async () => {
      const loaded = await load();
      await enableAi(loaded);
      await send(loaded, aiPayload as never);
      await flush();
      const [error] = toTab('ERROR');
      expect(error.payload.error).toMatch(/AI mode needs a Gemini, OpenAI, or Claude API key/);
    });

    it('translates through OpenAI when it is the preferred vision provider', async () => {
      setKey('gemini', 'test-key');
      setKey('openai', 'sk-test');
      fetchHandlers.push({
        match: (u) => u.includes('api.openai.com/v1/chat/completions'),
        reply: () => ({
          ok: true,
          status: 200,
          json: async () => ({
            choices: [
              {
                message: {
                  content: '[{"original":"こんにちは","translation":"Hello","box":[0,0,500,500]}]',
                },
              },
            ],
          }),
        }),
      });
      const loaded = await load();
      await enableAi(loaded, { preferredProvider: 'openai' });

      await send(loaded, aiPayload as never);
      await flush();

      const [done] = toTab('TRANSLATION_COMPLETE');
      expect(done.payload.translations[0]).toMatchObject({
        translatedText: 'Hello',
        provider: 'openai',
      });
      expect(done.payload.regions[0].boundingBox).toEqual({ x: 0, y: 0, width: 500, height: 1000 });
      const call = fetchCalls.find((c) => c.url.includes('chat/completions'))!;
      expect(JSON.parse(String(call.init!.body)).messages[0].content[1].image_url.url).toBe(
        'data:image/png;base64,QUJD'
      );
    });

    describe('placing the translations', () => {
      const snap = jest.fn();

      beforeEach(() => {
        snap.mockReset();
        jest.doMock('@core/translation/bubble-snap', () => ({ snapRegionsToBubbles: snap }));
        setKey('openai', 'sk-test');
        fetchHandlers.push({
          match: (u) => u.includes('api.openai.com/v1/chat/completions'),
          reply: () => ({
            ok: true,
            status: 200,
            json: async () => ({
              choices: [
                {
                  message: {
                    content: '[{"original":"a","translation":"b","box":[0,0,500,500]}]',
                  },
                },
              ],
            }),
          }),
        });
      });

      afterEach(() => {
        jest.dontMock('@core/translation/bubble-snap');
      });

      const translate = async () => {
        const loaded = await load();
        await enableAi(loaded, { preferredProvider: 'openai' });
        await send(loaded, aiPayload as never);
        await flush();
        return toTab('TRANSLATION_COMPLETE')[0].payload;
      };

      it('lines the boxes up with the picture that was translated', async () => {
        const moved = { x: 1, y: 2, width: 3, height: 4 };
        snap.mockImplementation(async (_image: Blob, regions: object[]) =>
          regions.map((region) => ({ ...region, boundingBox: moved }))
        );

        const { regions, translations } = await translate();

        expect(regions[0].boundingBox).toEqual(moved);
        expect(translations[0].id).toBe(regions[0].id);
        const [image, , naturalWidth, naturalHeight] = snap.mock.calls[0];
        expect(image).toMatchObject({ type: 'image/png', size: 3 }); // "ABC"
        expect([naturalWidth, naturalHeight]).toEqual([1000, 2000]);
      });

      it("delivers the translation with the model's own boxes when that fails", async () => {
        const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
        snap.mockRejectedValue(new Error('The source image could not be decoded.'));

        const { regions } = await translate();

        expect(regions[0].boundingBox).toEqual({ x: 0, y: 0, width: 500, height: 1000 });
        warn.mockRestore();
      });
    });

    it('falls back to the first provider with a key when the preferred one has none', async () => {
      setKey('anthropic', 'sk-ant-test');
      fetchHandlers.push({
        match: (u) => u.includes('api.anthropic.com/v1/messages'),
        reply: () => ({
          ok: true,
          status: 200,
          json: async () => ({
            content: [
              { type: 'text', text: '[{"original":"a","translation":"b","box":[0,0,10,10]}]' },
            ],
          }),
        }),
      });
      const loaded = await load();
      await enableAi(loaded, { preferredProvider: 'openai' });
      await send(loaded, aiPayload as never);
      await flush();
      expect(toTab('TRANSLATION_COMPLETE')[0].payload.translations[0].provider).toBe('anthropic');
    });

    it('uses Gemini and reports NO_TEXT when the model finds no bubbles', async () => {
      setKey('gemini', 'test-key');
      fetchHandlers.push({
        match: (u) => u.includes('generativelanguage.googleapis.com'),
        reply: () => ({
          ok: true,
          status: 200,
          json: async () => ({ candidates: [{ content: { parts: [{ text: '[]' }] } }] }),
        }),
      });
      const loaded = await load();
      await enableAi(loaded);
      await send(loaded, aiPayload as never);
      await flush();
      expect(toTab('ERROR')[0].payload.code).toBe('NO_TEXT');
    });

    it('downloads URL sources itself, and explains a blocked hotlinked image', async () => {
      setKey('gemini', 'test-key');
      fetchHandlers.push({
        match: (u) => u.startsWith('https://cdn.example.net/'),
        reply: () => ({ ok: false, status: 403 }),
      });
      const loaded = await load();
      await enableAi(loaded);
      await send(loaded, {
        ...aiPayload,
        payload: {
          ...aiPayload.payload,
          source: { kind: 'url', url: 'https://cdn.example.net/1.png' },
        },
      } as never);
      await flush();

      const fetched = fetchCalls.find((c) => c.url === 'https://cdn.example.net/1.png')!;
      expect(fetched.init).toEqual({ credentials: 'omit' });
      expect(toTab('ERROR')[0].payload.error).toMatch(/blocks direct image downloads/);
    });

    it('base64-encodes a downloaded image and keeps its content type', async () => {
      setKey('gemini', 'test-key');
      const bytes = new Uint8Array([65, 66, 67]);
      fetchHandlers.push(
        {
          match: (u) => u.startsWith('https://cdn.example.net/'),
          reply: () => ({
            ok: true,
            status: 200,
            headers: { get: () => 'image/webp; charset=binary' },
            arrayBuffer: async () => bytes.buffer,
          }),
        },
        {
          match: (u) => u.includes('generativelanguage.googleapis.com'),
          reply: () => ({
            ok: true,
            status: 200,
            json: async () => ({
              candidates: [
                {
                  content: {
                    parts: [{ text: '[{"original":"a","translation":"b","box":[0,0,10,10]}]' }],
                  },
                },
              ],
            }),
          }),
        }
      );
      const loaded = await load();
      await enableAi(loaded);
      await send(loaded, {
        ...aiPayload,
        payload: {
          ...aiPayload.payload,
          source: { kind: 'url', url: 'https://cdn.example.net/1.webp' },
        },
      } as never);
      await flush();

      const gemini = fetchCalls.find((c) => c.url.includes('generateContent'))!;
      const part = JSON.parse(String(gemini.init!.body)).contents[0].parts[0];
      expect(part.inline_data).toEqual({ mime_type: 'image/webp', data: 'QUJD' });
    });

    it('returns a deterministic region in test mode without any network', async () => {
      local.pt_test_mode = true;
      const loaded = await load();
      await enableAi(loaded);
      await send(loaded, aiPayload as never);
      await flush();

      const [done] = toTab('TRANSLATION_COMPLETE');
      expect(done.payload.translations[0].translatedText).toBe('[en] TEST');
      expect(fetchCalls).toHaveLength(0);
    });

    test('history records the vision provider that actually translated', async () => {
      setKey('openai', 'sk-test');
      fetchHandlers.push({
        match: (u) => u.includes('api.openai.com/v1/chat/completions'),
        reply: () => ({
          ok: true,
          status: 200,
          json: async () => ({
            choices: [
              {
                message: {
                  content: '[{"original":"a","translation":"b","box":[0,0,10,10]}]',
                },
              },
            ],
          }),
        }),
      });
      const loaded = await load();
      await enableAi(loaded, {
        privacySettings: {
          saveTranslationHistory: true,
          shareUsageData: false,
          enableTelemetry: false,
          cacheTranslations: true,
        },
      });
      await send(loaded, aiPayload as never);
      await flush();
      expect((local.pt_history as Array<{ provider: string }>)[0].provider).toBe('openai');
    });
  });

  describe('SAVE_TRANSLATED_IMAGE', () => {
    const base = {
      source: { kind: 'url', url: 'https://cdn.example.net/1.png' },
      regions: [{ id: 'r' }],
      translations: [{ id: 'r' }],
      pageUrl: 'https://reader.example.com/ch/2',
    };

    it('refuses incomplete payloads', async () => {
      const loaded = await load();
      for (const payload of [
        {},
        { ...base, source: { kind: 'url' } },
        { ...base, regions: 'no' },
        { ...base, translations: undefined },
      ]) {
        expect(await send(loaded, { type: 'SAVE_TRANSLATED_IMAGE', payload } as never)).toEqual({
          success: false,
          error: 'Nothing to save for this image yet',
        });
      }
    });

    it('composes in the offscreen document and downloads the PNG', async () => {
      const loaded = await load();
      const reply = await send(loaded, { type: 'SAVE_TRANSLATED_IMAGE', payload: base } as never);

      expect(reply).toEqual({ success: true });
      const compose = chromeAny.runtime.sendMessage.mock.calls
        .map((c: [ExtensionMessage]) => c[0])
        .find((m: ExtensionMessage) => m.type === 'OFFSCREEN_COMPOSE');
      expect(compose.payload).toMatchObject({ source: base.source, overlay: { fontScale: 1 } });
      expect(chromeAny.downloads.download).toHaveBeenCalledWith({
        url: 'data:image/png;base64,QUJD',
        filename: expect.stringMatching(/^PanelTranslate\/reader\.example\.com-.*\.png$/),
        saveAs: false,
      });
    });

    it('sends the overlay settings along, so the saved image looks like the page', async () => {
      const loaded = await load();
      const overlaySettings = {
        mode: 'overlay',
        backgroundColor: '#112233',
        textColor: '#ffeedd',
        opacity: 0.5,
        fontScale: 1.2,
      };
      await send(loaded, {
        type: 'SETTINGS_UPDATE',
        payload: { settings: { overlaySettings } },
      } as never);
      await send(loaded, { type: 'SAVE_TRANSLATED_IMAGE', payload: base } as never);

      const compose = chromeAny.runtime.sendMessage.mock.calls
        .map((c: [ExtensionMessage]) => c[0])
        .find((m: ExtensionMessage) => m.type === 'OFFSCREEN_COMPOSE');
      expect(compose.payload.overlay).toMatchObject(overlaySettings);
    });

    it('reports a compose failure and does not download', async () => {
      composeReply = { success: false, error: 'canvas exploded' };
      const loaded = await load();
      const reply = await send(loaded, { type: 'SAVE_TRANSLATED_IMAGE', payload: base } as never);
      expect(reply).toEqual({ success: false, error: 'canvas exploded' });
      expect(chromeAny.downloads.download).not.toHaveBeenCalled();
    });

    it('falls back to a generic file name when the page URL is unusable', async () => {
      const loaded = await load();
      await send(loaded, {
        type: 'SAVE_TRANSLATED_IMAGE',
        payload: { ...base, pageUrl: undefined },
      } as never);
      expect(chromeAny.downloads.download.mock.calls[0][0].filename).toMatch(
        /^PanelTranslate\/image-/
      );
    });
  });

  describe('context menus, shortcuts and tab events', () => {
    it('context-menu translate tells the tab which image and target language to use', async () => {
      const loaded = await load();
      await loaded.service.handleContextMenuTranslate(
        { srcUrl: 'https://x.test/a.png' },
        { id: 9 }
      );
      expect(chromeAny.tabs.sendMessage).toHaveBeenCalledWith(9, {
        type: 'TRANSLATE_CONTEXT_IMAGE',
        payload: { srcUrl: 'https://x.test/a.png', targetLanguage: expect.any(String) },
      });
    });

    it('context-menu clicks reach the registered handler by menu id', async () => {
      const loaded = await load();
      loaded.onMenuClick(
        { menuItemId: 'translate-image', srcUrl: 'https://x.test/b.png' },
        { id: 3, url: 'https://x.test/' }
      );
      await flush();
      expect(toTab('TRANSLATE_CONTEXT_IMAGE')).toHaveLength(1);
    });

    it('does nothing for context-menu clicks without a tab', async () => {
      const loaded = await load();
      await loaded.service.handleContextMenuTranslate({ srcUrl: 'x' }, undefined);
      await loaded.service.handleAutoTranslateSite({}, undefined);
      expect(chromeAny.tabs.sendMessage).not.toHaveBeenCalled();
    });

    it('adds the site of the page to the list once, and starts there each time', async () => {
      const loaded = await load();
      const tab = { id: 4, url: 'https://manga.example.org/read/1' };
      chromeAny.tabs.query.mockResolvedValue([tab]);
      await loaded.service.handleAutoTranslateSite({}, tab);
      await loaded.service.handleAutoTranslateSite({}, tab);

      const { autoTranslateSites } = await send(loaded, { type: 'GET_SETTINGS' });
      expect(autoTranslateSites).toEqual(['manga.example.org']);
      // Open pages hear about the new list, so that Settings and pages agree.
      expect(toTab('SETTINGS_CHANGED')).toHaveLength(1);
      expect(toTab('AUTO_TRANSLATE_ENABLED')).toHaveLength(2);
    });

    it('keeps the sites that are in the list already', async () => {
      const loaded = await load();
      await send(loaded, {
        type: 'SETTINGS_UPDATE',
        payload: { settings: { autoTranslateSites: ['first.example.org'] } },
      } as never);
      await loaded.service.handleAutoTranslateSite({}, { id: 4, url: 'https://second.test/a' });
      const { autoTranslateSites } = await send(loaded, { type: 'GET_SETTINGS' });
      expect(autoTranslateSites).toEqual(['first.example.org', 'second.test']);
    });

    it.each(['chrome://extensions/', 'file:///home/me/page.html'])(
      'does not add %s, which has no site',
      async (url) => {
        const loaded = await load();
        await loaded.service.handleAutoTranslateSite({}, { id: 4, url });
        expect((await send(loaded, { type: 'GET_SETTINGS' })).autoTranslateSites).toEqual([]);
        expect(chromeAny.tabs.sendMessage).not.toHaveBeenCalled();
      }
    );

    it.each([
      ['toggle-auto-translate', 'TOGGLE_AUTO_TRANSLATE'],
      ['translate-current-image', 'TRANSLATE_CURRENT_IMAGE'],
      ['show-hide-original', 'TOGGLE_ORIGINAL_VIEW'],
    ])('keyboard command %s messages the active tab with %s', async (command, type) => {
      const loaded = await load();
      chromeAny.tabs.query.mockResolvedValue([{ id: 12 }]);
      loaded.onCommand(command);
      await flush();
      expect(chromeAny.tabs.query).toHaveBeenCalledWith({ active: true, currentWindow: true });
      expect(chromeAny.tabs.sendMessage).toHaveBeenCalledWith(12, { type });
    });

    it('ignores shortcuts when there is no active tab or the command is unknown', async () => {
      const loaded = await load();
      chromeAny.tabs.query.mockResolvedValue([]);
      loaded.onCommand('toggle-auto-translate');
      loaded.onCommand('something-else');
      await flush();
      expect(chromeAny.tabs.sendMessage).not.toHaveBeenCalled();
    });
  });
});
