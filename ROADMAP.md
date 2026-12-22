# Roadmap

Updated: 22 December 2026. A box gets ticked when the thing verifiably works.

## 1.0, August 2026: a working extension

- [x] End-to-end pipeline: context menu, OCR, translation, overlay
- [x] Classic engine (Tesseract in an offscreen page)
- [x] AI engine (one call to a vision model)
- [x] Bring-your-own-key management
- [x] Local file translator
- [x] Translation history
- [x] Unit and browser tests

## 1.1, up to December 2026: everything does what it says

- [x] Five providers in Classic mode, three of them (Gemini, OpenAI, Claude) in AI mode
- [x] Saving translated images, by hand or automatically
- [x] Auto-translate per site: a list in Settings, a switch in the popup, an entry in the right-click menu
- [x] Overlay, Replace and Side by Side, without taking the page's own images out of it
- [x] Usage limits that are enforced
- [x] Keyboard shortcuts that Chrome accepts, listed in Settings with a button to change them in Chrome
- [x] Texts and pictures for the Chrome Web Store
- [ ] Rotate the previously exposed Google and DeepL keys
- [ ] Submit to the Chrome Web Store
- [ ] Use it on three comic sites for a week; tune OCR confidence, overlay styling and vertical text

## Ideas for later

The numbers refer to the early sketches in [mockups/](mockups/README.md).

- [ ] Engine mode in the popup, to switch with one click
- [ ] Reader mode with overlay controls (mockup 12)
- [ ] Translate a whole chapter across several pages (mockup 13); Translate Page already does all images on one page
- [ ] Fonts that look like the original lettering (mockup 11)
- [ ] Translation without a provider, offline (mockup 15)
- [ ] A Firefox version, which needs another place to run OCR
- [ ] Monetization decision: stay free with your own key, or add a hosted-key tier. Payment work waits for real users asking for it.

## Explicitly not planned

- Collecting user data or adding accounts. The privacy stance is the product's spine.
- Scraping or bundling copyrighted manga. The extension translates what the user is already viewing.
