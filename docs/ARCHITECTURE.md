# How PanelTranslate works

This is for anyone who wants to change the code. It describes the extension as it is built, version
1.1.8. What it does for a reader is in the [user guide](USER_GUIDE.md), and what it sends and keeps is
in the [privacy policy](../PRIVACY_POLICY.md).

PanelTranslate is a Chrome extension (Manifest V3) written in TypeScript, and nothing else: there is no
server, no account and no website behind it. Every request goes from the reader's browser straight to
the translation provider they chose, with their own key.

## The parts

| Part             | Source                      | What it does                                                                                                                |
| ---------------- | --------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| Service worker   | `src/extension/background/` | Holds the settings, the keys and the usage limits, calls the providers, and handles the right-click menu and the shortcuts. |
| Content script   | `src/extension/content/`    | Runs in every page. Finds the images, asks for translations and draws them.                                                 |
| Offscreen page   | `src/extension/offscreen/`  | A page nobody sees. Reads the text in images (Classic mode) and puts the images together that are saved.                    |
| Popup            | `src/extension/popup/`      | The window behind the toolbar icon.                                                                                         |
| Settings         | `src/extension/options/`    | The settings page, in a tab of its own.                                                                                     |
| Local image page | `src/extension/local/`      | Translates an image from the reader's computer.                                                                             |
| Shared code      | `src/core/`                 | Text recognition, providers, drawing, history, and the types of all settings and messages.                                  |

In the service worker, `index.ts` does the work. `message-router.ts` finds the handler for a message,
`settings-manager.ts` loads, checks and saves the settings, `usage-limiter.ts` counts requests and
`context-menu-manager.ts` builds the right-click menu. In the content script, `index.ts` is again the
centre. `page-scanner.ts` decides which images count, `image-detector.ts` notices new ones and guesses
whether an image holds text, and `ui-controller.ts` shows messages and progress.

The content script runs in the page itself but not in frames inside it, so an image in an `<iframe>` is
out of reach.

## What happens to one image

1. The reader right-clicks an image and chooses **Translate with PanelTranslate**. The service worker
   passes that on to the page. Translate Page, the shortcut and auto-translate start at the next step.
2. The content script gives the `<img>` an id (`data-paneltranslate-id`), shows "Translating..." and
   sends the service worker a `TRANSLATE_IMAGE` message with that id and the picture. The service worker
   confirms it at once and works on it afterwards.
3. The service worker has the text found and translated by one of the two engines below. Right before it
   calls a provider, it checks the usage limits.
4. It sends the page the texts, their translations and their places (`TRANSLATION_COMPLETE`), or an
   `ERROR`. Both carry the id from step 2, which is how the content script knows the image again.
5. The content script draws the translation over the image. The service worker adds one to the count of
   the day and, where the settings say so, adds to the history and saves the image.

When a page puts another picture into the same `<img>`, as many readers do to show the next page, the
content script drops the id and the translation.

## Getting at the picture

The content script sends the picture itself, as a data URL, whenever the browser lets it read the
pixels the page has already downloaded. For an image from another site it usually may not. Then it sends
the image's address, and the extension downloads the image again, which its host permissions allow.

Many comic sites refuse such a download because it does not come from their own page. While one of
these is fetched, a temporary `declarativeNetRequest` rule adds the page's origin (never the full
address) as the referrer, for that image's host only. The rule is removed straight afterwards. Chrome
can stop the service worker at any moment, so rules that were left behind are removed when it starts.

## The two engines

**Classic** reads the text in the browser, with Tesseract, and sends only that text to the provider
chosen in the settings. When that provider fails, the text goes to the others that have a key, one after
the other. It translates up to three texts at a time. A text that fails everywhere is left out, and if
all of them fail the image has failed.

**AI** sends the image to a model that reads and translates it in one request. It uses the chosen
provider if that one can read images and has a key, and otherwise the first of Gemini, OpenAI and Claude
that has a key. The image is never sent to a second provider. These models read a page well but are loose
about where the text is, so `bubble-snap.ts` looks for the lettering in the picture itself and moves
each box onto it.

