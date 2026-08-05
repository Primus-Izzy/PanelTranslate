import { MessageRouter } from '@extension/background/message-router';
import { SessionManager } from '@extension/background/session-manager';
import { SettingsManager } from '@extension/background/settings-manager';
import { ContextMenuManager } from '@extension/background/context-menu-manager';
import { NotificationManager } from '@extension/background/notification-manager';

// Mock chrome APIs
const mockChrome = global.chrome;

describe('MessageRouter', () => {
  let router: MessageRouter;

  beforeEach(() => {
    router = new MessageRouter();
  });

  describe('register and route', () => {
    it('should register and execute message handlers', async () => {
      const mockHandler = jest.fn().mockResolvedValue('test response');
      const mockMessage = { type: 'TEST_MESSAGE' };
      const mockSender = { tab: { id: 1 } };
      const mockSendResponse = jest.fn();

      router.register('TEST_MESSAGE', mockHandler);

      await router.route(mockMessage, mockSender, mockSendResponse);

      expect(mockHandler).toHaveBeenCalledWith(mockMessage, mockSender, mockSendResponse);
      expect(mockSendResponse).toHaveBeenCalledWith('test response');
    });

    it('should handle multiple handlers for same message type', async () => {
      const handler1 = jest.fn().mockResolvedValue('response1');
      const handler2 = jest.fn().mockResolvedValue('response2');
      const mockMessage = { type: 'TEST_MESSAGE' };
      const mockSender = { tab: { id: 1 } };
      const mockSendResponse = jest.fn();

      router.register('TEST_MESSAGE', handler1);
      router.register('TEST_MESSAGE', handler2);

      await router.route(mockMessage, mockSender, mockSendResponse);

      expect(handler1).toHaveBeenCalled();
      expect(handler2).toHaveBeenCalled();
      expect(mockSendResponse).toHaveBeenCalledWith(['response1', 'response2']);
    });

    it('should handle handler errors gracefully', async () => {
      const failingHandler = jest.fn().mockRejectedValue(new Error('Handler failed'));
      const successHandler = jest.fn().mockResolvedValue('success');
      const mockMessage = { type: 'TEST_MESSAGE' };
      const mockSender = { tab: { id: 1 } };
      const mockSendResponse = jest.fn();

      router.register('TEST_MESSAGE', failingHandler);
      router.register('TEST_MESSAGE', successHandler);

      await router.route(mockMessage, mockSender, mockSendResponse);

      expect(mockSendResponse).toHaveBeenCalledWith(['success']);
    });

    it('should handle unknown message types', async () => {
      const mockMessage = { type: 'UNKNOWN_MESSAGE' };
      const mockSender = { tab: { id: 1 } };
      const mockSendResponse = jest.fn();

      await router.route(mockMessage, mockSender, mockSendResponse);

      expect(mockSendResponse).toHaveBeenCalledWith({
        error: 'Unknown message type: UNKNOWN_MESSAGE'
      });
    });
  });

  describe('unregister', () => {
    it('should unregister handlers', () => {
      const handler = jest.fn();
      
      router.register('TEST_MESSAGE', handler);
      expect(router.hasHandler('TEST_MESSAGE')).toBe(true);
      
      router.unregister('TEST_MESSAGE', handler);
      expect(router.hasHandler('TEST_MESSAGE')).toBe(false);
    });
  });

  describe('utility methods', () => {
    it('should return registered message types', () => {
      router.register('TYPE1', jest.fn());
      router.register('TYPE2', jest.fn());

      const types = router.getRegisteredTypes();
      expect(types).toContain('TYPE1');
      expect(types).toContain('TYPE2');
    });

    it('should check if handler exists', () => {
      expect(router.hasHandler('NON_EXISTENT')).toBe(false);
      
      router.register('EXISTS', jest.fn());
      expect(router.hasHandler('EXISTS')).toBe(true);
    });
  });
});

