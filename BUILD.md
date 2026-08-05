# PanelTranslate Build Guide

This guide covers building, testing, and packaging the PanelTranslate browser extension.

## Prerequisites

- **Node.js** >= 18.0.0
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
- **Base**: `webpack.config.js` - Shared configuration
- **Development**: `webpack.dev.js` - Development optimizations
- **Production**: `webpack.prod.js` - Production optimizations

### Entry Points
- `background.js` - Service worker/background script
- `content.js` - Content script for page interaction
- `popup.js` - Extension popup interface
- `options.js` - Settings/options page
- `workers/ocr-worker.js` - OCR processing worker

### Output Structure
```
dist/
├── manifest.json          # Extension manifest
├── background.js          # Background script
├── content.js            # Content script
├── popup.js              # Popup interface
├── popup.html            # Popup HTML
├── options.js            # Options page script
├── options.html          # Options page HTML
├── popup.css             # Popup styles
├── options.css           # Options styles
├── content.css           # Content script styles
├── vendors.js            # Third-party libraries
├── common.js             # Shared code chunks
└── icons/                # Extension icons
```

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
- **Code Splitting** - Vendor and common chunks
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
- Ensure Node.js >= 18.0.0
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