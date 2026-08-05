# PanelTranslate Testing Guide

This guide covers all aspects of testing the PanelTranslate browser extension.

## Testing Overview

PanelTranslate uses multiple testing approaches:
- **Unit Tests**: Core module functionality (Jest)
- **Integration Tests**: Component interaction (Jest)
- **E2E Tests**: Full browser extension testing (Playwright)
- **Manual Tests**: Real-world usage scenarios
- **Performance Tests**: Memory usage and speed

## Quick Test Commands

```bash
# Run all unit tests
npm test

# Run tests with coverage
npm run test:coverage

# Run E2E tests
npm run test:e2e

# Run E2E tests with UI
npm run test:e2e:ui

# Run specific test file
npm test -- translation-engine.test.ts
```

## Manual Testing

### 1. Extension Installation

**Chrome/Edge:**
```bash
# Build extension
npm run build

# Load in browser
npm run load:chrome

# Or manually:
# 1. Open chrome://extensions/
# 2. Enable Developer mode
# 3. Click "Load unpacked"
# 4. Select the 'dist' folder
```

**Firefox:**
```bash
npm run load:firefox

# Or manually:
# 1. Open about:debugging
# 2. Click "This Firefox"
# 3. Click "Load Temporary Add-on"
# 4. Select manifest.json from 'dist' folder
```

### 2. Basic Functionality Testing

#### Test Image Translation
1. Navigate to a page with images containing text
2. Right-click on an image → "Translate Image"
3. Verify OCR detects text correctly
4. Verify translation appears as overlay
5. Test different overlay modes (overlay, side-by-side, replace)

#### Test Auto-Translate
1. Open extension popup
2. Enable auto-translate for current site
3. Refresh page or navigate to new images
4. Verify automatic translation occurs
5. Test disabling auto-translate

#### Test Settings
1. Right-click extension icon → Options
2. Change translation provider
3. Modify overlay settings (colors, opacity, mode)
4. Test different target languages
5. Save settings and verify persistence

### 3. Edge Case Testing

#### Image Types
- [ ] PNG images (lossless)
- [ ] JPEG images (compressed)  
- [ ] WebP images
- [ ] SVG images
- [ ] High DPI/Retina images
- [ ] Very small images (under 100px)
- [ ] Very large images (over 2000px)

#### Text Scenarios
- [ ] Simple horizontal text
- [ ] Vertical text (Japanese manga style)
- [ ] Mixed language content
- [ ] Stylized fonts
- [ ] Low contrast text
- [ ] Overlapping text regions
- [ ] Text with backgrounds/patterns

#### Network Conditions
- [ ] Normal internet connection
- [ ] Slow connection (throttled)
- [ ] Intermittent connection
- [ ] No internet connection
- [ ] API rate limiting simulation

### 4. Performance Testing

#### Memory Usage
```bash
# Monitor extension memory in browser
# Chrome: chrome://extensions/ → Details → Inspect views
# Check memory usage over time
```

#### Translation Speed
- Single image: < 3 seconds
- Complex image: < 10 seconds
- Batch translation: < 5 seconds per image

#### Resource Impact
- CPU usage should remain reasonable
- No memory leaks after multiple translations
- Browser should remain responsive

## Automated Testing

### Unit Tests

Located in `tests/` directory:
- `core/ocr/` - OCR engine tests
- `core/translation/` - Translation provider tests
- `core/overlay/` - Overlay rendering tests
- `extension/` - Browser extension component tests

**Running Unit Tests:**
```bash
# All unit tests
npm test

# Watch mode for development
npm run test:watch

# Coverage report
npm run test:coverage

# Specific test suite
npm test -- --testNamePattern="OCR"
```

### E2E Tests

Located in `tests/e2e/` directory using Playwright:
- Extension loading and injection
- Manual translation workflows
- Auto-translate functionality  
- Settings persistence
- Error handling
- Performance metrics

**Running E2E Tests:**
```bash
# Headless mode
npm run test:e2e

# With browser UI visible
npm run test:e2e:headed

# Interactive test runner
npm run test:e2e:ui

# Specific test file
npx playwright test basic-translation.test.ts
```

### CI/CD Testing

GitHub Actions automatically run:
- Unit tests on all commits
- E2E tests on pull requests
- Performance regression tests
- Security vulnerability scans

## Test Data

### Test Images

Create test images for different scenarios:

```bash
# Generate test icons
npm run icons

# Use test image templates
cat > test-page.html << 'EOF'
<!DOCTYPE html>
<html>
<body>
  <h1>PanelTranslate Test Page</h1>
  <img src="test-manga.png" alt="Manga page">
  <img src="test-ui.png" alt="UI screenshot">
</body>
</html>
EOF
```

### Mock API Responses

For testing without real API calls:
- Mock Google Translate responses
- Mock DeepL API responses  
- Simulate network errors
- Test rate limiting scenarios

## Debugging Tests

### Browser DevTools
```bash
# Chrome extension debugging
chrome://extensions/ → PanelTranslate → Details → Inspect views: background page

# View console logs
F12 → Console → Filter by extension

# Network debugging  
F12 → Network → Filter API calls
```

### Test Debugging
```bash
# Debug Jest tests
npm test -- --verbose --detectOpenHandles

# Debug Playwright tests  
npx playwright test --debug

# Screenshot on test failure
npx playwright test --screenshot=only-on-failure
```

## Testing Checklist

### Pre-Release Testing

**Functionality:**
- [ ] All core features work as expected
- [ ] Settings persist correctly
- [ ] Performance is acceptable
- [ ] No console errors in normal usage
- [ ] Works across different websites

**Browser Compatibility:**
- [ ] Chrome (latest version)
- [ ] Firefox (latest version)
- [ ] Edge (latest version)
- [ ] Different screen sizes/resolutions

**Edge Cases:**
- [ ] No internet connection
- [ ] Invalid API keys
- [ ] Corrupted extension files
- [ ] Very slow devices
- [ ] High memory pressure

**Security:**
- [ ] No sensitive data exposed
- [ ] API keys encrypted/secured
- [ ] Permissions are minimal
- [ ] No code injection vulnerabilities

### Performance Benchmarks

**Target Metrics:**
- Extension startup: < 500ms
- Image OCR processing: < 5s
- Translation API call: < 2s  
- Overlay rendering: < 1s
- Memory usage: < 50MB steady state
- No memory leaks after 100 translations

## Troubleshooting

### Common Issues

**Extension won't load:**
- Check manifest.json syntax
- Verify all files are in dist/
- Check browser console for errors

**Tests failing:**
- Ensure extension is built: `npm run build`
- Check test environment: `npm run verify`
- Clear browser cache/extensions

**Performance issues:**
- Profile with browser DevTools
- Check for memory leaks
- Monitor API rate limits

### Getting Help

1. Check console errors first
2. Review test output and screenshots  
3. Check GitHub Issues for similar problems
4. Run `npm run verify` to check build
5. Create detailed bug report with:
   - Browser version
   - Extension version  
   - Steps to reproduce
   - Console errors
   - Screenshots

---

## Continuous Improvement

Testing is an ongoing process. Regularly:
- Add tests for new features
- Update tests when bugs are found
- Review and improve test coverage
- Optimize test performance
- Keep test data current

For more details, see [BUILD.md](./BUILD.md) and [CONTRIBUTING.md](./CONTRIBUTING.md).