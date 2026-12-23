# Changelog

## [Unreleased]

A clean-up of the source. What you see and how translating works stay the same.

### Fixed

- **With Keep Error Details on, changing a setting could be kept as an error itself:** "Could not establish connection. Receiving end does not exist." The extension sent the new settings to its own pages as well, where nothing listens for them. They now go only to the open tabs, which do.
- **`npm run lint`, and with it `npm run validate`, stopped with an error where bash runs npm's scripts.** Bash filled in the file patterns itself and gave ESLint one that matched nothing. The patterns in `lint`, `lint:fix`, `format` and `format:check` are now quoted.
- **The release workflow replaced a description written on GitHub** with a link to the list of commits, as it did with the one for 1.1.8. It now keeps the description and puts the link below it.

### Removed

- Parts of the first plan for the extension that were never put to use: the queue for auto-translate with its `CHECK_RATE_LIMIT` message, the sessions with `SESSION_START` and `SESSION_END`, the request queue, cost estimates and tips in `cost-optimizer.ts`, settings per site, and every function in `page-scanner.ts`, `error-reporter.ts` and `context-menu-manager.ts` that nothing called. `getRateLimit()` is gone from the translation providers. The cache of recent translations, the one part of `cost-optimizer.ts` in use, is now `src/core/translation/cache.ts`.
- The settings `monthlyLimit`, `charactersPerDay`, `siteSpecificSettings` and `performance`. No page showed them and nothing read them. Settings and exported files from earlier versions that still hold them load as before.
- `webpack.dev.js` and `webpack.prod.js`, which no script used and which could not run (they need a package that was never listed), the `@utils` alias, which pointed at a folder that does not exist, and `npm run build:analyze`, which made the same build as `npm run build`.
- More code that nothing used, found while checking the list above: load times and memory use, which the activity log measured and never kept, language detection and the lists of supported languages in the translation providers, layout analysis in the text recognition, a language selector for the page, and the message fields, types and functions that nothing read.
- 38 of the 80 rules in `content.css`, written for elements that no code creates, and `src/extension/onboarding/`, a stylesheet that no page loaded.
- The numbers of text recognitions and requests that were stored beside the day's count of translated images. Nothing read them, and the count itself carries on from what 1.1.8 stored.
- The `@` alias. `@core` and `@extension` stay.
- Nine npm packages that nothing used, and 88 more that only they needed: `css-minimizer-webpack-plugin`, `html-webpack-plugin`, `mini-css-extract-plugin`, `css-loader`, `style-loader` and four with Tesseract's language data, which the tests have their own copy of. The rules for stylesheets and pictures in `webpack.config.js` are gone too. No source file imports either: the build copies them. One of the nine had brought along `jest-util`, which `ts-jest` needs but does not install, so `jest-util` is now listed itself: without that, updating a package with npm 11 left it out and stopped the unit tests.

### Changed

- **ESLint 10 checks the code**, with version 8 of its TypeScript rules. ESLint 8 gets no more fixes. The settings moved from `package.json` to `eslint.config.js`, and `eslint-plugin-prettier` is gone, because its only rule was turned off.
- An error that replaces another one now carries the original as its `cause`, which helps when debugging. This concerns the text recognition, Google Translate, DeepL and the settings. The messages are the same.
- Working on the extension needs Node 22.18 or newer, the first version of Node 22 that every package accepts.

## [1.1.8] - 2026-12-22

### Fixed

- **None of the keyboard shortcuts worked.** Chrome uses Ctrl+Shift+T, Ctrl+Shift+A and Ctrl+Shift+O itself (reopen a tab, search tabs, bookmarks) and leaves a shortcut unset when an extension asks for one of those, so all three were "Not set" on a new install. They are now Alt+Shift+Y (translate the image under the pointer), Alt+Shift+U (auto-translate on or off for the page) and Alt+Shift+O (switch between the original and the translation). A shortcut you set yourself stays as it is.
- **Claude's default model was retired on 30 November 2026.** Anthropic now answers `claude-sonnet-4-5` with a 404, so Claude requests failed once before falling back to Claude Haiku 4.5, and in AI mode that happened on every image. The default is now `claude-sonnet-5-5`, falling back to `claude-haiku-5-5` and `claude-haiku-4-5`. A saved retired model (the old default was saved for everyone) is replaced with the default when settings load, and retired models are skipped rather than requested. Requests no longer send `temperature`, which Claude 5 models reject, ask Claude 5 models for low effort so their thinking stays short, leave room in `max_tokens` for that thinking, and report a refusal as "Claude declined to translate this content" instead of an empty-response error.

