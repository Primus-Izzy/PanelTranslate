#!/usr/bin/env node

const { execSync } = require('child_process');
const fs = require('fs');
const path = require('path');

console.log('🚀 Building PanelTranslate Extension...\n');

// Check if dist directory exists, if not create it
const distDir = path.join(__dirname, '..', 'dist');
if (!fs.existsSync(distDir)) {
  fs.mkdirSync(distDir, { recursive: true });
}

try {
  // Run TypeScript type checking
  console.log('🔍 Type checking...');
  execSync('npm run type-check', { stdio: 'inherit' });
  console.log('✅ Type checking passed\n');

  // Run linting
  console.log('🔧 Linting code...');
  execSync('npm run lint', { stdio: 'inherit' });
  console.log('✅ Linting passed\n');

  // Run tests
  console.log('🧪 Running tests...');
  execSync('npm run test:ci', { stdio: 'inherit' });
  console.log('✅ Tests passed\n');

  // Build the extension
  console.log('📦 Building extension...');
  execSync('npm run build', { stdio: 'inherit' });
  console.log('✅ Build completed\n');

  // Check if manifest.json exists in dist
  const manifestPath = path.join(distDir, 'manifest.json');
  if (fs.existsSync(manifestPath)) {
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    console.log(`📋 Extension: ${manifest.name} v${manifest.version}`);
    console.log(`📁 Output directory: ${distDir}`);
    
    // List built files
    const files = fs.readdirSync(distDir);
    console.log('\n📄 Built files:');
    files.forEach(file => {
      const filePath = path.join(distDir, file);
      const stats = fs.statSync(filePath);
      const size = (stats.size / 1024).toFixed(2);
      console.log(`  ${file} (${size} KB)`);
    });
  }

  console.log('\n🎉 Build completed successfully!');
  console.log('\n💡 Next steps:');
  console.log('  - Load the extension: npm run load:chrome');
  console.log('  - Package for store: npm run package');

} catch (error) {
  console.error('\n❌ Build failed:', error.message);
  process.exit(1);
}