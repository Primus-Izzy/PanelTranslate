# Testing Notes

Updated: 4 August 2026. This replaces the old CHROME_TEST_RESULTS.md, which was a set of untested instructions (and, worse, contained live API keys in plaintext; those keys must be rotated at the Google Cloud and DeepL consoles).

## Automated coverage (run these, believe these)

```bash
npm test               # 17 Jest suites, 186 tests, all passing
npx playwright test    # 5 e2e tests against the built extension in real Chromium
```

Jest stands at **186 passing, 0 failing** across 17 suites as of 8 December 2026
(157 across 12 suites on 5 August 2026). It was 145 of 154 before a housekeeping pass, and every one of those nine
failures turned out to be a broken test rather than broken behaviour:

- Seven `detectText` tests died on `canvas.convertToBlob is not a function`.
  jsdom implements neither `OffscreenCanvas` nor that method, so `detectText`
  threw inside its catch block before any OCR logic ran. The canvas mock in
  `tests/setup.ts` now provides it.
- The tesseract mock returned `data.words`, but the engine reads `data.lines`.
  It moved to line-level extraction on purpose, because word boxes fragment
  into per-character noise on CJK. Every region assertion was reading an empty
  array. `createWorker` also handed back a fresh object per call, so a test's
  `mockRejectedValueOnce` landed on a throwaway the engine never used. The mock
  is now one shared worker returning the line shape.
- Fixtures have to hold for the whole call, not just the first pass:
  `detectText` runs a bubble-rescue pass and retries as a single block when
  nothing was found, so a `mockResolvedValueOnce` of "no text" got the default
  fixture back on the retry.
- Two tests simply asserted the wrong thing. `'xyz123!@#'` was expected to be
  unrecognised despite containing Latin letters, and a network-error test
  predated the 1.1.0 auto-retry, so its single induced failure was recovered
  from. Both now assert real behaviour, and the cases they had accidentally
  been describing got tests of their own.
- The grouping fixture placed two lines side by side 47.5px apart against a
  40px threshold (twice the average height), spacing written back when
  extraction was word-level. It now stacks them, which is what line-level
  grouping is actually for.

**Lint had never run at all.** `eslintConfig.extends` named
`@typescript-eslint/recommended`, which is not resolvable (the plugin form needs
a `plugin:` prefix), so `npm run lint` failed instantly and `npm run validate`
could never pass. The first real run reported 74 problems. Most are
`no-explicit-any`, a separate typing project left visible at the time and finished
in December 2026: lint now reports no problems. Two were
worth chasing: a byte-order mark at the top of `api-keys.ts` (removed), and a
`while (true)` in the batch translator, which on inspection is a correct worker
pool with a guaranteed break, so it stays.

The Playwright suite passes 5 of 5 as of 5 August 2026, the full pipeline test
included (about 20 seconds end to end on this machine). Three things it needs
before it will run:

1. The Chromium build matching the pinned `@playwright/test`, via
   `npx playwright install chromium`. A newer Chromium already sitting in
   `ms-playwright` will not be used, and the launch fails naming the exact
   build it wanted.
2. A clean `npm run build` in `dist/`. The suite loads whatever is there, and a
   personal build puts 56 MB of bundled traineddata in it, after which
   `beforeAll` stops finishing. A clean build is about 5 MB.
3. Not the installed Google Chrome. Pointing `PW_CHROMIUM_PATH` at it looks
   tempting when the download is slow, but Chrome refuses `--load-extension`
   under `--headless=new` and the context dies at launch.

The extension itself was never the problem in any of the above: a diagnostic
launch confirmed the unpacked extension loads and its service worker starts at
`background.js` every time.

The e2e suite proves the full path with no network dependencies: a local server hosts a fixture page, a text image, and eng.traineddata; `pt_test_mode` installs a deterministic passthrough translator. Tests assert the overlay canvas renders on the page, the image is id-tagged, history is recorded, the options page exposes the provider key fields, and the local-file page translates a dropped image.

## Manual smoke test on real content

1. `npm run build`, load `dist/` at chrome://extensions (Developer mode → Load unpacked).
2. Open Settings, add a Gemini key (aistudio.google.com, free tier), set Engine Mode to AI, save.
3. Open any manga reader page, right-click a panel → "Translate with PanelTranslate".
4. Expect an overlay in 2-6 seconds. Check the history section in Settings afterwards.
5. Switch Engine Mode to Classic, add a Google or DeepL key, repeat. First Classic run downloads traineddata (~11 MB for jpn+eng), so allow 10-20 seconds once; later runs are cached.
6. Popup → "Translate Local Image" → drop a screenshot → Translate → Download Result.

## Key testing (v1.1.1)

The Test buttons on the settings page check the key currently typed in the field, even
before saving; with the field untouched they check the stored key. Gemini tests go
through the models list endpoint, so failures show Google's actual error text (invalid
key, API disabled, quota) and successes report which model the key will use. If the
configured Gemini model has been retired, live calls fall back down the chain
(2.5-flash, 2.0-flash, flash-latest, 1.5-flash) automatically.

Translation history is off by default since 1.1.1; the e2e pipeline test enables it
through the real settings path before asserting an entry is recorded.

## Known behaviors

- Classic mode accuracy drops on stylized or hand-lettered fonts; AI mode is the answer there.
- The first OCR in a session boots the wasm worker (~2-4 s); subsequent panels are faster.
- If no provider key is configured, translations fail fast with "Add an API key in Settings", by design.

## Multi-language verification (4 Aug 2026, v1.1.0)

Live pipeline runs against three fixture panels with real traineddata and the local
Google-API emulator: Japanese manga (3/3 bubbles), Korean manhwa (3/3, one rescued
by the bubble-blob pass), Chinese manhua night scene (3/3, enabled by adaptive
binarization). Feature checks in the same rig: auto-retry recovered from an
injected 503, show/hide original toggled overlays, save-translated-page produced a
completed download, and the 140% font scale visibly enlarged overlay text.
Fixtures: tests/e2e/fixtures/{manga,manhwa,manhua}.png with jpn/kor/chi_sim
traineddata under fixtures/tessdata/.

## Auto-translate verification (4 Aug 2026)

Hands-off run: site whitelisted through the real settings path, chapter page with a
Japanese panel, a Korean panel, and a decorative logo loaded, nothing clicked.
Both panels translated (6 bubbles, 14.4s including first-time traineddata load for
jpn+kor), the logo was skipped by the text heuristics, zero error toasts, and the
"Auto-translate available" prompt rendered for the detected site. Fixture:
tests/e2e/fixtures/chapter-page.html.