These came out of recording the how-to video:

- **AI-mode translations landed next to the text instead of on it.** OpenAI and Claude models read a page well but place their text boxes loosely, often half a bubble off, so part of the original stayed readable beside its translation. Each box is now moved onto the lettering of the speech bubble it lands on, found in the image itself (on your computer, nothing extra is sent), and grows into the free space of the bubble. Where there is no clear bubble, such as text drawn on the art or an open bubble, the model's own box is kept.
- **Translations of vertical Japanese came out sideways and cut in the middle of words.** English, and every other language that is not written in columns, now runs across the bubble, and shrinks until its longest word fits. That applies on the page, on the local-image page and in saved images. Japanese and Chinese translations of vertical text are set as such text is: upright letters, columns from right to left.
- **Translations in wide bubbles were tiny.** AI mode took a fifth of the box's height as the text size. It now starts from the size of the original lettering.
- **Testing a key in Settings checked the saved model, not the one in the field.** It now checks the model you typed, and says when it still has to be saved. OpenAI's Test button also shows "Testing..." and cannot be clicked twice, like the others.
- **The "translated" note hid the translation.** It sat in the middle of the image for up to six seconds. It now sits along the bottom edge. On an image taller than the window, such as a webtoon strip, that note and the "Translating..." one stay on the part you can see.
- **The numbers beside the opacity and text size sliders in Settings did not move with them.** They showed the saved value until the page was reloaded.
- **The user guide described things that do not exist,** such as a Pro subscription, a free tier, batch mode and per-site settings. It is now a short guide to what the extension does.
- **Packaging also made a "Firefox" file that Firefox cannot run.** `npm run package` now makes one file, `paneltranslate-v<version>.zip`, for Chrome and Edge.

These came out of trying every display mode and auto-translate on pages built the way comic readers are:

- **Side by Side never showed the translation.** The original shrank to half its size with nothing beside it, auto-translate paid for the same image twice, and Translate Page did not finish. The original and the translation now stand next to each other, the original on the left.
- **Replace moved and enlarged the picture, and took the original out of the page,** so it could not be shown again or translated again. The translation now takes exactly the place of the picture, and Alt+Shift+O shows the original.
- **A new display mode, color or text size only applied to images translated afterwards.** It now changes the images that are already translated too, at once and without a new request.
- **In a reader that shows the next page in the same image, the old translation stayed on top of the new page.** It now goes when the picture changes.
- **Pages that a reader loads ahead and keeps hidden never showed their translation.** They now do when their turn comes.
- **A translation slid off its picture** when an image above it loaded late, or when the comic scrolls inside a panel of the page, and it covered a site's fixed menu. It now stays on the picture, inside its panel and under the menu.
- **Translations were blurred when a reader enlarged the page.** They are now drawn again for the larger size.
- **Changing any setting switched auto-translate off on the pages that were open.** It now goes on.
- **The auto-translate switch in the popup did not start auto-translate.** It is now called "Auto-translate this site", and starts or stops it for that site at once.
- **The message "Auto-translate available" switched auto-translate off.** It appeared on sites where auto-translate was already on, and its Enable button turned it off for the page. The message is gone. "Enable auto-translate for this site" in the right-click menu says on the page that it is on.

These came out of taking the store screenshots, which led to checking what every setting and button really does:

- **Saved images and the local file translator ignored your overlay colors and opacity.** They always drew white plates with a grey outline and near-black text; of the settings under Overlay, only the text size was used. Both now look like the page.
- **Cache Translations and Clear Cache did nothing.** A repeated text came back from a second cache that neither of them reached, even right after clearing, and even after a change of provider. There is now one cache, and both control it. It is kept in memory only, so the Cache Duration setting, which nothing read, is gone.
- **Classic mode stopped translating after 1,000 texts in one sitting,** even with no limits set under Settings > Usage Limits. That hidden cap is gone.
- **"Share Anonymous Usage Data" and "Enable Telemetry" promised to send data. Nothing is ever sent,** and switching them could have no effect. They are now called Keep Error Details (which includes failed translations) and Keep an Activity Log, say that everything stays on this device, take effect when you save, and delete what they kept when you switch them off. Both are still off by default.
- **"Enable Auto-Translate", "Speech Bubble Detection" and "Preserve Original Text" did nothing** and are gone. Auto-translate is switched on per site, in the popup or the right-click menu. To see both versions, set Display Mode to Side by Side, or press Alt+Shift+O to switch between them.
- **Importing settings left out the engine mode, the AI models and the choice to save images automatically.** It now takes everything Export writes, and both Import and Reset reach the pages that are open.
- **The popup's Overlay Mode list did nothing.** It is now called Display Mode, as in Settings, and works. "Session Stats" always showed zeros. It is now "Translated on This Page" and counts the images and texts there. "Page translation started" appeared only when the whole page was finished.
- **The popup and the local-image page did not offer every language.** Traditional Chinese, Hindi, Thai and Vietnamese were missing from both, Arabic from the popup and Italian from the local-image page. All fifteen are now in every list.
- **The extension no longer asks for permission to show notifications.** It only used it for a welcome message on install, when the settings page opens anyway.

