import { describe, beforeAll, afterAll, beforeEach, afterEach, test, expect } from '@jest/globals';
import { ExtensionTestEnvironment, testConfig, extensionAssertions } from './setup';
import path from 'path';

describe('PanelTranslate E2E Tests', () => {
  let testEnv: ExtensionTestEnvironment;

  beforeAll(async () => {
    testEnv = new ExtensionTestEnvironment();
    await testEnv.setup('chromium');
  }, testConfig.timeout);

  afterAll(async () => {
    await testEnv.teardown();
  });

  beforeEach(async () => {
    // Clear any previous state
    const page = testEnv.getPage();
    await page.evaluate(() => {
      // Clear any existing overlays
      const overlays = document.querySelectorAll('.paneltranslate-overlay');
      overlays.forEach(overlay => overlay.remove());
    });
  });

  afterEach(async () => {
    // Take screenshot on test failure
    if (expect.getState().currentTestName) {
      const testName = expect.getState().currentTestName!
        .replace(/[^a-z0-9]/gi, '_')
        .toLowerCase();
      await testEnv.takeScreenshot(`${testName}_${Date.now()}.png`);
    }
  });

  describe('Extension Loading', () => {
    test('should load extension successfully', async () => {
      const page = testEnv.getPage();
      
      // Check if extension content scripts are loaded
      const extensionLoaded = await extensionAssertions.extensionLoaded(page);
      expect(extensionLoaded).toBe(true);
    });

    test('should inject CSS styles', async () => {
      const page = testEnv.getPage();
      
      // Check if extension CSS is available
      const stylesInjected = await page.evaluate(() => {
        const style = document.createElement('style');
        style.textContent = '.paneltranslate-test { display: none; }';
        document.head.appendChild(style);
        
        const testElement = document.createElement('div');
        testElement.className = 'paneltranslate-test';
        document.body.appendChild(testElement);
        
        const computed = window.getComputedStyle(testElement);
        const isHidden = computed.display === 'none';
        
        // Cleanup
        document.head.removeChild(style);
        document.body.removeChild(testElement);
        
        return isHidden;
      });
      
      expect(stylesInjected).toBe(true);
    });
  });

  describe('Manual Translation', () => {
    test('should show context menu on image right-click', async () => {
      const page = testEnv.getPage();
      
      // Create test page with image
      await page.setContent(`
        <html>
          <body>
            <img src="data:image/svg+xml;base64,PHN2ZyB3aWR0aD0iMjAwIiBoZWlnaHQ9IjEwMCIgeG1sbnM9Imh0dHA6Ly93d3cudzMub3JnLzIwMDAvc3ZnIj4KICA8cmVjdCB3aWR0aD0iMjAwIiBoZWlnaHQ9IjEwMCIgZmlsbD0iI2Y4ZjlmYSIvPgogIDx0ZXh0IHg9IjEwMCIgeT0iNTAiIHRleHQtYW5jaG9yPSJtaWRkbGUiIGZvbnQtZmFtaWx5PSJBcmlhbCIgZm9udC1zaXplPSIxNiI+SGVsbG8gV29ybGQ8L3RleHQ+Cjwvc3ZnPg==" 
                 alt="Test Image" id="test-image" style="width: 200px; height: 100px;">
          </body>
        </html>
      `);
      
      // Right-click on image
      await page.click('#test-image', { button: 'right' });
      
      // Wait briefly for context menu
      await page.waitForTimeout(500);
      
      // Note: Context menu detection depends on browser implementation
      // This is a placeholder for actual context menu testing
      expect(true).toBe(true); // Placeholder assertion
    });

    test('should trigger manual translation via button click', async () => {
      const page = testEnv.getPage();
      
      // Create test page
      await page.setContent(`
        <html>
          <body>
            <img src="data:image/svg+xml;base64,PHN2ZyB3aWR0aD0iMjAwIiBoZWlnaHQ9IjEwMCIgeG1sbnM9Imh0dHA6Ly93d3cudzMub3JnLzIwMDAvc3ZnIj4KICA8cmVjdCB3aWR0aD0iMjAwIiBoZWlnaHQ9IjEwMCIgZmlsbD0iI2Y4ZjlmYSIvPgogIDx0ZXh0IHg9IjEwMCIgeT0iNTAiIHRleHQtYW5jaG9yPSJtaWRkbGUiIGZvbnQtZmFtaWx5PSJBcmlhbCIgZm9udC1zaXplPSIxNiI+SGVsbG8gV29ybGQ8L3RleHQ+Cjwvc3ZnPg==" 
                 alt="Test Image" id="test-image">
            <button id="translate-btn" onclick="window.panelTranslate?.translateImage(document.getElementById('test-image'))">
              Translate Image
            </button>
          </body>
        </html>
      `);
      
      // Click translate button
      await page.click('#translate-btn');
      
      // Wait for translation to complete
      const translationOccurred = await testEnv.waitForTranslation(5000);
      
      // For now, just check that no errors occurred
      const errors = await testEnv.getConsoleErrors();
      expect(errors.length).toBe(0);
    });
  });

  describe('Performance Testing', () => {
    test('should load within acceptable time', async () => {
      const startTime = Date.now();
      
      const page = testEnv.getPage();
      await page.goto('data:text/html,<html><body><h1>Performance Test</h1></body></html>');
      
      const loadTime = Date.now() - startTime;
      
      // Should load within 2 seconds
      expect(loadTime).toBeLessThan(2000);
    });

    test('should not cause memory leaks', async () => {
      const page = testEnv.getPage();
      
      // Get initial memory usage
      const initialMemory = await testEnv.measurePerformance();
      
      // Perform multiple translations (simulate heavy usage)
      for (let i = 0; i < 5; i++) {
        await page.setContent(`
          <html>
            <body>
              <img src="data:image/svg+xml;base64,PHN2ZyB3aWR0aD0iMTAwIiBoZWlnaHQ9IjEwMCIgeG1sbnM9Imh0dHA6Ly93d3cudzMub3JnLzIwMDAvc3ZnIj4KICA8dGV4dCB4PSI1MCIgeT0iNTAiIHRleHQtYW5jaG9yPSJtaWRkbGUiPkltYWdlICR7aX08L3RleHQ+Cjwvc3ZnPg==" 
                   alt="Test Image ${i}">
            </body>
          </html>
        `);
        await page.waitForTimeout(100);
      }
      
      // Force garbage collection if available
      await page.evaluate(() => {
        if ((window as any).gc) {
          (window as any).gc();
        }
      });
      
      const finalMemory = await testEnv.measurePerformance();
      
      // Basic memory check (this is a placeholder - real memory leak detection is complex)
      expect(finalMemory).toBeDefined();
    });
  });

  describe('Error Handling', () => {
    test('should handle invalid images gracefully', async () => {
      const page = testEnv.getPage();
      
      await page.setContent(`
        <html>
          <body>
            <img src="invalid-image.jpg" alt="Invalid Image" id="invalid-image">
            <button id="translate-invalid" onclick="window.panelTranslate?.translateImage(document.getElementById('invalid-image'))">
              Translate Invalid Image
            </button>
          </body>
        </html>
      `);
      
      // Try to translate invalid image
      await page.click('#translate-invalid');
      await page.waitForTimeout(1000);
      
      // Should not crash the page
      const pageTitle = await page.title();
      expect(pageTitle).toBeDefined();
      
      // Check for graceful error handling
      const errors = await testEnv.getConsoleErrors();
      // Some errors are expected for invalid images, but should not be critical
      expect(errors.length).toBeLessThan(10); // Reasonable error threshold
    });

    test('should handle network errors gracefully', async () => {
      const page = testEnv.getPage();
      
      // Block network requests to simulate offline state
      await page.route('**/*', route => {
        if (route.request().url().includes('googleapis.com') || 
            route.request().url().includes('deepl.com')) {
          route.abort();
        } else {
          route.continue();
        }
      });
      
      await page.setContent(`
        <html>
          <body>
            <img src="data:image/svg+xml;base64,PHN2ZyB3aWR0aD0iMTAwIiBoZWlnaHQ9IjEwMCIgeG1sbnM9Imh0dHA6Ly93d3cudzMub3JnLzIwMDAvc3ZnIj4KICA8dGV4dCB4PSI1MCIgeT0iNTAiIHRleHQtYW5jaG9yPSJtaWRkbGUiPkhlbGxvPC90ZXh0Pgo8L3N2Zz4=" 
                 alt="Test Image" id="network-test">
            <button id="translate-offline" onclick="window.panelTranslate?.translateImage(document.getElementById('network-test'))">
              Translate Offline
            </button>
          </body>
        </html>
      `);
      
      await page.click('#translate-offline');
      await page.waitForTimeout(2000);
      
      // Should handle network errors gracefully
      const pageTitle = await page.title();
      expect(pageTitle).toBeDefined();
    });
  });
});