describe('SessionManager', () => {
  let sessionManager: SessionManager;

  beforeEach(() => {
    sessionManager = new SessionManager();
  });

  describe('session lifecycle', () => {
    it('should create a new session', () => {
      const session = sessionManager.createSession(123, 'https://example.com');

      expect(session).toMatchObject({
        sessionId: expect.any(String),
        tabId: 123,
        url: 'https://example.com',
        imageElements: expect.any(Map),
        translations: expect.any(Map),
        status: 'active',
        startTime: expect.any(Date),
        settings: expect.any(Object)
      });
    });

    it('should get existing session', () => {
      const session = sessionManager.createSession(123, 'https://example.com');
      const retrieved = sessionManager.getSession(123);

      expect(retrieved).toBe(session);
    });

    it('should end session', () => {
      sessionManager.createSession(123, 'https://example.com');
      
      sessionManager.endSession(123);
      
      expect(sessionManager.getSession(123)).toBeUndefined();
    });

    it('should pause and resume session', () => {
      const session = sessionManager.createSession(123, 'https://example.com');
      
      sessionManager.pauseSession(123);
      expect(session.status).toBe('paused');
      
      sessionManager.resumeSession(123);
      expect(session.status).toBe('active');
    });
  });

  describe('session data management', () => {
    it('should update session settings', () => {
      const session = sessionManager.createSession(123, 'https://example.com');
      
      sessionManager.updateSessionSettings(123, {
        autoTranslate: true,
        targetLanguage: 'ja'
      });

      expect(session.settings.autoTranslate).toBe(true);
      expect(session.settings.targetLanguage).toBe('ja');
    });

    it('should add images and translations to session', () => {
      const session = sessionManager.createSession(123, 'https://example.com');
      const mockImage = global.TestUtils.createMockImage();
      const mockTranslations = [global.TestUtils.createMockTranslation()];

      sessionManager.addImageToSession(123, 'img1', mockImage as any);
      sessionManager.addTranslationToSession(123, 'img1', mockTranslations);

      expect(session.imageElements.has('img1')).toBe(true);
      expect(session.translations.has('img1')).toBe(true);
    });
  });

  describe('session statistics', () => {
    it('should get session stats', () => {
      sessionManager.createSession(123, 'https://example.com');
      
      const stats = sessionManager.getSessionStats(123);
      
      expect(stats).toMatchObject({
        sessionId: expect.any(String),
        duration: expect.any(Number),
        imagesProcessed: 0,
        translationsCompleted: 0,
        status: 'active',
        url: 'https://example.com'
      });
    });

    it('should get overall statistics', () => {
      sessionManager.createSession(123, 'https://example.com');
      sessionManager.createSession(456, 'https://another.com');

      expect(sessionManager.getSessionCount()).toBe(2);
      expect(sessionManager.getTranslationCount()).toBe(0);
    });

    it('should clear inactive sessions', () => {
      const session1 = sessionManager.createSession(123, 'https://example.com');
      const session2 = sessionManager.createSession(456, 'https://another.com');
      
      session1.status = 'completed';
      
      sessionManager.clearInactiveSessions();
      
      expect(sessionManager.getSessionCount()).toBe(1);
      expect(sessionManager.getSession(123)).toBeUndefined();
      expect(sessionManager.getSession(456)).toBeDefined();
    });
  });
});

