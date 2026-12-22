# Project Status

Updated: 22 December 2026, for version 1.1.8.

## Where this project actually stands

The extension works end to end, and tests check that on every push: over 850 unit tests, and browser tests that load the built extension into Chromium, run real Tesseract OCR on a fixture image and look at what a reader sees on the page. The tests use stand-ins for the translation providers. Translating with a real key was last checked by hand in December 2026, with OpenAI, while recording the how-to video.

It is not in the Chrome Web Store yet. 1.1.8 is the first version published as a GitHub release.

For honesty's sake: the design documents of 2025 described intent, not reality, and were removed in December 2026. The 2025 codebase never compiled after a refactor stopped halfway on 26 September 2025. The August 2026 rebuild fixed that and finished the feature set, and version 1.1.8 went through every setting and display mode and made each of them do what it says, or removed it.

## What works in 1.1.8

- Right-click translation of one image, Translate Page for all large images on a page, auto-translate per site, and a page that translates an image from your computer
- Classic mode (Tesseract, then Google, DeepL, Gemini, OpenAI or Claude) and AI mode (Gemini, OpenAI or Claude reads and translates the image in one call)
- Your own keys, tested from the settings page, kept on your computer
- Three ways to show a translation: over the original, in its place, or beside it, and a shortcut that switches back to the original
- Saving translated images, by hand or automatically
- Usage limits per day and per minute, and a cache for repeated texts in Classic mode
- A history of the last 100 translations, on your computer only and off by default

## Not done yet (the honest list)

- Chrome Web Store submission. The texts and pictures are ready in STORE_LISTING.md; it needs the $5 developer account.
- SECURITY: the Google and DeepL keys that sat in the old CHROME_TEST_RESULTS.md and .env must be rotated at the provider consoles. The documents are scrubbed, but the keys were exposed on disk for months.
- Images inside frames (`<iframe>`) are out of reach.
- There is no Firefox version, because Firefox has no offscreen documents. Edge and other Chromium browsers can load the same package, but nobody has tested it there.
- Translations are set in the computer's own fonts, which do not imitate the lettering of a comic.

## Next sensible steps

1. Rotate the exposed keys and submit to the Chrome Web Store.
2. Use it on real comic sites for a week, and tune text recognition and overlays on real pages.
3. Pick the next idea worth building from [ROADMAP.md](ROADMAP.md).