These came out of checking the privacy policy against what the extension does when something goes wrong:

- **A translation that failed in Classic mode did not say why.** The message was always to check the API key. It now shows what the provider answered, for example that a quota is used up.
- **Without an API key, Classic mode first downloaded its language data and read the image,** and failed only then. It now asks for a key at once.
- **After one failed connection, a provider stayed switched off** until Chrome restarted the extension or a key was saved. It is now asked again for the next image.
- **The local-image page showed the untranslated text as a finished translation** when translating failed, and counted the image. It now shows the reason instead.
- **Several descriptions in Settings were wrong.** Engine Mode and Translation Provider now say which service gets what, also for when you have saved more than one key. "Smart Font Matching" matched no fonts. It makes the translation as large as the original lettering, and is now called "Match the Original Text Size". Privacy & Data no longer says that things stay on your device "unless you opt in". They always do.

These came out of the new unit tests (each one is now a test that fails without its fix):

- **History said Gemini for every AI-mode translation,** even when OpenAI or Claude did the work. It now records the provider that answered.
- **Changing the OpenAI or Claude model in Settings had no effect** until the extension restarted or a key changed. The providers are now rebuilt when either model changes, as they already were for Gemini.
- **The settings page called OpenAI and Claude keys "DeepL".** Testing an OpenAI key said "DeepL API key is valid" and "DeepL key verified", and the OpenAI and Claude fields said "DeepL key not set" and showed DeepL's key format hint. Every provider now has its own label and hint, and the code no longer falls back to DeepL's for a provider it does not list.
- **Auto-translate skipped images in page sections whose class names merely contain "ad",** such as `reader`, `loaded`, `download` or `thread`, treating them as adverts. It now matches whole words in class names (`ad`, `ads`, `advert`, `advertisement`, `adsbygoogle` and forms like `ad-slot`, `ad_unit`, `adContainer`).
- **Messages on the page read their text as HTML,** and their close buttons did not work on pages with a strict Content Security Policy. They are now built from plain text, and the buttons work everywhere.
- **Each "Translating..." indicator left two window listeners behind** (scroll and resize). They are now removed when the indicator goes away or the page controller is torn down.

## [1.1.7] - 2026-12-08

### Fixed

- **The usage limits did nothing.** Settings > Usage Limits saved a daily limit and a requests-per-minute limit, but only the popup's usage bar ever looked at them. Both are now enforced in the background right before each provider call (the Classic translation call, the AI vision call, and the local-image page's text translation). The daily limit uses the same per-day counter the popup bar shows, plus images still being translated; requests per minute uses a sliding one-minute window. When a limit is reached the translation fails with a clear message ("Daily limit of 100 images reached. Change it in Settings > Usage Limits.") in the usual error notice, with no Retry button and no automatic retry, and auto-translate stops queueing new images until the limit can pass again. A limit of 0 or an empty field means no limit (the defaults stay 100 a day and 10 a minute); the settings page now says so and accepts 0. Importing settings no longer turns a 0 limit back into the default. Images translated on the local-image page now count toward the daily total too.
- **Auto-translate's rate-limit check had no handler.** The content script asked the background `CHECK_RATE_LIMIT` and got no answer, which read as "limit exceeded". The background now answers it, and a limit error is never retried.
- **The popup's provider list offered two of the five providers.** It now lists Google Translate, DeepL, Gemini, OpenAI and Claude, the same as the settings page, shows the saved choice, and saves to the same setting.
- **The popup's footer showed `v0.1.0`.** It now shows the installed version from the manifest. The settings page footer does the same instead of a hard-coded number.
- **The popup's usage bar could use the wrong limit.** It was drawn before settings had loaded, so it assumed 100 whatever you had set. It now waits for settings, and shows the count without a bar when there is no daily limit.
- **The Shortcuts section had fields that did nothing.** The text boxes were saved but never changed any shortcut, and "Open Settings" had no command at all. The section is now a read-only list of the extension's real shortcuts (from Chrome, or "Not set") with a "Change shortcuts in Chrome" button that opens `chrome://extensions/shortcuts`. The fake shortcut settings are removed and any stored values are ignored.
- **Engine Mode said AI mode needs a Gemini key.** It works with a Gemini, OpenAI or Claude key; the settings text and the local-image page now say so.
- **The local-image page overstated privacy.** It said the image is processed locally and nothing is uploaded except to your translation provider. It now says what happens: in Classic mode the text is read on your computer and only the detected text goes to your translation provider; in AI mode the image goes to your AI provider.
- **Help, Privacy and homepage links pointed at paneltranslate.com, which does not exist.** They now point to the project's GitHub page (Help and homepage) and `PRIVACY_POLICY.md` (Privacy).
- **Package metadata** (`repository`, `bugs`, `homepage`) pointed at the wrong GitHub project and now point to `Primus-Izzy/PanelTranslate`.
- **Importing settings dropped the Gemini, OpenAI and Claude provider choice.** The import check only knew Google Translate and DeepL, so an exported file that chose one of the three AI providers came back with the old provider. It now accepts every provider the popup and settings offer.
- **Contact addresses at paneltranslate.com, which does not exist,** in the privacy policy, the contributing guide and the user guide now point to GitHub issues. The design documents in `docs/` say at the top that they describe plans, not the extension as built.
- **`BUILD.md` described a build that does not exist.** It listed `workers/ocr-worker.js`, `vendors.js` and `common.js`, said Node 18, and left out the `offscreen`, `local` and `tesseract` outputs. It now matches `webpack.config.js` and a real `npm run build`, and requires Node 22.

