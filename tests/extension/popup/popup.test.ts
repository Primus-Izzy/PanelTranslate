/**
 * Opens the real popup (popup.html and its script) on a tab and uses it the way
 * a reader does. The background and the page behind it answer from here.
 */
import * as fs from 'fs';
import * as path from 'path';
import { URL as RealURL } from 'url';
import type { ExtensionMessage } from '@core/types';

const chromeAny = chrome as unknown as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const read = (file: string) =>
  fs.readFileSync(path.join(__dirname, '../../../src/extension', file), 'utf8');
const bodyMarkup = /<body>([\s\S]*)<\/body>/
  .exec(read('popup/popup.html'))![1]
  .replace(/<script[\s\S]*?<\/script>/g, '');

const flush = async () => {
  for (let i = 0; i < 40; i++) await Promise.resolve();
  await new Promise((resolve) => setTimeout(resolve, 0));
};

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const textOf = (id: string) => $(id).textContent!.replace(/\s+/g, ' ').trim();

describe('popup', () => {
  const mockedURL = global.URL;
  const settings = () => ({
    defaultLanguage: 'en',
    preferredProvider: 'google',
    overlaySettings: { mode: 'overlay', opacity: 0.7, fontScale: 1.2 },
    rateLimits: { dailyLimit: 100 },
    privacySettings: {},
    autoTranslateSites: ['other.example'],
  });

  let saved: Record<string, unknown>;
  let updates: Record<string, unknown>[];
  let updateReply: Record<string, unknown>;
  /** What the page in the tab answers; undefined when its script cannot be reached. */
  let page: Record<string, unknown> | undefined;
  let toPage: string[];

  async function open(url = 'https://reader.example/chapter/1') {
    document.body.innerHTML = bodyMarkup;
    chromeAny.tabs.query.mockResolvedValue([{ id: 7, url }]);

    // Start it by hand: a real DOMContentLoaded would start the popups of earlier tests too.
    const listen = jest.spyOn(document, 'addEventListener');
    jest.isolateModules(() => {
      require('@extension/popup/index');
    });
    const start = listen.mock.calls.find(([type]) => type === 'DOMContentLoaded')![1] as () => void;
    listen.mockRestore();
    start();
    await flush();
  }

  async function choose(id: string, value: string) {
    $<HTMLSelectElement>(id).value = value;
    $(id).dispatchEvent(new Event('change'));
    await flush();
  }

  beforeEach(() => {
    global.URL = RealURL as unknown as typeof URL;
    saved = settings();
    updates = [];
    updateReply = { success: true };
    page = {
      success: true,
      processableImages: 5,
      primaryImages: 3,
      translatedImages: 0,
      translatedTexts: 0,
    };
    toPage = [];

    chromeAny.runtime.lastError = undefined;
    chromeAny.runtime.sendMessage.mockImplementation(
      (message: ExtensionMessage, callback: (reply: unknown) => void) => {
        if (message.type === 'GET_SETTINGS') return callback(saved);
        if (message.type === 'GET_USAGE_STATS') return callback({ imagesTranslatedToday: 4 });
        if (message.type === 'SETTINGS_UPDATE') {
          updates.push((message.payload as { settings: Record<string, unknown> }).settings);
          return callback(updateReply);
        }
        // What the background's router says to a message that it does not know.
        return callback({ error: `Unknown message type: ${message.type}` });
      }
    );
    chromeAny.tabs.sendMessage.mockImplementation(
      async (tabId: number, message: { type: string }) => {
        expect(tabId).toBe(7);
        toPage.push(message.type);
        if (!page) throw new Error('Receiving end does not exist');
        return message.type === 'GET_PAGE_INFO' ? page : { success: true };
      }
    );
  });

  afterEach(() => {
    global.URL = mockedURL;
    chromeAny.tabs.query.mockReset();
    chromeAny.tabs.sendMessage.mockReset();
    chromeAny.runtime.sendMessage.mockReset();
  });

  describe('about the page', () => {
    it('counts what there is to translate and what has been translated', async () => {
      page = { ...page, translatedImages: 2, translatedTexts: 9 };
      await open();
      expect(textOf('translatePage')).toBe('Translate Page (3 images)');
      expect(textOf('pageStats')).toBe('Images: 2 Texts: 9');
      expect(textOf('pageInfo')).toBe('reader.example Auto-translate: Disabled');
    });

    it('says when nothing has been translated', async () => {
      await open();
      expect(textOf('pageStats')).toBe('Nothing yet');
    });

    it('asks for a refresh when the page does not answer', async () => {
      page = undefined;
      await open();
      expect(textOf('translatePage')).toBe('Refresh the page to activate');
      expect($<HTMLButtonElement>('translatePage').disabled).toBe(true);
      expect(textOf('pageStats')).toBe('Nothing yet');
    });

    it('Translate Page reports when the page is done, with the new numbers', async () => {
      await open();
      let finish: () => void = () => undefined;
      chromeAny.tabs.sendMessage.mockImplementationOnce(
        () => new Promise((resolve) => (finish = () => resolve({ success: true })))
      );
      $('translatePage').click();
      await flush();
      expect(textOf('translatePage')).toBe('Translating...');
      expect(textOf('notifications')).toBe('');

      page = { ...page, translatedImages: 3, translatedTexts: 14 };
      finish();
      await flush();
      expect(textOf('notifications')).toBe('Page translation finished');
      expect(textOf('pageStats')).toBe('Images: 3 Texts: 14');
      expect(textOf('translatePage')).toBe('Translate Page (3 images)');
    });

    it('the refresh button asks the page again', async () => {
      await open();
      page = { ...page, translatedImages: 1, translatedTexts: 6 };
      $('refreshStats').click();
      await flush();
      expect(textOf('pageStats')).toBe('Images: 1 Texts: 6');
    });

    it('shows the images of today against the daily limit, if there is one', async () => {
      await open();
      expect(textOf('usageStats')).toBe('Daily Usage 4/100 images');
      saved = { ...settings(), rateLimits: { dailyLimit: 0 } };
      await open();
      expect(textOf('usageStats')).toBe('Daily Usage 4 images (no daily limit)');
    });
  });

  describe('the auto-translate switch', () => {
    const toggle = () => $<HTMLInputElement>('autoTranslateToggle');

    it('puts this site on the list and takes it off, and leaves the others alone', async () => {
      await open();
      expect(toggle().checked).toBe(false);

      toggle().click();
      await flush();
      expect(updates).toEqual([{ autoTranslateSites: ['other.example', 'reader.example'] }]);
      expect(textOf('pageInfo')).toBe('reader.example Auto-translate: Enabled');

      toggle().click();
      await flush();
      expect(updates[1]).toEqual({ autoTranslateSites: ['other.example'] });
      expect(textOf('pageInfo')).toBe('reader.example Auto-translate: Disabled');
    });

    it('is on for a site that is on the list', async () => {
      await open('https://other.example/');
      expect(toggle().checked).toBe(true);
    });

    it("cannot be used on the browser's own pages", async () => {
      await open('chrome://extensions/');
      expect(toggle().disabled).toBe(true);
      expect(toPage).toEqual([]);
    });

    it('goes back when the change could not be saved', async () => {
      await open();
      updateReply = { error: 'Message processing failed' };
      toggle().click();
      await flush();
      expect(toggle().checked).toBe(false);
      expect(textOf('notifications')).toBe('Failed to update auto-translate setting');
    });
  });

  describe('the settings in it', () => {
    it('changes the display mode and keeps the other overlay settings', async () => {
      await open();
      await choose('overlayMode', 'side-by-side');
      expect(updates).toEqual([
        { overlaySettings: { mode: 'side-by-side', opacity: 0.7, fontScale: 1.2 } },
      ]);
      expect(textOf('notifications')).toBe('Display mode changed to Side by Side');
    });

    it('changes the target language and the provider', async () => {
      await open();
      await choose('targetLanguage', 'th');
      await choose('translationProvider', 'openai');
      expect(updates).toEqual([{ defaultLanguage: 'th' }, { preferredProvider: 'openai' }]);
      expect(textOf('notifications')).toBe(
        'Target language changed to ThaiTranslation provider changed to OpenAI'
      );
    });

    it('offers every target language that Settings has, as does the local page', async () => {
      const languages = (file: string, id: string) => {
        const list = new RegExp(`<select[^>]*id="${id}"[^>]*>([\\s\\S]*?)</select>`).exec(
          read(file)
        )![1];
        return [...list.matchAll(/value="([^"]+)"[^>]*>([^<]+)</g)].map(([, code, name]) => [
          code,
          name,
        ]);
      };
      const all = languages('options/options.html', 'defaultLanguage');
      expect(all).toHaveLength(15);
      expect(languages('popup/popup.html', 'targetLanguage')).toEqual(all);
      expect(languages('local/local.html', 'targetLanguage')).toEqual(all);

      saved = { ...settings(), defaultLanguage: 'zh-tw' };
      await open();
      expect($<HTMLSelectElement>('targetLanguage').value).toBe('zh-tw');
    });
  });
});
