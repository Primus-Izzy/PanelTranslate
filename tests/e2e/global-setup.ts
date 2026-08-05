import { chromium, FullConfig } from '@playwright/test';
import path from 'path';
import fs from 'fs';
import { execSync } from 'child_process';

async function globalSetup(config: FullConfig) {
  console.log('🚀 Setting up PanelTranslate E2E tests...\n');

  // Ensure extension is built
  const distPath = path.join(__dirname, '..', '..', 'dist');
  const manifestPath = path.join(distPath, 'manifest.json');

  if (!fs.existsSync(manifestPath)) {
    console.log('📦 Building extension for testing...');
    try {
      execSync('npm run build', { stdio: 'inherit', cwd: path.join(__dirname, '..', '..') });
      console.log('✅ Extension built successfully\n');
    } catch (error) {
      console.error('❌ Failed to build extension:', error);
      process.exit(1);
    }
  } else {
    console.log('✅ Extension build found\n');
  }

  // Verify extension files
  const requiredFiles = ['background.js', 'content.js', 'popup.js', 'popup.html'];
  const missingFiles = requiredFiles.filter(file => !fs.existsSync(path.join(distPath, file)));

  if (missingFiles.length > 0) {
    console.error('❌ Missing extension files:', missingFiles);
    process.exit(1);
  }

  // Create test results directory
  const testResultsDir = path.join(__dirname, '..', '..', 'test-results');
  if (!fs.existsSync(testResultsDir)) {
    fs.mkdirSync(testResultsDir, { recursive: true });
  }

  // Create screenshots directory
  const screenshotsDir = path.join(__dirname, '..', '..', 'screenshots');
  if (!fs.existsSync(screenshotsDir)) {
    fs.mkdirSync(screenshotsDir, { recursive: true });
  }

  // Test if Chromium can load the extension
  console.log('🔍 Testing extension loading...');
  try {
    const browser = await chromium.launch({
      args: [
        `--disable-extensions-except=${distPath}`,
        `--load-extension=${distPath}`,
        '--no-sandbox',
        '--disable-dev-shm-usage',
      ],
    });

    const context = await browser.newContext();
    const page = await context.newPage();

    // Test basic page loading
    await page.goto('data:text/html,<html><body><h1>Extension Test</h1></body></html>');
    
    // Wait for potential extension loading
    await page.waitForTimeout(2000);

    await browser.close();
    console.log('✅ Extension loading test passed\n');
  } catch (error) {
    console.error('❌ Extension loading test failed:', error);
    // Don't exit - let tests run and potentially provide more info
  }

  console.log('🎯 E2E test setup completed\n');
}

export default globalSetup;