## [Unreleased] - housekeeping pass

### Fixed

- **The popup's daily usage bar always showed 0.** It read `currentPeriod.imagesTranslated`, a field the background never sends, and the stored per-day counter (`incrementUsageCounter`) was never called: the only count lived in service-worker memory, which Chrome clears whenever the worker sleeps. Each translated image now adds one to the stored counter for the day (increments run one after another, so images finishing together are not lost), and `GET_USAGE_STATS` returns it as `imagesTranslatedToday`. Typing the message responses is what exposed this.
- **Message payloads are checked before use.** `ExtensionMessage.payload` was `any`; it is now `unknown`, and each handler reads it through `payloadRecord` and checks every field's type before using it. Image sources must be `{ kind: 'url', url }` or `{ kind: 'dataUrl', dataUrl }`. The offscreen document validates its OCR and compose requests the same way, since any extension context, content scripts included, can message it.
- **The error report dialog's privacy checkboxes did nothing.** "Include system info" and "Include settings" were read from the form and then discarded: `reportIssue` took no per-report options, so the reporter always fell back to its configured defaults. Unticking either changed nothing about what was sent. Both now govern the report through a `PrivacyOverrides` type threaded to `captureError`, covering the user agent, extension version, URL and settings. Lint found this one as a plain "assigned but never used", which is worth noting: it reads like a tidy-up and was a privacy control that did not work.
- **Lint had never run.** `eslintConfig.extends` named `@typescript-eslint/recommended`, which is not a resolvable config (the plugin form needs a `plugin:` prefix), so `npm run lint` failed instantly and `npm run validate` could never pass. With the config corrected, the first real run reported 74 problems. The 16 unused-variable and handful of correctness findings are worth acting on; the 50 `no-explicit-any` findings are a separate typing project and are left visible rather than silenced.
- **The OCR test suite was not testing OCR.** Its tesseract mock returned `data.words`, but the engine reads `data.lines` (it moved to line-level extraction because word boxes fragment into per-character noise on CJK), so every region assertion saw an empty array. `createWorker` also returned a fresh object per call, so a test's `mockRejectedValueOnce` landed on a throwaway and never reached the engine. The mock is now a single shared worker returning the line shape, and the error-path tests account for the tessdata fallback chain, which quietly retried a single induced failure into success.
- jsdom implements neither `OffscreenCanvas` nor `convertToBlob`, so seven `detectText` tests failed inside the catch block before any OCR logic ran, which read as a product failure. The canvas mock now provides it.
- Two tests asserted the wrong thing: `'xyz123!@#'` was expected to be unrecognised despite containing Latin letters, and a network-error test predated the 1.1.0 auto-retry so its single induced failure was recovered from. Both now assert the real behaviour, with new tests covering the cases they had been accidentally describing.

### Removed

