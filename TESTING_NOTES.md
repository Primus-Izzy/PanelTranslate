# Testing Notes

Updated: 22 December 2026, for version 1.1.8.

## The automated tests

```bash
npm test                             # unit tests: 875 tests in 38 files
npm run build && npm run test:e2e    # browser tests: 15 tests on the built extension
```

Both run on every push (`.github/workflows/ci.yml`). No test needs an API key, and none sends anything to a translation provider.

**Unit tests** are in `tests/core`, `tests/extension` and `tests/unit`. They run in Jest, with stand-ins for Chrome, Tesseract and the canvas from `tests/setup.ts`. `npm run test:ci` also checks the coverage floor, which is set in `package.json`.

**Browser tests** are in `tests/e2e/extension.spec.ts`. They load `dist/` into a real Chromium. A local server supplies the pages, the images and the language data for Tesseract. The translation comes from a provider that only puts the language code in front of each text (`pt_test_mode`), or from the test itself, which answers in OpenAI's place. They check that:

- the service worker starts and Chrome gives all three shortcuts their keys;
- a right-click translation goes all the way in Classic mode, with real text recognition, to the overlay and the history;
- in AI mode the translation covers the original lettering;
- the settings page saves, its sliders show their numbers, and Test checks what is in the fields;
- the page for local images translates a file;
- the three display modes show what they promise, a reader that swaps or hides its images gets the right translations, the switch in the popup and other settings changes reach open pages, and the translation stays on its image while the page scrolls.

The browser tests need two things:

1. The Chromium version that `@playwright/test` expects: `npx playwright install chromium`. `PW_CHROMIUM_PATH` can point to another Chromium. Google Chrome itself does not work, because it refuses `--load-extension`.
2. A clean `npm run build`. The tests load whatever is in `dist/`, and a personal build carries 54 MB of language data, which takes so long to load that the tests give up.

## By hand, before a release

The automated tests do not call real providers, so try one:

1. `npm run build`, then load `dist/` at `chrome://extensions` (Developer mode, Load unpacked).
2. Open Settings, add a key, press **Test**, set Engine Mode to AI and save. With Google AI Studio you can get a Gemini key for free.
3. Open a page with a comic, right-click a panel and choose **Translate with PanelTranslate**. The translation appears within a few seconds.
4. Switch Engine Mode to Classic, choose a provider, and do the same. The first time, the extension downloads about 54 MB of language data.
5. Click the PanelTranslate icon, then **Translate Local Image**. Drop a picture on the page, click **Translate**, then **Download Result**.

## What to expect

- Classic mode is weaker on stylized and hand-lettered fonts. AI mode is the answer there.
- Tesseract takes a few seconds to start and is closed after 90 seconds without work. The images in between are faster.
- Without a key, a translation fails at once and says so: "No translation providers configured. Add an API key in Settings." in Classic mode, and "AI mode needs a Gemini, OpenAI, or Claude API key" in AI mode.
- The Test buttons check the key and the model that are in the fields, saved or not. An untouched field means the stored key. For Gemini, OpenAI and Claude, a failure shows the provider's own error text and a success names the model that will be used.
- When a model has been retired, or the key has no access to it, the next one on the provider's list is used.

## Checked by hand

- **4 August 2026, version 1.1.0.** Three drawn panels with the full language data and a stand-in for Google's API: Japanese (3 of 3 bubbles), Korean (3 of 3, one of them found by the second look at missed bubbles) and a dark Chinese one (3 of 3). A failed request was sent again, and a text size of 140% made the text larger. On a page with two panels and a logo, auto-translate translated the panels without a click and left the logo alone.
- **December 2026, version 1.1.8.** AI mode with a real OpenAI key on the comic from the how-to video: one image, a whole page and an image from the computer.

The file `CHROME_TEST_RESULTS.md` once held API keys. They were removed, but they still have to be revoked in the Google Cloud and DeepL consoles.