describe('SettingsManager', () => {
  let settingsManager: SettingsManager;

  beforeEach(() => {
    settingsManager = new SettingsManager();
    mockChrome.storage.sync.get.mockClear();
    mockChrome.storage.sync.set.mockClear();
  });

  describe('settings management', () => {
    it('should load default settings when no stored settings exist', async () => {
      mockChrome.storage.sync.get.mockResolvedValue({});

      const settings = await settingsManager.loadSettings();

      expect(settings).toMatchObject({
        defaultLanguage: 'en',
        autoTranslateEnabled: false,
        preferredProvider: 'google'
      });
    });

    it('should merge stored settings with defaults', async () => {
      const storedSettings = {
        defaultLanguage: 'ja',
        autoTranslateEnabled: true
      };
      mockChrome.storage.sync.get.mockResolvedValue({
        paneltranslate_settings: storedSettings
      });

      const settings = await settingsManager.loadSettings();

      expect(settings.defaultLanguage).toBe('ja');
      expect(settings.autoTranslateEnabled).toBe(true);
      expect(settings.preferredProvider).toBe('google'); // Default value
    });

    it('should update settings', async () => {
      mockChrome.storage.sync.set.mockResolvedValue(undefined);
      
      await settingsManager.loadSettings();
      await settingsManager.updateSettings({
        defaultLanguage: 'ko',
        autoTranslateEnabled: true
      });

      expect(mockChrome.storage.sync.set).toHaveBeenCalledWith({
        paneltranslate_settings: expect.objectContaining({
          defaultLanguage: 'ko',
          autoTranslateEnabled: true
        })
      });
    });

    it('should reset settings to defaults', async () => {
      mockChrome.storage.sync.set.mockResolvedValue(undefined);
      
      await settingsManager.resetSettings();

      expect(mockChrome.storage.sync.set).toHaveBeenCalledWith({
        paneltranslate_settings: expect.objectContaining({
          defaultLanguage: 'en',
          autoTranslateEnabled: false,
          preferredProvider: 'google'
        })
      });
    });
  });

  describe('import/export', () => {
    it('should export settings as JSON', async () => {
      await settingsManager.loadSettings();
      
      const exported = await settingsManager.exportSettings();
      const parsed = JSON.parse(exported);

      expect(parsed).toMatchObject({
        defaultLanguage: expect.any(String),
        autoTranslateEnabled: expect.any(Boolean),
        preferredProvider: expect.any(String)
      });
    });

    it('should import valid settings', async () => {
      const settingsToImport = {
        defaultLanguage: 'fr',
        autoTranslateEnabled: true,
        preferredProvider: 'deepl'
      };
      const settingsJson = JSON.stringify(settingsToImport);
      mockChrome.storage.sync.set.mockResolvedValue(undefined);

      await settingsManager.importSettings(settingsJson);

      expect(mockChrome.storage.sync.set).toHaveBeenCalledWith({
        paneltranslate_settings: expect.objectContaining(settingsToImport)
      });
    });

    it('should reject invalid JSON during import', async () => {
      await expect(settingsManager.importSettings('invalid json'))
        .rejects.toThrow('Invalid settings format');
    });
  });

  describe('site-specific settings', () => {
    it('should get site settings', async () => {
      await settingsManager.loadSettings();
      
      const siteSettings = await settingsManager.getSiteSettings('example.com');
      
      expect(siteSettings).toBeDefined();
    });

    it('should update site settings', async () => {
      mockChrome.storage.sync.set.mockResolvedValue(undefined);
      await settingsManager.loadSettings();
      
      await settingsManager.updateSiteSettings('example.com', {
        autoTranslate: true
      });

      expect(mockChrome.storage.sync.set).toHaveBeenCalled();
    });
  });

  describe('usage tracking', () => {
    beforeEach(() => {
      mockChrome.storage.local.get.mockClear();
      mockChrome.storage.local.set.mockClear();
    });

    it('should increment usage counters', async () => {
      const today = new Date().toISOString().split('T')[0];
      mockChrome.storage.local.get.mockResolvedValue({});
      mockChrome.storage.local.set.mockResolvedValue(undefined);

      await settingsManager.incrementUsageCounter('translation');

      expect(mockChrome.storage.local.set).toHaveBeenCalledWith({
        [`usage_${today}`]: { translations: 1, ocr: 0, api_calls: 0 }
      });
    });

    it('should get usage statistics', async () => {
      const today = new Date().toISOString().split('T')[0];
      const mockUsage = { translations: 5, ocr: 3, api_calls: 8 };
      mockChrome.storage.local.get.mockResolvedValue({
        [`usage_${today}`]: mockUsage
      });

      const stats = await settingsManager.getUsageStats();

      expect(stats).toEqual(mockUsage);
    });

    it('should clear usage history', async () => {
      mockChrome.storage.local.get.mockResolvedValue({
        'usage_2024-01-01': {},
        'usage_2024-01-02': {},
        'other_data': {}
      });
      mockChrome.storage.local.remove.mockResolvedValue(undefined);

      await settingsManager.clearUsageHistory();

      expect(mockChrome.storage.local.remove).toHaveBeenCalledWith([
        'usage_2024-01-01',
        'usage_2024-01-02'
      ]);
    });
  });
});

