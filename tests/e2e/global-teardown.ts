import { FullConfig } from '@playwright/test';
import path from 'path';
import fs from 'fs';

async function globalTeardown(config: FullConfig) {
  console.log('🧹 Cleaning up after E2E tests...\n');

  try {
    // Generate test summary
    const testResultsDir = path.join(__dirname, '..', '..', 'test-results');
    const screenshotsDir = path.join(__dirname, '..', '..', 'screenshots');

    // Count screenshots (indicates test failures)
    let screenshotCount = 0;
    if (fs.existsSync(screenshotsDir)) {
      const screenshots = fs.readdirSync(screenshotsDir).filter(file => 
        file.endsWith('.png') || file.endsWith('.jpg')
      );
      screenshotCount = screenshots.length;
    }

    // Generate summary report
    const summary = {
      timestamp: new Date().toISOString(),
      screenshotCount,
      testResultsPath: testResultsDir,
      screenshotsPath: screenshotsDir,
    };

    const summaryPath = path.join(testResultsDir, 'test-summary.json');
    fs.writeFileSync(summaryPath, JSON.stringify(summary, null, 2));

    console.log('📊 Test Summary:');
    console.log(`   Screenshots captured: ${screenshotCount}`);
    console.log(`   Results: ${testResultsDir}`);
    
    if (screenshotCount > 0) {
      console.log(`   Screenshots: ${screenshotsDir}`);
      console.log('   💡 Screenshots indicate test failures - review them for debugging');
    }

    // Clean up temporary files if needed
    // (Keep results and screenshots for debugging)

    console.log('\n✅ E2E test cleanup completed');

  } catch (error) {
    console.error('❌ Error during teardown:', error);
  }
}

export default globalTeardown;