- `activeTab` and `scripting` permissions. Neither is used anywhere in the source. Both appear in the install prompt and in Chrome Web Store review, so carrying them cost trust for nothing.
- `NotificationManager` (397 lines), constructed by the background service and never called once, and `onboarding-manager.ts` (466 lines), never imported at all.
- Seven testing documents totalling around 1,500 lines. They described a workflow against a manga URL that no longer exists, and asserted states ("Project Status: COMPLETE", "Build Status: SUCCESSFUL") that were not true. `TESTING_NOTES.md` is the accurate replacement.
- `temp-update-providers-line.py`, `test-validation.js` and `scripts/test-colamanga.js`, all dead.

### Changed

- **CI works again.** The workflows used Node 18 (end of life since April 2025) and actions GitHub has retired (`upload-artifact@v3`, CodeQL v2 without its `init` step), so the build and security jobs could not pass; `format:check` also failed on 28 files. CI now runs on Node 22: type check, lint, format, unit tests, the production build with `verify`, the end-to-end tests, and `npm audit` for the dependency that ships in the extension. Sources are formatted with Prettier (listed in `.git-blame-ignore-revs`).
- The weekly dependency workflow is replaced by Dependabot (`.github/dependabot.yml`). The release workflow builds, checks and attaches the store packages to the GitHub release; its store-upload jobs, which only ran for a different repository, are removed.
- Node 22 or newer is required for development. `npm audit fix` applied the non-breaking updates to the development tools.
- Every `no-explicit-any` finding is replaced with a precise type (`unknown` where the value comes from another context), so `npm run lint` now reports no problems.
- `API_SETUP_GUIDE.md` rewritten around the five providers, with the model fallback chains and a section on what a `limit: 0` quota error actually means.

## [1.1.6] - 2026-08-04

### Added

- **OpenAI and Claude alongside Gemini.** Both take a key on the settings page, both have a Test button that reports the provider's own error text, and both serve AI mode (reading the image directly) and Classic mode (translating OCR'd text). This matters because a single provider is a single point of failure: a Gemini key whose project has no free-tier allowance fails with `limit: 0` no matter how little you have used it, and until now that left AI mode with nowhere to go.
- **AI mode picks a provider instead of demanding one.** It uses the preferred provider when that one can read images and has a key, and otherwise falls back to whichever vision key is saved. A dead quota on one provider no longer blocks a working key on another.
- Model fields for OpenAI and Claude, each with its own fallback chain, so a retired model ID never strands a working key. Personal builds can seed `OPENAI_API_KEY` and `ANTHROPIC_API_KEY` from `.env` too.

### Fixed

- **Page-spanning overlays from near-empty OCR regions.** Tesseract occasionally returns a region covering most of a panel while holding only a stray character or two; the translation for it rendered as a band of text smeared across the artwork. Regions with three or fewer non-whitespace characters are now dropped when their box exceeds 30% of the image height or 50% of its width. Regions carrying real text are kept regardless of size. The rule now lives in an exported `dropSparseOversizedRegions` helper with its own unit tests, so it cannot go missing again.
- **The Save Changes button on the settings page did nothing.** Save sits in the sticky header, which is outside the `<form>`, and is a `type="button"`, so it could neither submit the form implicitly nor be associated with it. The only save path was the form's own `submit` event, which the button could not raise. Because the dirty tracking worked, the button still enabled itself and relabelled from "Saved" to "Save Changes" on every edit, so it looked live while silently discarding the change. Adding an API key and pressing Save left the key unsaved. The button now routes through the same submit path, and an e2e test asserts a key typed into the settings page actually reaches storage.

- **Ctrl+S on the settings page threw instead of saving.** The shortcut called the save handler with its own keydown event, and the handler built `new FormData(e.target)`; the target of a keydown is whatever had focus, never the form. The handler now resolves the form itself, so all three entry points behave the same.

- **"Cannot create item with duplicate id translate-image" on every service worker restart.** Context menu items were created as a side effect of the background service's constructor, which runs each time the worker wakes. Menus belong to the browser and outlive the worker, so every restart after the first tried to create an id that already existed. Menu definitions are now registered without touching Chrome, and a single memoised `install()` clears and recreates them once per worker lifetime. The failure was also invisible to the `try/catch` around it, because `contextMenus.create` reports through `runtime.lastError` rather than throwing; the callback now reads it.

- **Two different context menus were fighting over the same ids.** The constructor registered a flat "Translate with PanelTranslate" item, while `initialize()` separately cleared everything and built an unrelated nested menu that reused the id `translate-image` for a different handler. Which menu you got depended on whether the worker had handled a message yet. The nested set is gone; the documented flat menu is now the only definition.

- **Context menu clicks could not wake a sleeping worker.** `contextMenus.onClicked` was subscribed from an async initialiser. MV3 only routes an event to a dormant worker when the listener was attached during the worker's initial evaluation, so the listener is now attached in the constructor.