describe('ContextMenuManager', () => {
  let contextMenuManager: ContextMenuManager;

  const sampleItem = (id: string, title: string) => ({
    id,
    title,
    contexts: ['image'] as chrome.contextMenus.ContextType[],
    onclick: jest.fn()
  });

  beforeEach(() => {
    contextMenuManager = new ContextMenuManager();
    mockChrome.contextMenus.create.mockClear();
    mockChrome.contextMenus.removeAll.mockClear();
  });

  describe('installation', () => {
    it('clears whatever is already there, then creates the registered items', async () => {
      contextMenuManager.register(sampleItem('translate-image', 'Translate with PanelTranslate'));

      await contextMenuManager.install();

      expect(mockChrome.contextMenus.removeAll).toHaveBeenCalled();
      expect(mockChrome.contextMenus.create).toHaveBeenCalledWith(
        expect.objectContaining({
          id: 'translate-image',
          title: 'Translate with PanelTranslate',
          contexts: ['image']
        }),
        // The callback is where creation failures surface; create() reports
        // them through runtime.lastError rather than throwing.
        expect.any(Function)
      );
    });

    it('registering alone does not touch the browser', () => {
      contextMenuManager.register(sampleItem('translate-image', 'Translate with PanelTranslate'));

      expect(mockChrome.contextMenus.create).not.toHaveBeenCalled();
      expect(mockChrome.contextMenus.removeAll).not.toHaveBeenCalled();
    });

    // The regression this guards: menus belong to the browser and outlive the
    // service worker, so creating them again on a later wake threw "Cannot
    // create item with duplicate id translate-image".
    it('installs once however many times it is asked', async () => {
      contextMenuManager.register(sampleItem('translate-image', 'Translate with PanelTranslate'));

      await contextMenuManager.install();
      await contextMenuManager.install();
      await contextMenuManager.install();

      expect(mockChrome.contextMenus.removeAll).toHaveBeenCalledTimes(1);
      expect(mockChrome.contextMenus.create).toHaveBeenCalledTimes(1);
    });

    it('subscribes to clicks while constructing, not while installing', () => {
      // MV3 only routes an event to a dormant worker when the listener was
      // attached as the worker script was first evaluated.
      expect(mockChrome.contextMenus.onClicked.addListener).toHaveBeenCalled();
    });
  });

  describe('menu management', () => {
    it('should remove menu items', async () => {
      mockChrome.contextMenus.remove.mockResolvedValue(undefined);

      await contextMenuManager.removeMenuItem('test-item');

      expect(mockChrome.contextMenus.remove).toHaveBeenCalledWith('test-item');
    });

    it('should update menu items', async () => {
      mockChrome.contextMenus.update.mockResolvedValue(undefined);

      await contextMenuManager.updateMenuItem('test-item', {
        title: 'Updated Title'
      });

      expect(mockChrome.contextMenus.update).toHaveBeenCalledWith(
        'test-item',
        { title: 'Updated Title' }
      );
    });
  });

  describe('menu state updates', () => {
    it('should update auto-translate menu state', async () => {
      mockChrome.contextMenus.update.mockResolvedValue(undefined);

      await contextMenuManager.updateAutoTranslateMenuState('example.com', true);

      // Targets the item the background actually registers. It used to name
      // 'toggle-auto-translate', which only ever existed in the competing
      // menu definition that has since been removed.
      expect(mockChrome.contextMenus.update).toHaveBeenCalledWith(
        'auto-translate-site',
        { title: 'Disable auto-translate for example.com' }
      );
    });

    it('should set menu visibility', async () => {
      contextMenuManager.register(sampleItem('test-item', 'Test'));
      mockChrome.contextMenus.update.mockResolvedValue(undefined);

      await contextMenuManager.setMenuItemsVisibility(false);

      expect(mockChrome.contextMenus.update).toHaveBeenCalledWith(
        expect.any(String),
        { visible: false }
      );
    });
  });
});

