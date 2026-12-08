# PanelTranslate Privacy Policy

Last updated: 25 August 2026

PanelTranslate is a browser extension that translates text found inside images. It is built so that your data stays with you.

## What the extension processes

When you translate an image, the extension reads the image and sends it (AI mode) or the text detected in it (Classic mode) to the translation provider you configured. That call is made directly from your browser to the provider, authenticated with the API key you supplied. No copy passes through any server operated by PanelTranslate.

The providers you can configure, and the endpoints they use:

| Provider | Endpoint | Receives |
|---|---|---|
| Google Cloud Translation | translation.googleapis.com | detected text (Classic mode) |
| DeepL | api.deepl.com / api-free.deepl.com | detected text (Classic mode) |
| Google Gemini | generativelanguage.googleapis.com | detected text, or the image in AI mode |
| OpenAI | api.openai.com | detected text, or the image in AI mode |
| Anthropic (Claude) | api.anthropic.com | detected text, or the image in AI mode |

Only the providers you have given a key to are ever contacted.

## What is stored, and where

Storage is split in two, and the difference matters:

**Stays on this device** (`chrome.storage.local`): your API keys, the cache of recent translations, your translation history, and usage counters. None of this is synchronised anywhere.

**Synchronised by Chrome** (`chrome.storage.sync`): your settings, which include your auto-translate site list, chosen provider and models, overlay preferences and privacy toggles. Chrome uploads this to your Google account and mirrors it onto your other signed-in Chrome installations. That means your auto-translate site list leaves this device. Your API keys do not.

If you would rather nothing synchronised, sign out of Chrome Sync or disable extension syncing in Chrome's settings.

History can be cleared or disabled entirely in Settings (Privacy section). Keys can be removed at any time by blanking the field and saving.

## What is collected by the developer

Nothing. The extension has no analytics server, no accounts, and no telemetry endpoint. Error and usage counters shown in the extension are computed and stored locally.

## Third parties

The providers you choose process the content you send them under their own terms: Google (Cloud Translation and Gemini), DeepL, OpenAI and Anthropic.

Classic mode also downloads Tesseract language data files (pure data, no code) on first use. It tries `tessdata.projectnaptha.com` first and falls back to `cdn.jsdelivr.net` and then `raw.githubusercontent.com` if that host is unreachable. These requests contain no personal information and no page content: they fetch a fixed language model file by name.

## Permissions in plain words

The extension asks for access to sites so it can fetch and overlay the images you ask it to translate, storage to keep your settings and keys, a context menu entry, downloads for the save-translated-image feature, notifications, an offscreen page where text recognition runs, and a temporary network rule: some image hosts refuse a request without the page's address, so while such an image is fetched the extension sends the page's origin (for example `https://example.com`, never the full path) to that image's host, and removes the rule straight afterwards. It acts only when you invoke it or on sites you explicitly put on your auto-translate list.

## Contact

Questions: open an issue at <https://github.com/Primus-Izzy/PanelTranslate/issues>.
