# Project Status

Updated: 4 August 2026

## Where this project actually stands

v1.0.0. The extension works end to end and the claim is verified by automated tests, not vibes: 26 Jest unit tests and 4 Playwright tests that load the built extension into Chromium, run real Tesseract OCR on a fixture image, translate through the engine, and assert the overlay appears on the page and the history entry lands in storage.

For honesty's sake: everything before September 2025 in the old docs described intent, not reality. The 2025 codebase never compiled after the mid-refactor stopped on 26 September 2025, and no version was ever published to the Chrome Web Store. The August 2026 rebuild fixed five fatal integration bugs (pixels through messaging, canvas tainting, Tesseract in a service worker, request/response ID mismatch, placeholder icons) and finished the feature set.

## Shipped in v1.0.0

- Working pipeline: context menu → content script → background → offscreen Tesseract OCR → translation → positioned overlay
- Hybrid engines: Classic (Tesseract + Google/DeepL/Gemini text translation) and AI (Gemini vision, one call)
- Bring-your-own-key management for all three providers with validation, masking, and connection tests
- Local file translator page with in-page OCR and downloadable results
- Translation history (last 100, local only, clearable, can be disabled)
- MV3 lifecycle hardening, cost optimizer with cache-first lookups, real icons, store-ready package
- Test suite + deterministic test hooks (passthrough provider, local tessdata, forced OCR language)

## Not done yet (the honest list)

- Chrome Web Store submission (kit ready in STORE_LISTING.md; needs the $5 dev account, hosted privacy policy, and real-content screenshots)
- Firefox build (offscreen API differs; parked by choice)
- Batch "translate whole chapter" flow, reader mode, and the other mockup features (18 mockups remain future work)
- Overlay font matching is basic; vertical text rendering is serviceable, not beautiful
- SECURITY: the Google and DeepL keys that sat in the old CHROME_TEST_RESULTS.md and .env must be rotated at the provider consoles. The docs are scrubbed, but the keys were exposed on disk for months.

## Next sensible milestones

1. Rotate the exposed keys, host the privacy policy, submit to the Chrome Web Store.
2. Dogfood on real manga sites for a week; tune OCR confidence and overlay styling on real bubbles.
3. Pick the next mockup worth building (batch chapter mode is the likely winner).
