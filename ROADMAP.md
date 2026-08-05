# Roadmap

Updated: 4 August 2026. Unlike this file's previous life, nothing here is pre-checked. A box gets ticked when the thing verifiably works.

## v1.0.0 — Working extension (DONE, 4 Aug 2026)

- [x] End-to-end pipeline: context menu → OCR → translate → overlay
- [x] Classic engine (Tesseract offscreen + Google/DeepL/Gemini)
- [x] AI engine (Gemini vision, one call)
- [x] BYOK key management for three providers
- [x] Local file translator
- [x] Translation history
- [x] Unit + e2e test suites
- [x] Store submission kit

## v1.1 — Publish and polish

- [ ] Rotate the previously exposed Google and DeepL keys
- [ ] Host PRIVACY_POLICY.md and submit to the Chrome Web Store
- [ ] Real-content store screenshots
- [ ] Dogfood on three manga sites; tune OCR confidence, overlay styling, vertical text
- [ ] Options page: surface engine mode on the popup for one-tap switching

## v1.2 — Reader features (from the May 2026 mockups)

- [ ] Batch chapter mode: queue every panel on the page with one click (mockup 13)
- [ ] Reader mode overlay controls (mockup 12)
- [ ] Site whitelist manager UI (mockup 09)
- [ ] Keyboard shortcut editor (mockup 10)

## v2.0 — Growth, only if v1 earns it

- [ ] Firefox port (different offscreen story; content-page OCR path)
- [ ] Font matching v2 (mockup 11)
- [ ] Offline translation option (mockup 15)
- [ ] Landing page + onboarding flow (mockups 06, 07)
- [ ] Monetization decision: stay free BYOK, or add a hosted-key tier. Stripe work waits for real users asking for it.

## Explicitly not planned

- Collecting user data or adding accounts. The privacy stance is the product's spine.
- Scraping or bundling copyrighted manga. The extension translates what the user is already viewing.
