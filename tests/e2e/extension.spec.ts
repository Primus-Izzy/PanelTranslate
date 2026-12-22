import { test, expect, chromium, BrowserContext, Page, Worker } from '@playwright/test';
import * as http from 'http';
import * as fs from 'fs';
import * as path from 'path';

/**
 * End-to-end pipeline test.
 *
 * Loads the built extension into a real Chromium, serves a fixture page with a
 * text image from a local server, points Tesseract's traineddata at that same
 * server, enables the deterministic passthrough translation provider
 * (pt_test_mode), and drives the real path a user hits:
 * context-menu message -> content script -> background -> offscreen OCR ->
 * translation engine -> overlay rendered on the page + history recorded.
 */

const DIST = path.resolve(__dirname, '../../dist');
const FIXTURES = path.resolve(__dirname, 'fixtures');
const PORT = 8787;

/** Pages that show manga.png in the ways that comic readers show theirs. */
const READERS: Record<string, string> = {
  // Keeps every page of the chapter in the document and shows one of them.
  '/hidden-pages.html': `<style>img{display:none} img.now{display:block;margin:auto}</style>
    <img id="panel" class="now" src="/manga.png"><img id="next" src="/manhwa.png">`,
  '/late.html': `<img id="above" style="display:block"><img id="panel" src="/manga.png" width="600">`,
  '/inner-scroll.html': `<h1>Site</h1><div id="reader" style="height:400px;width:700px;overflow:auto">
    <img src="/manhwa.png" width="600"><img id="panel" src="/manga.png" width="600"></div>`,
  '/menu.html': `<style>body{margin:0} header{position:sticky;top:0;height:70px;z-index:5}</style>
    <header>Menu</header><img id="panel" src="/manga.png" style="display:block">
    <div style="height:2000px"></div>`,
  '/scaled.html': `<div style="transform:scale(.6);transform-origin:0 0;margin:30px">
    <img id="panel" src="/manga.png"></div>`,
};

let server: http.Server;
let context: BrowserContext;
let extensionId = '';

function serveFixtures(): Promise<void> {
  const types: Record<string, string> = {
    '.html': 'text/html',
    '.png': 'image/png',
    '.gz': 'application/gzip',
  };

  server = http.createServer((req, res) => {
    const urlPath = (req.url ?? '/').split('?')[0];
    if (READERS[urlPath]) {
      res.writeHead(200, { 'Content-Type': 'text/html' });
      res.end(`<!DOCTYPE html><meta charset="UTF-8"><body>${READERS[urlPath]}`);
      return;
    }
    const rel = urlPath === '/' ? '/page.html' : urlPath;
    const filePath = path.join(FIXTURES, rel);

    if (!filePath.startsWith(FIXTURES) || !fs.existsSync(filePath)) {
      res.writeHead(404);
      res.end('not found');
      return;
    }

    res.writeHead(200, {
      'Content-Type': types[path.extname(filePath)] ?? 'application/octet-stream',
      'Access-Control-Allow-Origin': '*',
    });
    fs.createReadStream(filePath).pipe(res);
  });

  return new Promise((resolve) => server.listen(PORT, '127.0.0.1', resolve));
}

/** True when the worker is running and its extension bindings are attached. */
async function workerIsLive(worker: Worker): Promise<boolean> {
  try {
    return await worker.evaluate(() => typeof chrome?.storage?.local?.set === 'function');
  } catch {
    return false;
  }
}

/**
 * An MV3 service worker is torn down whenever it goes idle, which leaves
 * Playwright holding a dead Worker: evaluate() on it either rejects outright
 * ("Target ... has been closed") or lands somewhere without `chrome.storage`.
 * Loading any extension page restarts the worker, so do that and wait for a
 * handle that answers before handing one back.
 */
async function getServiceWorker(): Promise<Worker> {
  let worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'));
  if (await workerIsLive(worker)) return worker;

  const extension = new URL(worker.url()).host;
  const waker = await context.newPage();
  await waker.goto(`chrome-extension://${extension}/options.html`).catch(() => undefined);

  for (let attempt = 0; attempt < 20; attempt++) {
    worker = context.serviceWorkers()[0] ?? worker;
    if (await workerIsLive(worker)) break;
    await waker.waitForTimeout(250);
  }

  await waker.close().catch(() => undefined);
  return worker;
}

