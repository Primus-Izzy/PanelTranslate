# PanelTranslate Build Guide

How to build, test and package the extension.

## Prerequisites

- **Node.js** >= 22 (see `engines` in `package.json`)
- **npm** >= 9
- **Git**
- **Chrome** 116 or newer, to load the result

## Quick Start

```bash
# Install dependencies. This also makes a first build in dist/
npm ci

# Rebuild on every change
npm run dev

# Production build
npm run build

# Check everything and make the zip for the store
npm run package
```

Load `dist/` through `chrome://extensions`: turn on **Developer mode**, click **Load unpacked** and choose the folder. After a rebuild, click the reload arrow on the extension's card there, then reload the page you test on.

## Available Scripts

### Building

- `npm run dev` - Build into `dist/` and rebuild on every change
- `npm run build:dev` - One development build, with source maps
- `npm run build` - Production build
- `npm run build:personal` - Production build with your own API keys in it, for your browser only (see [README.md](README.md))
- `npm run build:full` - Type check, lint, unit tests with coverage, then the production build
- `npm run verify` - Check that `dist/` holds every file the extension loads, and a valid manifest
- `npm run load:chrome` - Open a Chromium browser with `dist/` loaded
- `npm run package` - Type check, lint and unit tests, then zip `dist/`. It does not build, so run `npm run build` first
- `npm run clean` - Delete `dist/` and `coverage/`

### Testing and code quality

- `npm test` - Unit tests
- `npm run test:watch` - Unit tests, run again on every change
- `npm run test:ci` - Unit tests with the coverage floor
- `npm run test:e2e` - Browser tests on `dist/` (the first run needs `npx playwright install chromium`)
- `npm run type-check` - TypeScript type check
- `npm run lint` - ESLint; `npm run lint:fix` repairs what it can
- `npm run format` - Format `src/` with Prettier; `npm run format:check` only checks
- `npm run validate` - Type check, lint and `test:ci`

## Webpack Configuration

`webpack.config.js` makes every build. `NODE_ENV=production`, which `npm run build` sets, makes it the production one.

### Entry Points

Each entry is bundled into a single self-contained file, with no chunk splitting (MV3 service workers and content scripts cannot load shared chunks).

| Entry | Source | Output |
| --- | --- | --- |
| `background` | `src/extension/background/index.ts` | `background.js` (service worker) |
| `content` | `src/extension/content/index.ts` | `content.js` (content script) |
| `popup` | `src/extension/popup/index.ts` | `popup.js` |
| `options` | `src/extension/options/index.ts` | `options.js` |
| `offscreen` | `src/extension/offscreen/index.ts` | `offscreen.js` (runs Tesseract OCR for the background) |
| `local` | `src/extension/local/index.ts` | `local.js` (the "Translate Local Image" page) |

The production build minifies the JavaScript with Terser and makes no source maps. HTML, CSS and icons are copied as they are.

### Output Structure

This is the output of `npm run build`:

```
dist/
├── manifest.json
├── background.js
├── content.js
├── content.css
├── popup.js
├── popup.html
├── popup.css
├── options.js
├── options.html
├── options.css
├── offscreen.js
├── offscreen.html
├── local.js
├── local.html
├── local.css
├── icons/                 # icon-16/32/48/128/512 .png
└── tesseract/
    ├── worker.min.js      # Tesseract worker (plus worker.min.js.LICENSE.txt)
    └── core/
        └── tesseract-core-simd.wasm.js   # OCR engine (wasm, SIMD build)
```

`npm run build:personal` additionally copies OCR language data to `dist/tessdata/` and embeds the owner's API keys; do not publish those builds. `npm run package` refuses to zip one.

## Releasing

1. Set the new version in `manifest.json` and `package.json`, and describe the changes in `CHANGELOG.md`.
2. Push a tag with the same number, such as `v1.1.8`, or [publish a release](https://github.com/Primus-Izzy/PanelTranslate/releases/new) with that tag if you want to write its description first. GitHub then runs the checks, builds the extension, and attaches `paneltranslate-v1.1.8.zip` to the release (`.github/workflows/release.yml`).
3. Upload that file to the [Chrome Developer Dashboard](https://chrome.google.com/webstore/devconsole). [STORE_LISTING.md](STORE_LISTING.md) has the texts and pictures.

`.github/workflows/ci.yml` runs on every push: type check, lint, format check and unit tests, the build with `npm run verify`, the browser tests, and an audit of the packages that ship in the extension.

## Browsers

The extension is built and tested for Chrome 116 or newer. Other Chromium browsers, Edge among them, can load the same package, but it has not been tested there. There is no Firefox version: the extension needs offscreen documents and a service worker background, which Firefox does not have.

## Troubleshooting

**The build fails after an update.** Start clean:

```bash
npm run clean
npm run clean:cache
npm ci
npm run build
```

**The build runs out of memory.** Give Node.js more:

```bash
export NODE_OPTIONS="--max-old-space-size=4096"
npm run build
```

**The browser tests do not start.** See [TESTING_NOTES.md](TESTING_NOTES.md).

For how to contribute, see [CONTRIBUTING.md](CONTRIBUTING.md).