| Provider                 | Source in `src/core/translation/` | Classic | AI  |
| ------------------------ | --------------------------------- | ------- | --- |
| Google Cloud Translation | `index.ts`                        | yes     | no  |
| DeepL                    | `index.ts`                        | yes     | no  |
| Gemini                   | `gemini.ts`                       | yes     | yes |
| OpenAI                   | `openai.ts`                       | yes     | yes |
| Claude                   | `anthropic.ts`                    | yes     | yes |

`vision.ts` holds what the last three share in AI mode: the instructions to the model and the reading of
its answer. Each of the three also has a list of other models to try when the chosen one is not
available to the key. A request that fails on the network, or with status 429 or 5xx, is sent once more.

## Reading text in the browser

`src/core/ocr/` wraps [tesseract.js](https://github.com/naptha/tesseract.js). A service worker cannot
start the web worker that Tesseract needs, so this runs in the offscreen page. The local image page is
an ordinary page and runs it by itself. The Tesseract code ships in the package, because an extension
may not run code from elsewhere, and `workerBlobURL` is off because the extension's security policy
forbids workers made from a blob.

The language data is not in the package. For Japanese, English, Korean and Simplified Chinese it is
downloaded the first time (from `tessdata.projectnaptha.com`, else `cdn.jsdelivr.net`, else
`raw.githubusercontent.com`) and then kept in the extension's IndexedDB.

An image gets up to three passes. The first reads the whole image. The second reads up to eight speech
bubbles that the first one missed, cut out one by one, because Tesseract tends to skip bubbles that sit
on artwork. If nothing has been found by then, the third reads the image as one block of text. Lines
that belong together become one region. Images are read one after another, and Tesseract is closed after
90 seconds without work.

## Drawing the translation

The page keeps its own `<img>`, in its own place, whatever the display mode. The translation is a
single `<canvas class="paneltranslate-overlay">` over it that lets clicks through
(`src/core/overlay/`).

- **Overlay** draws only the labels, with the opacity from the settings.
- **Replace** draws the whole picture with solid labels, over the image.
- **Side by Side** makes room for two in the image's box: the original on the left, and the canvas with
  the translated picture on the right.

The canvas follows its image when the page scrolls or its layout changes, is cut off where a scrolling
panel cuts off the image, and stays under anything the page keeps above its images, such as a fixed
menu. Pages that a reader keeps hidden are drawn when they are first shown. An image that is enlarged by
more than half is drawn again, so that the text stays sharp.

A new display mode, color or text size is applied to translated images at once, without a new request.
Saved images and the local image page draw with `src/core/render-utils.ts` instead, onto the picture.

## Auto-translate

The list of sites in the settings (`autoTranslateSites`) decides where it is on. The right-click menu,
the switch in the popup and the settings page all change that list, and every open page follows it. The
shortcut changes only the page it is used on.

On such a page the content script translates every large image that seems to hold text, as soon as it
has loaded, including pages that a reader keeps hidden for later. Large means at least 200,000 pixels,
or at least 800 pixels high; if a page has no large images, smaller ones count too. Each image is a
request to the provider. When a usage limit is reached, auto-translate waits until the limit can pass
again.

## Messages

The parts talk through `chrome.runtime` and `chrome.tabs` messages. Their types are in
`src/core/types.ts`. A payload has the type `unknown`, and each handler checks it before use, with
`src/core/message-payload.ts`.

| Sent by            | Handled by       | Messages                                                                                                                                                                                  |
| ------------------ | ---------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Content script     | Service worker   | `TRANSLATE_IMAGE`, `SAVE_TRANSLATED_IMAGE`, `GET_SETTINGS`, `GET_SITE_AUTO_TRANSLATE_STATUS`, `CONTENT_SCRIPT_READY`                                                                      |
| Popup and settings | Service worker   | `GET_SETTINGS`, `SETTINGS_UPDATE`, `RESET_SETTINGS`, `IMPORT_SETTINGS`, `GET_API_KEYS`, `SAVE_API_KEYS`, `TEST_API_KEY`, `GET_HISTORY`, `CLEAR_HISTORY`, `GET_USAGE_STATS`, `CLEAR_CACHE` |
| Local image page   | Service worker   | `GET_SETTINGS`, `TRANSLATE_IMAGE` (AI mode), `TRANSLATE_TEXTS` (Classic mode)                                                                                                             |
| Service worker     | Content script   | `TRANSLATION_COMPLETE`, `ERROR`, `SETTINGS_CHANGED`, `TRANSLATE_CONTEXT_IMAGE`, `TRANSLATE_CURRENT_IMAGE`, `TOGGLE_AUTO_TRANSLATE`, `TOGGLE_ORIGINAL_VIEW`, `AUTO_TRANSLATE_ENABLED`      |
| Service worker     | Local image page | `TRANSLATION_COMPLETE`, `ERROR`                                                                                                                                                           |
| Popup              | Content script   | `GET_PAGE_INFO`, `TRANSLATE_ALL_IMAGES`                                                                                                                                                   |
| Service worker     | Offscreen page   | `OFFSCREEN_PING`, `OFFSCREEN_OCR`, `OFFSCREEN_COMPOSE`                                                                                                                                    |

## What is kept, and where

| Where                       | What                                                                                                                                                                                                                                                                                        |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `chrome.storage.sync`       | All settings, under `paneltranslate_settings`. Chrome copies them to the reader's other computers.                                                                                                                                                                                          |
| `chrome.storage.local`      | The keys (`google_api_key` and so on), the count of each day (`usage_<yyyy-mm-dd>`), the last 100 history entries (`pt_history`), the last 50 errors (`error_reports`) and the last 100 entries of the activity log (`paneltranslate_analytics`). The last three are off until switched on. |
| IndexedDB                   | The language data for Tesseract.                                                                                                                                                                                                                                                            |
| The service worker's memory | The translations of up to 1,000 recent texts (Classic mode only), and the requests of the last minute. Gone when Chrome stops the service worker.                                                                                                                                           |

`updateSettings` replaces the settings it is given as a whole. To change one field of a nested object,
such as `overlaySettings`, send the complete object. After each change the service worker sends the new
settings to every open tab.

The daily limit counts images and starts again at midnight UTC. The limit per minute counts requests in
the last 60 seconds. For both, 0 means no limit.

## What Chrome asks of the code

- **The service worker can stop at any moment.** Whatever it needs has to come back from storage, so
  every message waits for `ensureInitialized()`. A service worker that has just started behaves like one
  that has been running.
- **Each part is one file.** Service workers and content scripts cannot load shared chunks, so webpack
  does not split anything.
- **The offscreen page has `chrome.runtime` and nothing else.** Settings it needs travel in the message.
- **Several parts can hear the same message.** Messages for the offscreen page start with `OFFSCREEN_`,
  and the service worker leaves those alone. If it answered them too, its answer could arrive first.

## Tests

The unit tests in `tests/` run in Jest, with Chrome replaced by the mocks in `tests/setup.ts`. The
browser tests in `tests/e2e/` load `dist/` into a real Chromium. [TESTING_NOTES.md](../TESTING_NOTES.md)
says how to run both.

These keys in `chrome.storage.local` exist for the browser tests:

| Key                  | What it does                                                                          |
| -------------------- | ------------------------------------------------------------------------------------- |
| `pt_test_mode`       | Replaces every provider with one that puts the target language in front of each text. |
| `pt_lang_path`       | Where to download the language data from.                                             |
| `pt_ocr_languages`   | Which languages Tesseract reads, such as `eng`.                                       |
| `pt_google_endpoint` | Another address for Google Translate.                                                 |

## Code that nothing uses

The first version was planned larger than it was built, and parts of that plan are still in the source.
Nothing calls them, or nothing reads what they work out, so changing them changes nothing for a reader:

- the queue in `auto-translate-manager.ts`, with the `CHECK_RATE_LIMIT` message it sends;
- the sessions in `session-manager.ts`, with `SESSION_START` and `SESSION_END`, which nothing sends;
- the request queue, the costs and the tips in `cost-optimizer.ts` (its cache is in use);
- settings per site, `migrateSettings` and `exportSettings` in `settings-manager.ts`, and the settings
  `monthlyLimit`, `charactersPerDay`, `siteSpecificSettings` and `performance`;
- the ways of finding images in `page-scanner.ts` other than `getAllImages`;
- reading, exporting and filing reports in `error-reporter.ts`, and changing menu items in
  `context-menu-manager.ts`;
- `webpack.dev.js` and `webpack.prod.js`, the `@utils` alias, and `npm run build:analyze`, which makes
  the same build as `npm run build`.
