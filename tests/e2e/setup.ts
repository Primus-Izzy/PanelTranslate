import { Browser, Page, chromium, firefox } from 'playwright';
import path from 'path';
import fs from 'fs';

// E2E Test Setup for PanelTranslate Extension
export class ExtensionTestEnvironment {
  private browser: Browser | null = null;
  private page: Page | null = null;
  private extensionPath: string;

  constructor() {
    this.extensionPath = path.join(__dirname, '..', '..', 'dist');
  }

  async setup(browserType: 'chromium' | 'firefox' = 'chromium'): Promise<void> {
    // Ensure extension is built
    if (!fs.existsSync(this.extensionPath)) {
      throw new Error('Extension not built. Run "npm run build" first.');
    }

    const manifestPath = path.join(this.extensionPath, 'manifest.json');
    if (!fs.existsSync(manifestPath)) {
      throw new Error('manifest.json not found in dist directory');
    }

    // Launch browser with extension
    if (browserType === 'chromium') {
      this.browser = await chromium.launch({
        headless: false, // Extensions require non-headless mode
        args: [
          `--disable-extensions-except=${this.extensionPath}`,
          `--load-extension=${this.extensionPath}`,
          '--no-sandbox',
          '--disable-dev-shm-usage',
        ],
      });
    } else {
      // Firefox setup
      this.browser = await firefox.launch({
        headless: false,
      });
      // Note: Firefox extension loading is more complex and may require web-ext
    }

    // Create new page
    const context = await this.browser.newContext();
    this.page = await context.newPage();

    // Wait for extension to load
    await this.page.waitForTimeout(2000);
  }

  async teardown(): Promise<void> {
    if (this.page) {
      await this.page.close();
    }
    if (this.browser) {
      await this.browser.close();
    }
  }

  getPage(): Page {
    if (!this.page) {
      throw new Error('Test environment not set up. Call setup() first.');
    }
    return this.page;
  }

  getBrowser(): Browser {
    if (!this.browser) {
      throw new Error('Test environment not set up. Call setup() first.');
    }
    return this.browser;
  }

  // Helper method to navigate to test page with image
  async navigateToTestPage(imagePath: string): Promise<void> {
    const page = this.getPage();
    
    // Create a simple HTML page with the test image
    const testPageHTML = `
      <!DOCTYPE html>
      <html>
        <head>
          <title>PanelTranslate Test Page</title>
          <style>
            body {
              font-family: Arial, sans-serif;
              padding: 20px;
              background: #f5f5f5;
            }
            .test-image {
              max-width: 100%;
              height: auto;
              border: 1px solid #ddd;
              margin: 20px 0;
            }
            .test-info {
              background: white;
              padding: 15px;
              border-radius: 5px;
              margin-bottom: 20px;
            }
          </style>
        </head>
        <body>
          <div class="test-info">
            <h1>PanelTranslate Test Environment</h1>
            <p>Test image: ${path.basename(imagePath)}</p>
            <p>Use the extension to translate text in the image below.</p>
          </div>
          <img src="${imagePath}" alt="Test Image" class="test-image" id="test-image">
          
          <div class="test-info">
            <h2>Test Actions:</h2>
            <ul>
              <li>Right-click on image → "Translate Image"</li>
              <li>Use extension popup to enable auto-translate</li>
              <li>Check overlay rendering and text replacement</li>
            </ul>
          </div>
        </body>
      </html>
    `;

    // Set page content
    await page.setContent(testPageHTML);
  }

  // Helper to wait for extension popup
  async openExtensionPopup(): Promise<Page> {
    const browser = this.getBrowser();
    
    // Get extension ID (this is generated dynamically)
    const extensionPages = await browser.pages();
    
    // Look for popup or create new page for popup
    const popupPage = await browser.newPage();
    
    // Navigate to extension popup
    // Note: Extension ID needs to be determined dynamically
    // await popupPage.goto('chrome-extension://[extension-id]/popup.html');
    
    return popupPage;
  }

  // Helper to check if translation occurred
  async waitForTranslation(timeout: number = 10000): Promise<boolean> {
    const page = this.getPage();
    
    try {
      // Wait for translation overlay elements to appear
      await page.waitForSelector('.paneltranslate-overlay', { timeout });
      return true;
    } catch (error) {
      return false;
    }
  }

  // Helper to take screenshot for debugging
  async takeScreenshot(filename: string): Promise<void> {
    const page = this.getPage();
    const screenshotsDir = path.join(__dirname, '..', '..', 'screenshots');
    
    if (!fs.existsSync(screenshotsDir)) {
      fs.mkdirSync(screenshotsDir, { recursive: true });
    }
    
    await page.screenshot({ 
      path: path.join(screenshotsDir, filename),
      fullPage: true 
    });
  }

  // Helper to measure performance
  async measurePerformance(): Promise<any> {
    const page = this.getPage();
    
    const metrics = await page.evaluate(() => {
      return {
        timing: performance.timing,
        navigation: performance.navigation,
        memory: (performance as any).memory,
      };
    });

    return metrics;
  }

  // Helper to check console errors
  async getConsoleErrors(): Promise<string[]> {
    const page = this.getPage();
    const errors: string[] = [];

    page.on('console', msg => {
      if (msg.type() === 'error') {
        errors.push(msg.text());
      }
    });

    return errors;
  }
}

// Global test utilities
export const testConfig = {
  timeout: 30000,
  testImagePath: path.join(__dirname, '..', '..', 'test-assets', 'images'),
  screenshotsPath: path.join(__dirname, '..', '..', 'screenshots'),
};

// Common test assertions
export const extensionAssertions = {
  async extensionLoaded(page: Page): Promise<boolean> {
    // Check if extension content scripts are injected
    return await page.evaluate(() => {
      return !!(window as any).panelTranslate;
    });
  },

  async overlayPresent(page: Page): Promise<boolean> {
    const overlay = await page.$('.paneltranslate-overlay');
    return !!overlay;
  },

  async translationCompleted(page: Page): Promise<boolean> {
    const completedElements = await page.$$('.paneltranslate-complete');
    return completedElements.length > 0;
  }
};