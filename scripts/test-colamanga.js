#!/usr/bin/env node

// Quick test script for PanelTranslate with colamanga.com
const { chromium } = require('playwright');
const path = require('path');
const fs = require('fs');

async function testColamanga() {
  console.log('🧪 Testing PanelTranslate with colamanga.com...\n');

  // Check if extension is built
  const distPath = path.join(__dirname, '..', 'dist');
  const manifestPath = path.join(distPath, 'manifest.json');

  if (!fs.existsSync(manifestPath)) {
    console.error('❌ Extension not built. Run "npm run build" first.');
    process.exit(1);
  }

  console.log('✅ Extension build found');

  let browser;
  try {
    // Launch browser with extension
    browser = await chromium.launch({
      headless: false, // Need to see the UI
      args: [
        `--disable-extensions-except=${distPath}`,
        `--load-extension=${distPath}`,
        '--no-sandbox',
        '--disable-dev-shm-usage',
      ],
    });

    const context = await browser.newContext();
    const page = await context.newPage();

    console.log('🚀 Browser launched with extension loaded');

    // Navigate to test page
    const testUrl = 'https://www.colamanga.com/manga-jq58315/1/417.html';
    console.log(`🔗 Navigating to: ${testUrl}`);

    try {
      await page.goto(testUrl, { waitUntil: 'networkidle' });
      console.log('✅ Page loaded successfully');
    } catch (error) {
      console.log('⚠️  Page load warning:', error.message);
      // Continue anyway - some manga sites have issues with automation
    }

    // Wait for page content to load
    await page.waitForTimeout(3000);

    // Check for manga images
    console.log('🖼️  Checking for manga images...');
    const images = await page.$$('img');
    console.log(`   Found ${images.length} images on page`);

    // Filter for likely manga panels (larger images)
    const mangaImages = [];
    for (const img of images) {
      try {
        const box = await img.boundingBox();
        if (box && box.width > 100 && box.height > 100) {
          const src = await img.getAttribute('src');
          if (src) {
            mangaImages.push({ element: img, src, width: box.width, height: box.height });
          }
        }
      } catch (e) {
        // Skip images that can't be measured
      }
    }

    console.log(`   Found ${mangaImages.length} potential manga images`);

    if (mangaImages.length === 0) {
      console.log('⚠️  No manga images detected. This could mean:');
      console.log('   - Images are loaded dynamically via JavaScript');
      console.log('   - Page uses lazy loading');
      console.log('   - Site requires specific user interaction');
      console.log('   - Content is behind authentication');
    }

    // Test extension presence
    console.log('🔌 Testing extension integration...');
    
    const extensionPresent = await page.evaluate(() => {
      // Check if content script is injected
      return !!window.panelTranslate || 
             document.querySelector('.paneltranslate-overlay') !== null ||
             document.querySelector('[data-paneltranslate]') !== null;
    });

    if (extensionPresent) {
      console.log('✅ Extension content script detected');
    } else {
      console.log('⚠️  Extension content script not detected');
      console.log('   This may be normal - script injects on user action');
    }

    // Test right-click context menu (simulate)
    if (mangaImages.length > 0) {
      console.log('🖱️  Testing right-click on first manga image...');
      try {
        await mangaImages[0].element.click({ button: 'right' });
        await page.waitForTimeout(1000);
        console.log('✅ Right-click performed (context menu should appear)');
      } catch (error) {
        console.log('⚠️  Right-click test failed:', error.message);
      }
    }

    // Check for console errors
    const errors = [];
    page.on('console', msg => {
      if (msg.type() === 'error') {
        errors.push(msg.text());
      }
    });

    await page.waitForTimeout(2000);

    if (errors.length > 0) {
      console.log('⚠️  Console errors detected:');
      errors.forEach(error => console.log(`   ${error}`));
    } else {
      console.log('✅ No console errors detected');
    }

    // Take screenshot for manual review
    const screenshotPath = path.join(__dirname, '..', 'test-results', 'colamanga-test.png');
    await page.screenshot({ path: screenshotPath, fullPage: true });
    console.log(`📸 Screenshot saved: ${screenshotPath}`);

    // Test summary
    console.log('\n📊 Test Summary:');
    console.log(`   Images found: ${mangaImages.length}`);
    console.log(`   Extension detected: ${extensionPresent ? 'Yes' : 'No'}`);
    console.log(`   Console errors: ${errors.length}`);
    console.log(`   Screenshot: ${screenshotPath}`);

    // Manual testing instructions
    console.log('\n🔧 Manual Testing Instructions:');
    console.log('1. Keep browser window open');
    console.log('2. Right-click on any manga image');
    console.log('3. Look for "Translate Image" in context menu');
    console.log('4. Click PanelTranslate extension icon in toolbar');
    console.log('5. Enable auto-translate and refresh page');
    console.log('6. Observe translation overlays appearing');

    console.log('\n⏳ Browser will stay open for manual testing...');
    console.log('   Press Ctrl+C to close when done');

    // Keep browser open for manual testing
    await new Promise(() => {}); // Wait indefinitely

  } catch (error) {
    console.error('❌ Test failed:', error);
    process.exit(1);
  }
}

// Handle graceful shutdown
process.on('SIGINT', () => {
  console.log('\n👋 Shutting down test...');
  process.exit(0);
});

testColamanga().catch(console.error);