import { defineConfig } from '@playwright/test';

// E2E tests drive a real Chromium with the built extension loaded from dist/.
// The spec manages its own persistent context and fixture web server.
export default defineConfig({
  testDir: './tests/e2e',
  // Build first (npm run build): the spec loads the extension from dist/.
  testMatch: '**/*.spec.ts',
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 2 : 0,
  forbidOnly: !!process.env.CI,
  // Generous: beforeAll loads a ~56 MB unpacked extension into a fresh profile
  // and waits for its MV3 service worker, which alone can pass 120s on a slow
  // machine. The pipeline test then boots the Tesseract wasm worker.
  timeout: 300_000,
  reporter: [['list'], ['json', { outputFile: 'test-results/results.json' }]],
  outputDir: 'test-results/',
  expect: {
    timeout: 15_000,
  },
});