- **An uncaught TypeError in every open tab whenever the extension reloads.** Reloading or updating the extension orphans the content scripts already injected into open tabs: they keep running while `chrome.runtime` is torn away beneath them. The script then hit `chrome.runtime.onMessage` and threw `Cannot read properties of undefined (reading 'onMessage')` into the page console. All three entry points now check that the extension context is still alive first, and `sendMessage` reads `runtime.lastError` so a failed send no longer logs "Unchecked runtime.lastError" either.

- **Chinese text was always labelled Japanese.** The language guess tested a range that included the shared Han block as part of its Japanese check, and that check ran first, which left the `zh` branch unreachable for anything written purely in Han. Japanese is now identified by kana and Korean by hangul, both of which belong to one language only, and Han falls through to Chinese. The detected language picks the overlay font, so Chinese panels were being drawn with Japanese fonts.

### Changed

- The Playwright suite can run outside CI again. Three things stopped it. `playwright.config.ts` was matching a stray Jest-style file in `tests/e2e/` whose `@jest/globals` import killed collection for the whole run; it now matches only `*.spec.ts`. The spec hardcoded a Linux Chromium path that cannot exist on a developer machine; the path is now overridable through `PW_CHROMIUM_PATH` and falls back to Playwright's bundled build. And `getServiceWorker` handed back whatever `context.serviceWorkers()` held, which for an idle MV3 worker is a dead handle whose `evaluate` either rejects or lands somewhere without `chrome.storage`; it now loads an extension page to restart the worker and waits for a handle that answers.

  Note that the suite loads whatever sits in `dist/`, so run it against a clean `npm run build`. A personal build puts 56 MB of bundled traineddata there and `beforeAll` stops finishing.

## [1.1.5] - 2026-08-04

### Fixed

- **Cross-origin hotlink-protected images finally fetch.** The chapter strips on sites like wfwf433 are cross-origin (canvas capture is tainted) AND referer-checked (a plain fetch gets 403), which defeated both halves of 1.1.4. The background now installs a temporary declarativeNetRequest session rule that sets the Referer header to the reader page for requests to that image host, fetches, then removes the rule. Applies to OCR, AI mode, and save-image composition. New `declarativeNetRequest` permission.
- **"Successfully translated N images" no longer fires while translation is still running.** Translate Page awaited only the dispatch acknowledgement, not the pipeline. It now waits for each image's real outcome (overlay rendered, failed, or judged text-free) and reports true counts, e.g. "Translated 2 of 4 images; 2 failed".

### Changed

- **No more OS notification popups.** Success, failure, save, and cache toasts all live on the page now; the extension no longer sends system notifications for routine events.
- Debug bridge: the content script prints a per-page token to the console; posting `{__ptDebug: <token>, action: 'translateAll' | 'translateImage'}` from devtools drives a translation without the context menu. Pages cannot read the console, so only someone with devtools access can use it.

## [1.1.4] - 2026-08-04

### Fixed

- **"Failed to fetch image (403)" on hotlink-protected sites.** Most webtoon aggregators serve images to their own pages but refuse the extension's refererless re-download. The content script now captures the pixels the page already rendered (canvas at natural resolution, shipped as a data URL) and only falls back to a URL fetch when the canvas is cross-origin tainted. Applies to translation, auto-translate, and save-translated-page alike; when both paths fail the error now explains what to try instead of leaking an HTTP status.

## [1.1.3] - 2026-08-04

Classic mode no longer depends on a single community CDN, and "auto" finally
loads the right OCR models for Korean and Chinese comics.

### Fixed

- **"OCR engine initialization failed: TypeError: Failed to fetch."** Classic mode fetched traineddata exclusively from tessdata.projectnaptha.com, a community host that is unreachable from some networks (and was unreachable in live testing). Personal builds now ship the eng, jpn, kor, and chi_sim models inside the extension, so OCR runs with zero network. All builds additionally walk a fallback chain (projectnaptha, then two mirrors of the official tessdata_fast models) before giving up, and the failure message now says what to do instead of leaking a raw fetch error.
- **Auto language detection read Korean with Japanese models.** Source language "auto" loaded jpn+eng only, which quietly produced garbage on manhwa and manhua. Auto now loads jpn+eng+kor+chi_sim; explicit source languages behave as before.

## [1.1.2] - 2026-08-04

Fixes from first live use on a real webtoon site, plus a full settings redesign.

### Fixed

