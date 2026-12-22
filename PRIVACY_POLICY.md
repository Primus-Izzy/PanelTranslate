# PanelTranslate Privacy Policy

Last updated: 22 December 2026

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

Only the providers you have given a key to are ever contacted. If you gave a key to more than one, the **Translation Provider** in Settings comes first. In Classic mode, when that provider fails, the text goes to the others in turn. In AI mode the image goes to one provider: the one you chose, if it is Gemini, OpenAI or Claude and has a key, and otherwise the first of those three that has one.

The extension takes the image from the page you are looking at. Where the browser does not allow that, it downloads the image again from the site that hosts it, without your cookies.

## What is stored, and where

Where something is kept matters, so here is all of it:

**Stays on this device** (`chrome.storage.local`): your API keys, your translation history, and the number of images translated on each day. None of this is synchronised anywhere. The language data for Classic mode, which contains nothing of yours, is kept in the extension's own browser database (IndexedDB) so that it is downloaded only once.

**Kept in memory only:** in Classic mode, the translations of recent texts, so that a repeated line is not sent twice. They are gone as soon as Chrome puts the extension to sleep. **Cache Translations** in Settings turns this off, and **Clear Cache** empties it.

**Synchronised by Chrome** (`chrome.storage.sync`): your settings, which include your auto-translate site list, chosen provider and models, overlay preferences and privacy toggles. Chrome uploads this to your Google account and mirrors it onto your other signed-in Chrome installations. That means your auto-translate site list leaves this device. Your API keys do not.

If you would rather nothing synchronised, sign out of Chrome Sync or disable extension syncing in Chrome's settings.

History is off until you turn it on in Settings (Privacy & Data section), and the History section clears it. It keeps your last 100 translations. Each entry holds the time, the address of the page and of the image, the languages, the provider and mode, and up to 20 pieces of text with their translations.

Keys can be removed at any time by blanking the field and saving.

## What is collected by the developer

Nothing. The extension has no analytics server, no accounts, and no telemetry endpoint. The only figure it shows about your use, the number of images translated today, is counted and kept on your device.

Two switches in Settings (Privacy & Data section) help with troubleshooting. Both are off by default, both store what they keep on this device only, and switching one off deletes what it kept.

- **Keep Error Details** keeps the last 50 errors: the time, the error message, the place in the extension's code, the extension's version, and the name and version of your browser and operating system.
- **Keep an Activity Log** keeps the last 100 entries: that the extension started, that you opened the popup and which of its buttons you clicked, and that an image was translated, in which mode and with how many pieces of text. If both switches are on, errors are noted here as well.

Neither of them records which pages you visit.

## Third parties

The providers you choose process the content you send them under their own terms: Google (Cloud Translation and Gemini), DeepL, OpenAI and Anthropic.

Classic mode also downloads Tesseract language data files (pure data, no code) on first use. It tries `tessdata.projectnaptha.com` first and falls back to `cdn.jsdelivr.net` and then `raw.githubusercontent.com` if that host is unreachable. These requests contain no personal information and no page content: they fetch a fixed language model file by name.

## Permissions in plain words

The extension asks for access to sites so it can fetch and overlay the images you ask it to translate, storage to keep your settings and keys, a context menu entry, downloads for the save-translated-image feature, an offscreen page where text recognition runs, and a temporary network rule: some image hosts refuse a request without the page's address, so while such an image is fetched the extension sends the page's origin (for example `https://example.com`, never the full path) to that image's host, and removes the rule straight afterwards. It acts only when you invoke it or on sites you explicitly put on your auto-translate list.

## Contact

Questions: open an issue at <https://github.com/Primus-Izzy/PanelTranslate/issues>.
