# PanelTranslate Build Guide

This guide covers building, testing, and packaging the PanelTranslate browser extension.

## Prerequisites

- **Node.js** >= 22 (see `engines` in `package.json`)
- **npm** >= 9.0.0
- **Git** (for version control)

## Quick Start

```bash
# Install dependencies
npm install

# Start development
npm run dev

# Build for production
npm run build

# Package for store submission
npm run package
```

## Available Scripts

### Development
- `npm run dev` - Start development build with watch mode
- `npm run build:dev` - Single development build
- `npm run load:chrome` - Load extension in Chrome for testing
- `npm run load:firefox` - Load extension in Firefox for testing

### Production
- `npm run build` - Production build with optimization
- `npm run build:full` - Full build with validation pipeline
- `npm run verify` - Verify build integrity and completeness
- `npm run package` - Create distribution packages

### Testing & Quality
- `npm run test` - Run test suite
- `npm run test:watch` - Run tests in watch mode
- `npm run test:coverage` - Generate coverage reports
- `npm run test:ci` - Run tests in CI mode
- `npm run lint` - Check code style and errors
- `npm run lint:fix` - Auto-fix linting issues
- `npm run format` - Format code with Prettier
- `npm run type-check` - TypeScript type checking
- `npm run validate` - Run all quality checks

### Utilities
- `npm run clean` - Clean build artifacts
- `npm run clean:cache` - Clear build caches

## Build Architecture

### Webpack Configuration
- `webpack.config.js` is the only configuration `npm run build`, `build:dev` and `dev` use. It sets the mode from `NODE_ENV` / `--mode`.
- `webpack.dev.js` and `webpack.prod.js` are not referenced by any script (they need `webpack-merge`, which is not listed in `package.json`).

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

### Output Structure
This is the real output of `npm run build`:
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

`npm run build:personal` additionally copies OCR language data to `dist/tessdata/` and embeds the owner's API keys; do not publish those builds.

## Development Workflow

### 1. Setup Development Environment
```bash
npm install
npm run dev
```

### 2. Load Extension in Browser
```bash
# For Chrome
npm run load:chrome

# For Firefox
npm run load:firefox
```

### 3. Make Changes
- Edit source files in `src/`
- Changes are automatically rebuilt in dev mode
- Reload extension in browser to see changes

### 4. Test Changes
```bash
npm run test
npm run lint
npm run type-check
```

## Production Build

### 1. Full Build Pipeline
```bash
npm run build:full
```

This runs:
- TypeScript type checking
- ESLint code quality checks
- Jest test suite
- Webpack production build
- Build verification

### 2. Manual Build
```bash
npm run build
npm run verify
```

### 3. Package for Distribution
```bash
npm run package
```

Creates:
- `paneltranslate-v{version}.zip` - Universal package
- `paneltranslate-chrome-v{version}.zip` - Chrome Web Store
- `paneltranslate-firefox-v{version}.zip` - Firefox Add-ons

## Build Optimization

### Production Features
- **Code Minification** - Terser for JavaScript, CSS minimizer
- **Dead Code Elimination** - Webpack tree shaking
- **No Code Splitting** - every entry is one self-contained file
- **Asset Optimization** - Compressed images and fonts
- **Source Map Generation** - Disabled in production for security

### Performance Metrics
- Bundle size limits enforced
- Build time optimization
- Runtime performance monitoring

## Troubleshooting

### Common Issues

**Build Failures**
```bash
# Clear cache and rebuild
npm run clean
npm run clean:cache
npm install
npm run build
```

**TypeScript Errors**
```bash
# Check types without building
npm run type-check
```

**Linting Issues**
```bash
# Auto-fix common issues
npm run lint:fix
```

**Test Failures**
```bash
# Run tests with detailed output
npm run test -- --verbose
```

### Environment Issues

**Node.js Version**
- Ensure Node.js >= 22
- Use `nvm` for version management

**Memory Issues**
```bash
# Increase Node.js memory limit
export NODE_OPTIONS="--max-old-space-size=4096"
npm run build
```

**Windows-specific Issues**
- Use Git Bash or PowerShell
- Ensure proper path separators in configs

## Browser Compatibility

### Chrome
- Manifest V3 required
- Chrome 88+ supported
- Uses chrome.* APIs

### Firefox
- Manifest V3 compatible
- Firefox 109+ supported
- Uses browser.* APIs with polyfills

### Edge
- Chromium-based Edge supported
- Same requirements as Chrome

## Store Submission

### Chrome Web Store
1. Use `paneltranslate-chrome-v{version}.zip`
2. Upload to Chrome Developer Dashboard
3. Complete store listing information
4. Submit for review

### Firefox Add-ons
1. Use `paneltranslate-firefox-v{version}.zip`
2. Upload to Firefox Add-on Developer Hub
3. Complete listing information
4. Submit for review

## Continuous Integration

The build system is designed for CI/CD pipelines:

```yaml
# Example GitHub Actions workflow
- name: Build and Test
  run: |
    npm ci
    npm run validate
    npm run build
    npm run verify
    npm run package
```

## Contributing

When contributing to the build system:

1. Test changes across all build modes
2. Update documentation for new scripts
3. Maintain backward compatibility
4. Follow existing patterns and conventions

For more information, see [CONTRIBUTING.md](./CONTRIBUTING.md).