- **The popup claimed "No images found" on every page.** It read a session counter that nothing ever populated. It now asks the page's content script directly and shows a live count ("Translate Page (3 images)"); when the content script is unreachable (a tab opened before the extension loaded), it says "Refresh the page to activate" instead of lying about the page.
- **The ad filter was rejecting entire manga sites.** It matched "ad" as a substring of the image URL, so every image under /upload/, /read/, or /download/ paths was silently treated as an advertisement. All content filters (ads, navigation chrome, decorative) now match whole tokens only. Covered by new regression tests.
- **Valid Gemini keys were flagged "format looks unusual".** The heuristic demanded the AIza prefix, which newer AI Studio keys do not all carry. It now only rejects values that cannot plausibly be a key, and a successful Test replaces the guess with "key verified" on the field's own status line.

### Changed

- **Settings page redesigned around comfort.** The blue-heavy dark theme is gone. New warm, paper-like light theme with a single terracotta accent, soft neutral cards, and a sticky section navigation; systems set to dark mode get a matching warm-charcoal variant (no navy anywhere). Every control kept its identity, so nothing behavioral changed.
- "Translate Page" and auto-translate now stick to primary content images (real comic panels by pixel area), so a page of 80 chapter thumbnails no longer burns OCR time on covers. Pages with only modest images still fall back to translating everything processable.

## [1.1.1] - 2026-08-04

Settings and key-management release.

### Added

- **Settings page redesign.** Dark navy theme matching the original design mockups: surface cards, sticky blurred header, Inter type, styled inputs, sliders, history entries, and toasts. Every control keeps its ID and class, so behavior is unchanged.
- **Test unsaved keys.** The Test button now checks the key sitting in the field, before saving. Previously it only tested the stored key, so a freshly pasted key reported "API key not set". On success the toast reminds you to click Save.
- **Real Gemini errors.** The Gemini key test hits the models list endpoint and surfaces Google's actual message (invalid key, API disabled, quota) instead of a generic failure, and reports which model this key will use.
- **Gemini model fallback.** Default model is now gemini-2.5-flash. When a configured model has been retired (404/NOT_FOUND), calls walk the chain 2.5-flash, 2.0-flash, flash-latest, 1.5-flash and pin whichever answered, so a retired ID never strands a working key again.
- **Personal builds.** `npm run build:personal` compiles the extension with your own keys, read from a gitignored `.env`, and seeds them into extension storage on first run. `scripts/package.js` refuses to zip such a build and additionally scans the bundle for key-shaped strings, so store packages stay strictly bring-your-own-key.
- Get-a-key links for all three providers on the settings page.

### Changed

- **Translation history is now off by default.** Nothing is recorded unless Save Translation History is turned on under Privacy & Data. Existing profiles are flipped off once by a one-time migration; turning it back on afterwards sticks.
- Profiles still on the old default Gemini model (gemini-2.0-flash) are moved to gemini-2.5-flash by the same migration. Explicitly chosen models are left alone.

## [1.1.0] - 2026-08-04

Feature release, built and verified live on Japanese manga, Korean manhwa, and Chinese manhua fixtures.

### Added

- **Auto-translate verified and fixed.** Hands-off mode now actually works: whitelist a site (right-click → "Enable auto-translate for this site") and pages translate themselves as images load. Verified live: a two-panel Japanese + Korean chapter page translated fully in 14 seconds with zero clicks, decorative images skipped, no toast spam. Three wiring bugs fixed: the new-image callback never registered (the flag it checked was always false at construction), concurrent requests raced the offscreen document's startup ("Receiving end does not exist"; creation is now memoized behind a readiness ping), and OCR jobs from simultaneous images now queue through the single Tesseract worker instead of interleaving. Text-free images return a quiet NO_TEXT outcome instead of error notifications.
- **Retry.** Transient provider failures (network drops, 429s, 5xxs) retry automatically once with backoff. When a translation still fails, the error toast now carries a one-click Retry button, and re-invoking the context menu on an already-translated image forces a fresh translation instead of silently doing nothing.
- **Save translated pages.** A Save button on the ✓ toast saves that image's translated PNG to Downloads/PanelTranslate, and a settings toggle ("Auto-Save Translated Pages") saves every translation automatically. Composition happens in the offscreen document from the original bytes, so cross-origin pages save cleanly. New `downloads` permission.
- **Overlay text size.** A 60-160% slider in Settings scales translated text everywhere it renders: page overlays, the local translator, and saved images. Settings changes now push to open tabs immediately.
- **Show/hide original finished.** Ctrl+Shift+O now actually toggles between the original page and the translated view (overlays hide and restore instantly; previously a stub that destroyed the overlay).
- Korean (manhwa) and Chinese (manhua) OCR verified end to end; kor and chi_sim fixtures and traineddata added to the test rig.