describe('NotificationManager', () => {
  let notificationManager: NotificationManager;

  beforeEach(() => {
    notificationManager = new NotificationManager();
    mockChrome.notifications.create.mockClear();
    mockChrome.notifications.clear.mockClear();
  });

  describe('basic notifications', () => {
    it('should show success notification', async () => {
      mockChrome.notifications.create.mockResolvedValue('notification-id');

      const id = await notificationManager.showSuccess('Success!', 'Operation completed');

      expect(mockChrome.notifications.create).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({
          type: 'basic',
          title: 'Success!',
          message: 'Operation completed',
          iconUrl: '/icons/icon-48.png'
        })
      );
      expect(id).toEqual(expect.any(String));
    });

    it('should show error notification', async () => {
      mockChrome.notifications.create.mockResolvedValue('notification-id');

      const id = await notificationManager.showError('Error!', 'Something went wrong');

      expect(mockChrome.notifications.create).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({
          type: 'basic',
          title: 'Error!',
          message: 'Something went wrong',
          requireInteraction: true
        })
      );
      expect(id).toEqual(expect.any(String));
    });

    it('should show progress notification', async () => {
      mockChrome.notifications.create.mockResolvedValue('notification-id');

      const id = await notificationManager.showProgress('Processing...', 'Please wait', 50);

      expect(mockChrome.notifications.create).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({
          type: 'progress',
          title: 'Processing...',
          message: 'Please wait',
          progress: 50
        })
      );
    });
  });

  describe('specialized notifications', () => {
    it('should show translation complete notification', async () => {
      mockChrome.notifications.create.mockResolvedValue('notification-id');

      const id = await notificationManager.showTranslationComplete(3, 10);

      expect(mockChrome.notifications.create).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({
          title: 'Translation Complete',
          message: 'Translated 10 text regions in 3 images',
          buttons: expect.arrayContaining([
            { title: 'View Results' },
            { title: 'Dismiss' }
          ])
        })
      );
    });

    it('should show rate limit warning', async () => {
      mockChrome.notifications.create.mockResolvedValue('notification-id');
      const resetTime = new Date();

      const id = await notificationManager.showRateLimitWarning(5, resetTime);

      expect(mockChrome.notifications.create).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({
          title: 'Rate Limit Warning',
          message: expect.stringContaining('You have 5 translation requests remaining'),
          buttons: expect.arrayContaining([
            { title: 'Upgrade to Pro' },
            { title: 'View Usage' }
          ])
        })
      );
    });
  });

  describe('notification management', () => {
    it('should update progress notification', async () => {
      mockChrome.notifications.update.mockResolvedValue(undefined);

      await notificationManager.updateProgress('notification-id', 75, 'Almost done...');

      expect(mockChrome.notifications.update).toHaveBeenCalledWith(
        'notification-id',
        {
          type: 'progress',
          progress: 75,
          message: 'Almost done...'
        }
      );
    });

    it('should clear individual notification', async () => {
      mockChrome.notifications.clear.mockResolvedValue(true);

      await notificationManager.clearNotification('notification-id');

      expect(mockChrome.notifications.clear).toHaveBeenCalledWith('notification-id');
    });

    it('should clear all notifications', async () => {
      mockChrome.notifications.clear.mockResolvedValue(true);
      
      // Mock some active notifications
      notificationManager['notifications'].set('id1', {} as any);
      notificationManager['notifications'].set('id2', {} as any);

      await notificationManager.clearAllNotifications();

      expect(mockChrome.notifications.clear).toHaveBeenCalledTimes(2);
    });
  });

  describe('settings and configuration', () => {
    it('should update notification settings', () => {
      notificationManager.updateSettings({
        enabled: false,
        showSuccess: false
      });

      expect(notificationManager['settings'].enabled).toBe(false);
      expect(notificationManager['settings'].showSuccess).toBe(false);
    });

    it('should respect disabled settings', async () => {
      notificationManager.updateSettings({ enabled: false });

      const id = await notificationManager.showSuccess('Test', 'Message');

      expect(id).toBe('');
      expect(mockChrome.notifications.create).not.toHaveBeenCalled();
    });
  });
});