# Chrome Web Store Submission Kit

Everything needed to publish PanelTranslate. Store account required ($5 one-time developer fee).

## Listing copy

**Name:** PanelTranslate

**Summary (132 chars max):**
Translate text inside manga, comics, and images right on the page. Classic OCR or AI mode, using your own API keys.

**Description:**

Reading manga, comics, or screenshots in a language you don't speak? PanelTranslate reads the text inside images and draws the translation right over them.

Right-click any image and pick "Translate with PanelTranslate". A few seconds later the translated text appears over the original bubbles. Turn on auto-translate for sites you read often, or open the built-in local file translator for images on your computer.

Two engines, your choice:

CLASSIC MODE runs Tesseract OCR inside the extension on your machine, then translates the detected text with Google Translate, DeepL, Gemini, OpenAI or Claude using your own API key.

AI MODE sends the image to Gemini, OpenAI or Claude, which reads and translates it in one step. It is noticeably better on stylized manga fonts and vertical Japanese text. If one provider is out of quota, AI mode falls back to whichever other vision key you have saved.

Your keys, your data: API keys and translation history are stored locally on your device and never synchronised. Settings do sync through your Chrome account so they follow you between machines. No accounts, no tracking servers, no middleman.

Features:
- Right-click translation for any image
- Auto-translate mode per site
- Local file translator with downloadable results
- Translation history on your device
- Switch between the original and the translation at any time
- Save translated images to your Downloads folder
- Keyboard shortcuts (Alt+Shift+Y to translate, Alt+Shift+U for auto mode, Alt+Shift+O to show the original)
- Google Translate, DeepL, Gemini, OpenAI and Claude support

**Category:** Productivity (or Accessibility)
**Language:** English

## Images

All ready in `store/`. They show the real extension on a short comic drawn for this project, so there are no rights to clear.

- Screenshots, 1280x800, in this order: `1-before-and-after.png`, `2-translated-page.png`, `3-popup.png`, `4-settings.png`, `5-local-file.png`
- Small promo tile, 440x280: `promo-440x280.png`
- Store icon, 128x128: `icons/icon-128.png`

## Privacy tab answers

- **Single purpose:** Translate text found inside images on web pages and local files.
- **Permission justifications:**
  - `declarativeNetRequest`: hotlink-protected images (common on manga sites) refuse a fetch without the page's Referer, so while one image is fetched a temporary session rule sends the page's origin (not its path) as the Referer to that image's host only, and is removed straight afterwards.
  - `storage`: store user settings, API keys (locally), and translation history.
  - `contextMenus`: the right-click "Translate with PanelTranslate" entry.
  - `downloads`: the optional "save translated page" feature writes the composed PNG to Downloads/PanelTranslate, only on user action or with the auto-save setting the user enabled.
  - `offscreen`: MV3 service workers cannot host web workers; OCR (Tesseract wasm) runs in an offscreen document.
  - **Host permissions (`http://*/*`, `https://*/*`):** the extension must fetch the image bytes of whatever page the user translates on; manga CDNs are cross-origin and unpredictable. Fetches happen only on explicit user action or on sites the user added to auto-translate.
- **Remote code:** none. All executable code ships in the package. Tesseract language data files (`.traineddata`, pure data, no code) are downloaded on first use and cached.
- **Data use:** image data is sent only to the translation provider the user configured (Google, DeepL, Gemini, OpenAI or Anthropic) using the user's own API key. Nothing is sent to the developer. Classic mode additionally downloads Tesseract language data from tessdata.projectnaptha.com, with cdn.jsdelivr.net and raw.githubusercontent.com as fallbacks. Note that settings (including the auto-translate site list) use chrome.storage.sync and therefore traverse the user's Google account; API keys use chrome.storage.local and do not. Declare "user activity: none collected by developer".
- **Privacy policy:** host `PRIVACY_POLICY.md` (for example as a GitHub Pages page) and paste the URL.

## Submission steps

1. Upload `paneltranslate-v<version>.zip` from the GitHub release, or make it with `npm run build && npm run package`.
2. Fill listing + privacy tab from this file, and add the images from `store/`.
3. Submit for review. Expect questions about the broad host permissions; the justification above answers them.

## Post-publish checklist

- Rotate any API keys ever committed to this repo's docs (the old CHROME_TEST_RESULTS.md contained live keys; they must be revoked).
- Tag each release to match the manifest version (`v` and the number, such as `v1.1.8`). Pushing the tag builds the store package and attaches it to a GitHub release.