### Fixed

- **Bubble rescue pass.** Tesseract's layout analysis drops speech bubbles that overlap artwork or carry thick borders (measured: such bubbles read as nothing at page level but 82-96% once cropped). The engine now detects bubble-shaped white blobs itself and OCRs their interiors, recovering bubbles on all three test panels.
- **Dark-page OCR.** Adaptive local binarization kicks in when a page is predominantly dark, where global thresholding previously erased light bubbles entirely (the manhua night-scene case).
- **Inverted preprocessing.** The contrast filter's formula produced a negative factor and inverted every preprocessed image since 0.1.0. Corrected to a true +20% contrast.
- Error toasts build their content with textContent instead of innerHTML (page-derived strings render inert), and the completion toast accepts clicks only when it hosts a button.

## [1.0.0] - 2026-08-04

First working release. The extension now does, verifiably, what the project always said it would.

### Fixed in live testing on real Japanese content (4 Aug, same release)

- OCR page segmentation switched from SPARSE_TEXT (which found only art noise on manga panels) to layout-aware AUTO with a SINGLE_BLOCK second pass for single-panel images. Measured on a three-bubble Japanese panel: zero bubbles found before, all three at 94-96% confidence after.
- Region extraction now uses line-level results with word-box unions, which fits CJK text far better than per-word boxes, plus a confidence gate that drops one/two-character art-noise regions.
- content.css pinned every overlay to the page origin with `top: 0 !important`, defeating the renderer's positioning on every site. Geometry rules removed from the class; the renderer now also self-corrects its position by measuring where the canvas actually landed.
- GoogleTranslateProvider accepts an endpoint override (`pt_google_endpoint` storage key) so the full HTTP provider path can be tested against a local emulator or self-hosted proxy.

### Fixed (the five bugs that kept every earlier build from working)

- Content script sent raw ImageData through chrome messaging, which breaks on any real page. It now sends the image URL and the background fetches the bytes under host permissions.
- Cross-origin manga images tainted the page canvas, killing pixel capture on the main use case. Fetching in the background removes the taint problem entirely.
- Tesseract cannot run in an MV3 service worker (no Worker constructor). OCR moved to an offscreen document, created on demand, with `workerBlobURL: false` to satisfy the extension CSP.
- The background replied with its own task id while the content script looked up its own image id, so overlays never rendered. The request `imageId` is now echoed back end to end.
- dist icons were 69-byte placeholders; real PNGs are now generated from the SVG sources.

### Added

- AI engine mode: Gemini reads and translates an image in one call, with normalized bounding boxes mapped back to pixels.
- Gemini as a third text provider (with key validation, testing, and model selection).
- Local file translator page: drag in an image, OCR runs in-page, download the translated result.
- Translation history: last 100 translations, stored locally, viewable in Settings, clearable, honoring the privacy toggle.
- Offscreen OCR host with idle shutdown; per-language traineddata loading (jpn+eng default instead of five languages at once).
- Service worker lifecycle hardening: every message waits for initialization; providers rebuild on storage changes.
- Handlers that were referenced but never existed: GET_SITE_AUTO_TRANSLATE_STATUS, CONTENT_SCRIPT_READY, TRANSLATE_TEXTS, GET_HISTORY, CLEAR_HISTORY.
- Test suite: 26 unit tests; 4 Playwright e2e tests driving the real extension with a deterministic passthrough provider and a local tessdata server.
- Store submission kit (STORE_LISTING.md) and privacy policy (PRIVACY_POLICY.md).

### Changed

- Cache lookups now happen before the duplicate-skip guard, so repeated text serves from cache instead of erroring.
- Removed the 3-character minimum for translation; single characters matter in CJK bubbles.
- Overlay reposition on scroll no longer clears the canvas.
- Manifest: v3 tightened; offscreen permission added; wrong Google endpoint in the CSP replaced by dropping the over-restrictive connect-src; unused externally_connectable removed; minimum Chrome 116.
- Webpack: no chunk splitting (MV3-safe self-contained bundles), Tesseract worker + SIMD core bundled, stray declaration output disabled. Package size ~5 MB.
- Error reporter made service-worker-safe (no window references).
- Docs rewritten to match reality; plaintext API keys scrubbed from the repo (rotate the old ones).

### Removed

- Hard-coded API keys anywhere in code or docs. All providers are strictly bring-your-own-key.
- temp-update-providers-line.py and stale aspirational status documents.

## [0.1.0] - 2025-09

TypeScript scaffold: architecture, managers, popup/options UI, cost optimizer, docs. Never compiled to a working extension; kept for history.
