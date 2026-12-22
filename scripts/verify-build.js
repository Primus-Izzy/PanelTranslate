#!/usr/bin/env node

const fs = require('fs');
const path = require('path');

console.log('🔍 Verifying PanelTranslate Build...\n');

const distDir = path.join(__dirname, '..', 'dist');
// What Chrome and the extension's own pages load. Without any one of these,
// part of the extension does not work.
const requiredFiles = [
  'manifest.json',
  'background.js',
  'content.js',
  'content.css',
  'popup.html',
  'popup.js',
  'popup.css',
  'options.html',
  'options.js',
  'options.css',
  'local.html',
  'local.js',
  'local.css',
  'offscreen.html',
  'offscreen.js',
  'tesseract/worker.min.js',
  'tesseract/core/tesseract-core-simd.wasm.js',
  'icons/icon-16.png',
  'icons/icon-32.png',
  'icons/icon-48.png',
  'icons/icon-128.png'
];

function checkFileExists(filename) {
  const filePath = path.join(distDir, filename);
  return fs.existsSync(filePath);
}

function getFileSize(filename) {
  const filePath = path.join(distDir, filename);
  if (!fs.existsSync(filePath)) return 0;
  const stats = fs.statSync(filePath);
  return Math.round(stats.size / 1024 * 100) / 100;
}

function validateManifest() {
  const manifestPath = path.join(distDir, 'manifest.json');
  if (!fs.existsSync(manifestPath)) {
    throw new Error('manifest.json not found');
  }

  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  
  // Check required manifest fields
  const requiredFields = ['name', 'version', 'manifest_version', 'background', 'content_scripts'];
  for (const field of requiredFields) {
    if (!manifest[field]) {
      throw new Error(`Missing required manifest field: ${field}`);
    }
  }

  return manifest;
}

function main() {
  try {
    if (!fs.existsSync(distDir)) {
      throw new Error('dist directory not found. Run "npm run build" first.');
    }

    console.log('📁 Checking build directory...');
    
    // Check required files
    const missingFiles = [];
    const existingFiles = [];
    
    for (const file of requiredFiles) {
      if (checkFileExists(file)) {
        const size = getFileSize(file);
        existingFiles.push({ name: file, size });
        console.log(`✅ ${file} (${size} KB)`);
      } else {
        missingFiles.push(file);
        console.log(`❌ ${file} (missing)`);
      }
    }

    if (missingFiles.length > 0) {
      throw new Error(`Missing required files: ${missingFiles.join(', ')}`);
    }

    // Validate manifest
    console.log('\n📋 Validating manifest...');
    const manifest = validateManifest();
    console.log(`✅ Manifest valid: ${manifest.name} v${manifest.version}`);

    // Calculate total size
    const totalSize = existingFiles.reduce((sum, file) => sum + file.size, 0);
    console.log(`\n📏 Total size of these files: ${Math.round(totalSize)} KB`);

    // Check for reasonable file sizes
    const sizeLimits = {
      'background.js': 500, // KB
      'content.js': 1000,
      'popup.js': 300,
      'options.js': 300
    };

    console.log('\n⚖️  Size analysis:');
    for (const file of existingFiles) {
      if (sizeLimits[file.name] && file.size > sizeLimits[file.name]) {
        console.log(`⚠️  ${file.name} is larger than expected (${file.size} KB > ${sizeLimits[file.name]} KB)`);
      }
    }

    console.log('\n✅ Build verification passed!');
    console.log('\n💡 Ready for:');
    console.log('  - Browser testing: npm run load:chrome');
    console.log('  - Store packaging: npm run package');

  } catch (error) {
    console.error('\n❌ Build verification failed:', error.message);
    process.exit(1);
  }
}

main();