/**
 * Evaluate in the extension's service worker, surviving an idle teardown.
 *
 * Checking liveness once is not enough: an MV3 worker can go idle between the
 * check and the call, which showed up as an intermittent
 * "Cannot read properties of undefined (reading 'local')" from beforeAll.
 * Re-acquire a live worker and try again rather than failing the run.
 */
async function evaluateInWorker<Arg, Result>(
  fn: (arg: Arg) => Result | Promise<Result>,
  arg: Arg,
  attempts = 3
): Promise<Result> {
  let lastError: unknown;
  for (let attempt = 0; attempt < attempts; attempt++) {
    try {
      // Happy path first: use whatever handle exists and just call it. Only a
      // failure buys the restart dance, which opens and closes an extension
      // page and is far too expensive to run before every evaluate.
      const worker =
        attempt === 0
          ? (context.serviceWorkers()[0] ?? (await getServiceWorker()))
          : await getServiceWorker();
      return (await worker.evaluate(fn as never, arg as never)) as Result;
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError instanceof Error ? lastError : new Error('worker evaluate failed');
}

/** Each test starts from a clean tab set; onInstalled auto-opens options, etc. */
async function closeAllPages(): Promise<void> {
  for (const page of context.pages()) {
    await page.close().catch(() => undefined);
  }
}

test.beforeEach(async () => {
  await closeAllPages();
});

test.beforeAll(async () => {
  await serveFixtures();

  // This suite was written against a Linux CI image that keeps Chromium at a
  // fixed path. That path does not exist on a developer machine, where the
  // launch failed outright, so fall back to Playwright's own bundled build.
  const pinnedChromium = process.env.PW_CHROMIUM_PATH ?? '/opt/pw-browsers/chromium';

  context = await chromium.launchPersistentContext('', {
    ...(fs.existsSync(pinnedChromium) ? { executablePath: pinnedChromium } : {}),
    headless: false,
    args: [
      '--headless=new',
      `--disable-extensions-except=${DIST}`,
      `--load-extension=${DIST}`,
      '--no-sandbox',
      '--disable-dev-shm-usage',
    ],
  });

  extensionId = new URL((await getServiceWorker()).url()).host;

  // Test-mode flags: passthrough translator, local traineddata, English-only OCR.
  await evaluateInWorker(
    async ({ langPath }: { langPath: string }) => {
      await chrome.storage.local.set({
        pt_test_mode: true,
        pt_lang_path: langPath,
        pt_ocr_languages: 'eng',
      });
    },
    { langPath: `http://127.0.0.1:${PORT}/tessdata` }
  );
});

test.afterAll(async () => {
  await context?.close();
  await new Promise((resolve) => server?.close(resolve));
});

test('extension loads with a live service worker', async () => {
  expect(extensionId).toMatch(/^[a-z]{32}$/);
});

test('Chrome gives every keyboard shortcut its key', async () => {
  // It leaves a suggested key unset, without a word, when it uses that key itself.
  const commands = await evaluateInWorker(() => chrome.commands.getAll(), undefined);
  const ours = commands.filter((command) => command.description);
  expect(ours).toHaveLength(3);
  expect(ours.filter((command) => !command.shortcut)).toEqual([]);
});

test('full pipeline: OCR, translate, overlay, history', async () => {
  const page = await context.newPage();
  await page.goto(`http://127.0.0.1:${PORT}/page.html`);
  await expect(page.locator('#panel')).toBeVisible();

  // Give the content script a beat to initialize its listeners.
  await page.waitForTimeout(500);

  // History is opt-in as of 1.1.1. Enable it through the real settings path,
  // so this run also proves the toggle actually starts recording.
  await evaluateInWorker(async () => {
    const svc = (globalThis as unknown as { __ptService: any }).__ptService;
    const settings = await svc.settingsManager.getSettings();
    await svc.settingsManager.updateSettings({
      privacySettings: { ...settings.privacySettings, saveTranslationHistory: true },
    });
  }, undefined);

  await evaluateInWorker(
    async ({ srcUrl }: { srcUrl: string }) => {
      const tabs = await chrome.tabs.query({ url: 'http://127.0.0.1:*/*' });
      if (!tabs[0]?.id) throw new Error('fixture tab not found');
      await chrome.tabs.sendMessage(tabs[0].id, {
        type: 'TRANSLATE_CONTEXT_IMAGE',
        payload: { srcUrl, targetLanguage: 'en' },
      });
    },
    { srcUrl: `http://127.0.0.1:${PORT}/panel.png` }
  );

  // First run downloads ~10MB of traineddata from localhost and boots wasm.
  const overlay = page.locator('canvas.paneltranslate-overlay');
  await expect(overlay).toHaveCount(1, { timeout: 90_000 });

  // The image should be tagged with the id the pipeline round-tripped.
  const taggedId = await page.locator('#panel').getAttribute('data-paneltranslate-id');
  expect(taggedId).toBeTruthy();

  // History captured the passthrough translation of the OCR'd text.
  const history = await evaluateInWorker(async () => {
    const stored = await chrome.storage.local.get('pt_history');
    return stored.pt_history ?? [];
  }, undefined);

  expect(Array.isArray(history)).toBe(true);
  expect(history.length).toBeGreaterThan(0);
  const pairs = history[0].pairs as Array<{ original: string; translated: string }>;
  expect(pairs.length).toBeGreaterThan(0);
  expect(pairs[0].translated.startsWith('[en]')).toBe(true);
  expect(pairs.map((p) => p.original).join(' ')).toContain('HELLO');
});

/**
 * Answer OpenAI requests from inside the service worker, so AI mode runs for
 * real, from download to overlay, without a key or a network. Ends with
 * `stopFakingOpenAI`.
 */
async function fakeOpenAI(replies: { bubbles?: unknown[]; models?: string[] }): Promise<void> {
  await evaluateInWorker(async ({ bubbles, models }) => {
    const scope = globalThis as unknown as {
      fetch: typeof fetch;
      realFetch?: typeof fetch;
      paidRequests: number;
    };
    scope.paidRequests = 0;
    const realFetch = (scope.realFetch ??= scope.fetch.bind(globalThis));
    scope.fetch = async (input, init) => {
      const url = String(input instanceof Request ? input.url : input);
      if (!url.startsWith('https://api.openai.com/')) return realFetch(input, init);
      if (!url.endsWith('/models')) scope.paidRequests += 1;
      await new Promise((resolve) => setTimeout(resolve, 500)); // long enough to see it working
      const body = url.endsWith('/models')
        ? { data: (models ?? []).map((id) => ({ id })) }
        : { choices: [{ message: { content: JSON.stringify(bubbles ?? []) } }] };
      return new Response(JSON.stringify(body), { status: 200 });
    };
  }, replies);
}

async function stopFakingOpenAI(): Promise<void> {
  await evaluateInWorker(async () => {
    const scope = globalThis as unknown as { fetch: typeof fetch; realFetch?: typeof fetch };
    if (scope.realFetch) scope.fetch = scope.realFetch;
  }, undefined);
}

test('AI mode covers the lettering even when the model is loose about where it is', async () => {
  // Where the lettering is in manga.png (900x700), measured from its pixels.
  const lettering = [
    { original: '助けてください！', translation: 'Please help me!', x: 499, y: 109, w: 288, h: 38 },
    { original: '心配しないで', translation: "Don't worry", x: 543, y: 309, w: 199, h: 32 },
    {
      original: '明日は晴れるでしょう',
      translation: 'It will be sunny tomorrow',
      x: 487,
      y: 529,
      w: 293,
      h: 29,
    },
  ];
  // What came back from gpt-4.1 on a page like this: up, to the left, too small.
  const bubbles = lettering.map(({ original, translation, x, y, w, h }) => {
    const [left, top] = [x - w * 0.18, y - h * 0.6];
    const box = [top / 700, left / 900, (top + h * 0.9) / 700, (left + w * 0.9) / 900];
    return { original, translation, box: box.map((n) => Math.round(n * 1000)) };
  });

  const page = await context.newPage();
  await page.goto(`http://127.0.0.1:${PORT}/manga-page.html`);
  await expect(page.locator('#panel')).toBeVisible();
  await page.waitForTimeout(500);

  try {
    await fakeOpenAI({ bubbles });
    await evaluateInWorker(
      async ({ srcUrl }: { srcUrl: string }) => {
        const svc = (globalThis as unknown as { __ptService: any }).__ptService;
        await chrome.storage.local.set({ pt_test_mode: false, openai_api_key: 'sk-not-a-key' });
        await svc.settingsManager.updateSettings({ engineMode: 'ai', preferredProvider: 'openai' });
        const tabs = await chrome.tabs.query({ url: 'http://127.0.0.1:*/*' });
        if (!tabs[0]?.id) throw new Error('fixture tab not found');
        await chrome.tabs.sendMessage(tabs[0].id, {
          type: 'TRANSLATE_CONTEXT_IMAGE',
          payload: { srcUrl, targetLanguage: 'en' },
        });
      },
      { srcUrl: `http://127.0.0.1:${PORT}/manga.png` }
    );

    await expect(page.locator('canvas.paneltranslate-overlay')).toHaveCount(1);

    // Share of the lettering left showing: the plates are 90% opaque.
    const showing = await page.evaluate((boxes) => {
      const canvas = document.querySelector<HTMLCanvasElement>('canvas.paneltranslate-overlay')!;
      return boxes.map(({ x, y, w, h }) => {
        const { data } = canvas.getContext('2d')!.getImageData(x, y, w, h);
        let clear = 0;
        for (let i = 3; i < data.length; i += 4) if (data[i] < 200) clear += 1;
        return clear / (w * h);
      });
    }, lettering);
    expect(showing).toEqual([0, 0, 0]);
  } finally {
    await stopFakingOpenAI();
    await evaluateInWorker(async () => {
      const svc = (globalThis as unknown as { __ptService: any }).__ptService;
      await svc.settingsManager.updateSettings({
        engineMode: 'classic',
        preferredProvider: 'google',
      });
      await chrome.storage.local.remove('openai_api_key');
      await chrome.storage.local.set({ pt_test_mode: true });
    }, undefined);
  }
});

test('options page shows the key fields of all five providers and the history', async () => {
  const page = await context.newPage();
  await page.goto(`chrome-extension://${extensionId}/options.html`);

  await expect(page.locator('#googleApiKey')).toBeVisible();
  await expect(page.locator('#deeplApiKey')).toBeVisible();
  await expect(page.locator('#geminiApiKey')).toBeVisible();
  await expect(page.locator('#openaiApiKey')).toBeVisible();
  await expect(page.locator('#anthropicApiKey')).toBeVisible();
  await expect(page.locator('#engineMode')).toBeVisible();
  await expect(page.locator('#historyList')).toBeVisible();
  await expect(page.locator('#overlayFontScale')).toBeVisible();
  await expect(page.locator('#saveTranslatedImages')).toBeAttached();

  // The pipeline test above should have left an entry visible here.
  await page.locator('#refreshHistory').click();
  await expect(page.locator('.history-entry').first()).toBeVisible();
});

test('the Save button actually saves', async () => {
  // The regression this guards: Save sits in the sticky header, outside
  // <form>, as a type="button". It enabled itself and relabelled to "Save
  // Changes" on edit, so it looked live, but nothing listened for the click
  // and no setting was ever written.
  const page = await context.newPage();
  await page.goto(`chrome-extension://${extensionId}/options.html`);

  const saveButton = page.locator('#saveSettings');
  await expect(saveButton).toBeDisabled();

  await page.locator('#geminiApiKey').fill('AIzaSyTEST-save-button-regression-000');

  // Editing marks the form dirty, which is what offers the save.
  await expect(saveButton).toBeEnabled();
  await expect(saveButton).toHaveText(/Save Changes/);

  await saveButton.click();

  // Back to "Saved" means the handler ran to completion.
  await expect(saveButton).toBeDisabled();

  // And the value reached storage, not just the button's label.
  await expect
    .poll(
      async () =>
        evaluateInWorker(async () => {
          const stored = await chrome.storage.local.get('gemini_api_key');
          return stored.gemini_api_key ?? null;
        }, undefined),
      { timeout: 10_000 }
    )
    .toBe('AIzaSyTEST-save-button-regression-000');

  // Leave no key behind for later runs.
  await evaluateInWorker(async () => chrome.storage.local.remove('gemini_api_key'), undefined);
});

test('the numbers beside the sliders follow them', async () => {
  const page = await context.newPage();
  await page.goto(`chrome-extension://${extensionId}/options.html`);
  await expect(page.locator('#overlayOpacityDisplay')).toHaveText('0.9');

  await page.locator('#overlayOpacity').press('ArrowRight');
  await expect(page.locator('#overlayOpacityDisplay')).toHaveText('1');
  await page.locator('#overlayFontScale').press('ArrowLeft');
  await expect(page.locator('#overlayFontScaleDisplay')).toHaveText('90');
});

test('the Test button checks the key and model in the fields, saved or not', async () => {
  const page = await context.newPage();
  await page.goto(`chrome-extension://${extensionId}/options.html`);
  await page.locator('#openaiApiKey').fill('sk-not-a-key');
  await page.locator('#openaiModel').fill('gpt-4.1');

  try {
    await fakeOpenAI({ models: ['gpt-4o-mini', 'gpt-4.1'] });
    const button = page.locator('#testOpenAIApi');
    await button.click();
    await expect(button).toHaveText('Testing...');
    await expect(button).toBeDisabled();
    await expect(page.locator('#notifications')).toHaveText(
      'OpenAI API key is valid. model gpt-4.1 is available. Click Save Changes to store it'
    );
    await expect(button).toHaveText('Test OpenAI Key');
    await expect(button).toBeEnabled();
    await expect(page.locator('#saveSettings')).toHaveText('Save Changes'); // the button it names
  } finally {
    await stopFakingOpenAI();
  }
});

test('local file translator page opens and accepts input controls', async () => {
  const page = await context.newPage();
  await page.goto(`chrome-extension://${extensionId}/local.html`);

  await expect(page.locator('#dropZone')).toBeVisible();

  // Feed the fixture image through the file input.
  await page.locator('#fileInput').setInputFiles(path.join(FIXTURES, 'panel.png'));
  await expect(page.locator('#workArea')).toBeVisible();
  await expect(page.locator('#previewImage')).toBeVisible();

  // Classic mode, passthrough translator, local tessdata: full local flow.
  await page.locator('#translateBtn').click();
  await expect(page.locator('#resultsList')).toBeVisible({ timeout: 90_000 });
  await expect(page.locator('.pair .trans').first()).toContainText('[en]');
});

/** What a reader sees on the page. In AI mode, where nothing has to wait for text recognition. */
test.describe('on the page', () => {
  /** What the model says about manga.png: its three lines, and where they are in thousandths. */
  const bubbles = [
    { original: '助けてください！', translation: 'Please help me!', box: [156, 554, 210, 874] },
    { original: '心配しないで', translation: "Don't worry", box: [441, 603, 487, 824] },
    {
      original: '明日は晴れるでしょう',
      translation: 'It will be sunny',
      box: [756, 541, 797, 867],
    },
  ];
  let before: Record<string, any>;

  /** Save settings as the popup and the settings page do. */
  const changeSettings = (changed: Record<string, unknown>): Promise<void> =>
    evaluateInWorker(
      (settings) =>
        (globalThis as unknown as { __ptService: any }).__ptService.handleSettingsUpdate({
          type: 'SETTINGS_UPDATE',
          payload: { settings },
        }),
      changed
    );

  const paidRequests = (): Promise<number> =>
    evaluateInWorker(
      () => (globalThis as unknown as { paidRequests: number }).paidRequests,
      undefined
    );

  /** Send the page a message, as the popup, the right-click menu and the shortcuts do. */
  const tell = (message: Record<string, unknown>): Promise<unknown> =>
    evaluateInWorker(async (toPage) => {
      const [tab] = await chrome.tabs.query({ url: 'http://127.0.0.1:*/*' });
      return chrome.tabs.sendMessage(tab.id!, toPage);
    }, message);

  const translate = (picture = 'manga.png'): Promise<unknown> =>
    tell({
      type: 'TRANSLATE_CONTEXT_IMAGE',
      payload: { srcUrl: `http://127.0.0.1:${PORT}/${picture}`, targetLanguage: 'en' },
    });

  async function open(file: string): Promise<Page> {
    const page = await context.newPage();
    await page.goto(`http://127.0.0.1:${PORT}/${file}`);
    // The content script adds this when it starts.
    await expect(page.locator('.paneltranslate-notifications')).toBeAttached();
    return page;
  }

  const translations = (page: Page) => page.locator('canvas.paneltranslate-overlay');

  /** Where a picture and its translation are on the screen: left, top, width, height. */
  const places = (page: Page, id = 'panel') =>
    page.evaluate((imageId) => {
      const place = (element: Element | null): number[] => {
        const { left, top, width, height } = element?.getBoundingClientRect() ?? new DOMRect();
        return [left, top, width, height].map(Math.round);
      };
      const image = document.getElementById(imageId)!;
      return { image: place(image), translation: place(image.nextElementSibling) };
    }, id);

  /** The part of a translation that is painted solid. 1 is the whole picture. */
  const painted = (page: Page, id = 'panel') =>
    page.evaluate((imageId) => {
      const canvas = document.getElementById(imageId)!.nextElementSibling as HTMLCanvasElement;
      const { data } = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height);
      let solid = 0;
      for (let i = 3; i < data.length; i += 4) if (data[i] === 255) solid += 1;
      return solid / (data.length / 4);
    }, id);

  test.beforeEach(async () => {
    before = await evaluateInWorker(
      () =>
        (globalThis as unknown as { __ptService: any }).__ptService.settingsManager.getSettings(),
      undefined
    );
    await fakeOpenAI({ bubbles });
    await evaluateInWorker(
      () => chrome.storage.local.set({ pt_test_mode: false, openai_api_key: 'sk-not-a-key' }),
      undefined
    );
    await changeSettings({
      engineMode: 'ai',
      preferredProvider: 'openai',
      rateLimits: { ...before.rateLimits, dailyLimit: 0, requestsPerMinute: 0 },
    });
  });

  test.afterEach(async () => {
    await stopFakingOpenAI();
    await evaluateInWorker(async () => {
      await chrome.storage.local.remove('openai_api_key');
      await chrome.storage.local.set({ pt_test_mode: true });
    }, undefined);
    await changeSettings(before);
  });

  test('the display modes show the translation over, instead of and beside the original', async () => {
    const page = await open('manga-page.html');
    const { image: alone } = await places(page);
    await translate();
    await expect(translations(page)).toBeVisible();
    expect(await places(page)).toEqual({ image: alone, translation: alone });
    expect(await painted(page)).toBeLessThan(0.2);

    // A new setting changes the translated image at once.
    const showAs = (mode: string) =>
      changeSettings({ overlaySettings: { ...before.overlaySettings, mode } });
    await showAs('replace');
    await expect.poll(() => painted(page)).toBe(1);
    expect(await places(page)).toEqual({ image: alone, translation: alone });

    await showAs('side-by-side');
    await expect.poll(async () => (await places(page)).image).not.toEqual(alone);
    const { image, translation } = await places(page);
    expect(await painted(page)).toBe(1);
    expect(translation[0]).toBeGreaterThan(image[0] + image[2] / 2); // the original is on the left
    expect(translation[0] + translation[2]).toBeCloseTo(image[0] + image[2], -0.5);
    expect([translation[1], translation[3]]).toEqual([image[1], image[3]]);
    expect(translation[2] / translation[3]).toBeCloseTo(900 / 700, 1);

    await tell({ type: 'TOGGLE_ORIGINAL_VIEW' });
    await expect(translations(page)).toBeHidden();
    expect((await places(page)).image).toEqual(alone);
    await tell({ type: 'TOGGLE_ORIGINAL_VIEW' });
    await expect(translations(page)).toBeVisible();

    // Nothing is left to translate, so Translate Page is done at once.
    await tell({ type: 'TRANSLATE_ALL_IMAGES' });
    expect(await paidRequests()).toBe(1);
  });

  test('a translation goes when the reader shows the next page in the same image', async () => {
    const page = await open('manga-page.html');
    await translate();
    await expect(translations(page)).toHaveCount(1);

    await page.locator('#panel').evaluate((image: HTMLImageElement) => {
      image.src = '/manhwa.png';
    });
    await expect(translations(page)).toHaveCount(0);
    await translate('manhwa.png');
    await expect(translations(page)).toHaveCount(1);
    expect(await paidRequests()).toBe(2);
  });

  test('a page that the reader kept hidden shows its translation when its turn comes', async () => {
    await changeSettings({ autoTranslateSites: ['127.0.0.1'] });
    const page = await open('hidden-pages.html');
    await expect(translations(page)).toHaveCount(2);

    await page.evaluate(() => {
      document.getElementById('panel')!.className = '';
      document.getElementById('next')!.className = 'now';
    });
    await expect(translations(page).last()).toBeVisible();
    const { image, translation } = await places(page, 'next');
    expect(image[2]).toBeGreaterThan(0);
    expect(translation).toEqual(image);
    expect(await painted(page, 'next')).toBeLessThan(0.2);
    expect(await paidRequests()).toBe(2);
  });

  test('the switch in the popup starts and stops auto-translate on the page', async () => {
    const page = await open('manga-page.html');
    const popup = await context.newPage();
    // Opened in a tab of its own, the popup would be about that tab.
    await popup.addInitScript(() => {
      const query = chrome.tabs.query.bind(chrome.tabs) as (info: object) => Promise<any>;
      chrome.tabs.query = ((info: { active?: boolean }) =>
        query(info.active ? { url: 'http://127.0.0.1:*/*' } : info)) as typeof chrome.tabs.query;
    });
    await popup.goto(`chrome-extension://${extensionId}/popup.html`);
    await expect(popup.locator('#translatePage')).toHaveText('Translate Page (1 image)');
    await expect(popup.locator('#pageStats')).toHaveText('Nothing yet');

    await popup.getByText('Auto-translate this site').click();
    await expect(page.getByText('Auto-translate enabled for this page')).toBeVisible();
    await expect(translations(page)).toBeVisible();
    await popup.locator('#refreshStats').click();
    await expect(popup.locator('#pageStats')).toHaveText('Images: 1 Texts: 3');

    await popup.getByText('Auto-translate this site').click();
    await expect(page.getByText('Auto-translate disabled for this page')).toBeVisible();
    expect(await paidRequests()).toBe(1);
  });

  test('auto-translate goes on after another setting has changed', async () => {
    await changeSettings({ autoTranslateSites: ['127.0.0.1'] });
    const page = await open('manga-page.html');
    await expect(translations(page)).toHaveCount(1);

    await changeSettings({ defaultLanguage: 'de' });
    await page.evaluate(() => {
      const next = document.createElement('img');
      next.src = '/manhwa.png';
      document.body.append(next);
    });
    await expect(translations(page)).toHaveCount(2);
    expect(await paidRequests()).toBe(2);
  });

  test('a translation stays on its picture, inside its panel and under the menu', async () => {
    /** The element on top at a point, translations included: they let clicks through. */
    const onTopAt = (page: Page, x: number, y: number) =>
      page.evaluate(
        ([left, top]) => {
          document
            .querySelector<HTMLElement>('canvas.paneltranslate-overlay')!
            .style.setProperty('pointer-events', 'auto', 'important');
          return document.elementFromPoint(left, top)?.tagName;
        },
        [x, y]
      );
    const translated = async (file: string): Promise<Page> => {
      const page = await open(file);
      await translate();
      await expect(translations(page)).toBeVisible();
      return page;
    };
    const staysAfter = async (page: Page, move: () => void): Promise<void> => {
      const { image: was } = await places(page);
      await page.evaluate(move);
      await expect.poll(async () => (await places(page)).image).not.toEqual(was);
      await expect(async () => {
        const { image, translation } = await places(page);
        expect(translation).toEqual(image);
      }).toPass({ timeout: 5000 });
    };

    const late = await translated('late.html');
    await staysAfter(late, () => {
      document.querySelector<HTMLImageElement>('#above')!.src = '/manhua.png';
    });
    await late.close();

    const panel = await translated('inner-scroll.html');
    const edge = await panel
      .locator('#reader')
      .evaluate((reader) => reader.getBoundingClientRect().top);
    await staysAfter(panel, () => {
      // Half of the picture has gone past the top edge.
      const { top, height } = document.querySelector('#panel')!.getBoundingClientRect();
      const reader = document.querySelector('#reader')!;
      reader.scrollBy(0, top + height / 2 - reader.getBoundingClientRect().top);
    });
    expect(await onTopAt(panel, 100, edge + 5)).toBe('CANVAS');
    expect(await onTopAt(panel, 100, edge - 5)).not.toBe('CANVAS');
    await panel.close();

    const menu = await translated('menu.html');
    await staysAfter(menu, () => window.scrollBy(0, 90));
    expect(await onTopAt(menu, 100, 80)).toBe('CANVAS');
    expect(await onTopAt(menu, 100, 60)).toBe('HEADER');
    await menu.close();

    const { image, translation } = await places(await translated('scaled.html'));
    expect(image[2]).toBe(540);
    expect(translation).toEqual(image);
  });
});
