# PanelTranslate

Translate text inside manga, comics, and images right on the page. A Manifest V3 Chrome extension with two engines and bring-your-own-key providers.

![The same comic page in Japanese and, translated by PanelTranslate, in English](store/1-before-and-after.png)

**Status: v1.1.8, feature-complete.** The Playwright e2e tests run the built extension in real Chromium: the full pipeline (OCR, translate, overlay rendered on the page, history recorded), where AI mode puts its text, the keyboard shortcuts, and a settings save that is verified to reach storage. The Jest suite has over 800 unit tests. All of them pass, and lint and the type check report no problems. `TESTING_NOTES.md` records what the previously "known failing" nine turned out to be: every one was a broken test rather than broken behaviour, including an OCR mock that fed the engine a data shape it had stopped reading. Not yet published to the Chrome Web Store; see `STORE_LISTING.md` for the submission kit.

## What it does

Right-click any image and pick "Translate with PanelTranslate". The extension reads the text in the image, translates it, and draws the translation over the original. Around that core: auto-translate per site, one-click retry on failures (plus automatic retry on transient network errors), save-translated-page (per image or automatic, to Downloads/PanelTranslate), an overlay text size slider, show/hide original with Alt+Shift+O, a local-file translator page, keyboard shortcuts, and a local-only translation history.

## Two engines

| Mode | How it works | Needs |
|---|---|---|
| **Classic** | Tesseract OCR (runs in the extension, on your machine) finds the text, then a translation provider translates it | A Google Cloud Translation, DeepL, Gemini, OpenAI, or Claude API key |
| **AI** | Gemini, OpenAI, or Claude reads and translates the image in one call. Best accuracy on manga, stylized fonts, and vertical text | A Gemini, OpenAI, or Claude API key |

Keys are stored in `chrome.storage.local` on your machine, never synced or sent anywhere except the provider you configured.

Five providers are supported, and you only need one. AI mode uses your preferred provider when it can read images and has a key, otherwise it falls back to whichever vision key you have saved, so one provider running out of quota does not take the feature down with it. Each model field has its own fallback chain, so a retired model ID never strands a working key.

| Provider | Classic | AI mode | Get a key |
|---|---|---|---|
| Google Translate | yes | no | Google Cloud Console |
| DeepL | yes | no | DeepL account |
| Gemini | yes | yes | aistudio.google.com |
| OpenAI | yes | yes | platform.openai.com |
| Claude | yes | yes | console.anthropic.com |

## Architecture (the parts that are easy to get wrong)

- **Pixels never travel through messaging.** The content script sends the image URL; the background fetches bytes itself under host permissions. This also sidesteps canvas tainting on cross-origin manga CDNs.
- **OCR runs in an offscreen document.** MV3 service workers cannot spawn web workers, so the background creates `offscreen.html` on demand and Tesseract runs there, with `workerBlobURL: false` because blob workers violate the extension CSP. Offscreen documents only get `chrome.runtime`, so storage-backed settings travel in the message payload.
- **Traineddata is fetched at runtime** from tessdata.projectnaptha.com and cached; the wasm core and worker ship inside the extension (`tesseract/`).
- **The service worker assumes it just woke up.** Every message waits on `ensureInitialized()`, which rebuilds providers from storage, so a killed-and-restarted worker behaves like a fresh one.
- **Request and response are joined by `imageId`**, stamped on the `<img>` as `data-paneltranslate-id` and echoed back by the background.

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
src/core/          OCR, translation providers (Google, DeepL, Gemini, OpenAI, Claude), overlay, history, cost optimizer
src/extension/     background (SW), content script, offscreen OCR host, popup, options, local-file page
tests/unit/        Jest suites
tests/e2e/         Playwright spec + fixtures (image, page, local tessdata)
mockups/           20 design mockups (May 2026) for future UI work
```

## License

MIT
