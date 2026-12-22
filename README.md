# PanelTranslate

Translate text inside manga, comics, and images right on the page. A Manifest V3 Chrome extension with two engines and bring-your-own-key providers.

![The same comic page in Japanese and, translated by PanelTranslate, in English](store/1-before-and-after.png)

**Status: v1.1.8.** It works, and it is not in the Chrome Web Store yet: install it from the [latest release](https://github.com/Primus-Izzy/PanelTranslate/releases/latest), or build it yourself. Every push is checked on GitHub by over 850 unit tests and by browser tests that load the built extension into a real Chromium and translate images with it. [TESTING_NOTES.md](TESTING_NOTES.md) says what they cover and how to run them.

## Install

1. Download `paneltranslate-v1.1.8.zip` from the [latest release](https://github.com/Primus-Izzy/PanelTranslate/releases/latest) and unzip it into a folder you will keep.
2. Open `chrome://extensions` and turn on **Developer mode**.
3. Click **Load unpacked** and choose that folder.
4. The settings page opens by itself. Paste an API key for one provider and save. The [user guide](docs/USER_GUIDE.md) goes on from there.

It needs Chrome 116 or newer.

## What it does

Right-click any image and pick "Translate with PanelTranslate". The extension reads the text in the image, translates it, and draws the translation over the original, in its place, or beside it. It can also translate all large images on a page, or every page of a site as you read it. Translated images can be saved to Downloads/PanelTranslate, a page on your computer can be translated from a file, and Alt+Shift+O switches between the original and the translation. A history of your translations stays on your computer, and only if you switch it on.

## Two engines

| Mode | How it works | Needs |
|---|---|---|
| **Classic** | Tesseract OCR (runs in the extension, on your machine) finds the text, then a translation provider translates it | A Google Cloud Translation, DeepL, Gemini, OpenAI, or Claude API key |
| **AI** | Gemini, OpenAI, or Claude reads and translates the image in one call. Best accuracy on manga, stylized fonts, and vertical text | A Gemini, OpenAI, or Claude API key |

Keys are stored in `chrome.storage.local` on your machine, never synced or sent anywhere except the provider you configured.

Five providers are supported, and you only need one. If you save several keys, **Settings > General > Translation Provider** says which one to use. In Classic mode the text goes to your other providers when that one fails. In AI mode the image goes to one provider only: the one you chose if it is Gemini, OpenAI or Claude and has a key, and otherwise the first of those three that has one. Each of the three also has a list of models to fall back on, so a retired model never strands a working key.

| Provider | Classic | AI mode | Get a key |
|---|---|---|---|
| Google Translate | yes | no | Google Cloud Console |
| DeepL | yes | no | DeepL account |
| Gemini | yes | yes | aistudio.google.com |
| OpenAI | yes | yes | platform.openai.com |
| Claude | yes | yes | console.anthropic.com |

## Architecture (the parts that are easy to get wrong)

- **The picture comes from the page if the browser allows it, and from its address if not.** The content script first tries to read the pixels the page has already downloaded and sends those as a data URL. For an image from another site the browser refuses that, so the background downloads it again under the host permissions, with a temporary rule that names the page's site as the referrer.
- **OCR runs in an offscreen document.** MV3 service workers cannot spawn web workers, so the background creates `offscreen.html` on demand and Tesseract runs there, with `workerBlobURL: false` because blob workers violate the extension CSP. Offscreen documents only get `chrome.runtime`, so storage-backed settings travel in the message payload.
- **Language data is downloaded on first use** from tessdata.projectnaptha.com, with two other hosts to fall back on, and kept in IndexedDB; the wasm core and worker ship inside the extension (`tesseract/`).
- **The page keeps its own images.** Whatever the display mode, the translation is a canvas over the page's `<img>`, so clicking, turning pages and "show original" go on working.
- **The service worker assumes it just woke up.** Every message waits on `ensureInitialized()`, which rebuilds providers from storage, so a killed-and-restarted worker behaves like a fresh one.
- **Request and response are joined by `imageId`**, stamped on the `<img>` as `data-paneltranslate-id` and echoed back by the background.

[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) describes all of it: the parts, the messages between them, what is stored where, and the code that nothing uses.

## Development

```bash
npm ci                 # install (Node 22+)
npm run build          # clean production build into dist/ (no keys, store-safe)
npm run build:personal # same build with YOUR keys from .env seeded in (see below)
npm test               # unit tests (Jest)
npm run lint           # ESLint (no problems)
npx playwright test    # e2e tests (loads dist/ into real Chromium)
                       # first run needs: npx playwright install chromium
npm run package        # zip dist/ for the Chrome Web Store
```

Load `dist/` via `chrome://extensions` → Developer mode → Load unpacked.

### Personal build (your own keys, preloaded)

The published extension is strictly bring-your-own-key. For your own browser, `npm run build:personal` reads `GOOGLE_TRANSLATE_API_KEY`, `DEEPL_API_KEY`, `GEMINI_API_KEY`, `OPENAI_API_KEY`, and `ANTHROPIC_API_KEY` from a gitignored `.env` in the project root and compiles them into the bundle; on first run the background seeds them into extension storage (only where no key is already saved), so the settings page shows them as stored keys you can test, replace, or remove. The build drops `dist/PERSONAL-BUILD-DO-NOT-PUBLISH.txt`, and `npm run package` refuses to zip while that marker exists, then double-checks the bundle for key-shaped strings. Result: convenience locally, no way to ship keys by accident.

Test hooks (storage keys, used by e2e): `pt_test_mode` swaps in a deterministic passthrough translator (exclusive: real providers are skipped even if keys exist), `pt_lang_path` points Tesseract at a local traineddata server, `pt_ocr_languages` forces a language set.

## Project layout

```
src/core/          OCR, translation providers (Google, DeepL, Gemini, OpenAI, Claude), overlay, history, cache
src/extension/     background (SW), content script, offscreen OCR host, popup, options, local-file page
tests/             unit tests (Jest)
tests/e2e/         browser tests (Playwright) with their images, pages and language data
docs/              user guide and architecture
store/             pictures for the Chrome Web Store
mockups/           design sketches from May 2026, with made-up content (see mockups/README.md)
```

## License

MIT