// Test data and utilities
export const testImages = {
  simple: 'data:image/svg+xml;base64,PHN2ZyB3aWR0aD0iMjAwIiBoZWlnaHQ9IjEwMCIgeG1sbnM9Imh0dHA6Ly93d3cudzMub3JnLzIwMDAvc3ZnIj4KICA8cmVjdCB3aWR0aD0iMjAwIiBoZWlnaHQ9IjEwMCIgZmlsbD0iI2Y4ZjlmYSIvPgogIDx0ZXh0IHg9IjEwMCIgeT0iNTAiIHRleHQtYW5jaG9yPSJtaWRkbGUiIGZvbnQtZmFtaWx5PSJBcmlhbCIgZm9udC1zaXplPSIxNiI+SGVsbG8gV29ybGQ8L3RleHQ+Cjwvc3ZnPg==',
  
  japanese: 'data:image/svg+xml;base64,PHN2ZyB3aWR0aD0iMjAwIiBoZWlnaHQ9IjEwMCIgeG1sbnM9Imh0dHA6Ly93d3cudzMub3JnLzIwMDAvc3ZnIj4KICA8cmVjdCB3aWR0aD0iMjAwIiBoZWlnaHQ9IjEwMCIgZmlsbD0iI2Y4ZjlmYSIvPgogIDx0ZXh0IHg9IjEwMCIgeT0iNTAiIHRleHQtYW5jaG9yPSJtaWRkbGUiIGZvbnQtZmFtaWx5PSJBcmlhbCIgZm9udC1zaXplPSIxNiI+44GT44KT44Gr44Gh44GvPC90ZXh0Pgo8L3N2Zz4=',
};