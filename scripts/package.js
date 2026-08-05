#!/usr/bin/env node

const { execSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const archiver = require('archiver');

console.log('📦 Packaging PanelTranslate Extension...\n');

const manifestPath = path.join(__dirname, '..', 'dist', 'manifest.json');

if (!fs.existsSync(manifestPath)) {
  console.error('❌ No build found. Please run "npm run build" first.');
  process.exit(1);
}

const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
const version = manifest.version;
const name = manifest.name.toLowerCase().replace(/\s+/g, '-');

console.log(`📋 Packaging ${manifest.name} v${version}`);

async function createZip(filename, sourceDir) {
  return new Promise((resolve, reject) => {
    const output = fs.createWriteStream(filename);
    const archive = archiver('zip', { zlib: { level: 9 } });

    output.on('close', () => {
      const size = (archive.pointer() / 1024).toFixed(2);
      console.log(`✅ Created ${filename} (${size} KB)`);
      resolve();
    });

    archive.on('error', reject);
    archive.pipe(output);

    // Add all files from dist directory
    archive.directory(sourceDir, false);
    archive.finalize();
  });
}

async function main() {
  try {
    const distDir = path.join(__dirname, '..', 'dist');

    // Never ship a personal build: those embed the owner's API keys.
    const personalMarker = path.join(distDir, 'PERSONAL-BUILD-DO-NOT-PUBLISH.txt');
    if (fs.existsSync(personalMarker)) {
      console.error('❌ dist/ is a PERSONAL build with embedded API keys. Refusing to package.');
      console.error('   Run "npm run build" for a clean store build, then package again.');
      process.exit(1);
    }

    // Belt and braces: scan the bundle for anything shaped like a key.
    const backgroundPath = path.join(distDir, 'background.js');
    if (fs.existsSync(backgroundPath)) {
      const bundle = fs.readFileSync(backgroundPath, 'utf8');
      const keyLike =
        /AIza[A-Za-z0-9_-]{30,}/.test(bundle) ||
        /[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}(:fx)?/.test(bundle);
      if (keyLike) {
        console.error('❌ background.js appears to contain an embedded API key. Refusing to package.');
        console.error('   Rebuild with "npm run build" (not build:personal) and try again.');
        process.exit(1);
      }
    }

    // Create universal package
    const universalZip = `${name}-v${version}.zip`;
    await createZip(universalZip, distDir);

    // Create Chrome-specific package
    const chromeZip = `${name}-chrome-v${version}.zip`;
    await createZip(chromeZip, distDir);

    // Create Firefox-specific package (if needed)
    const firefoxZip = `${name}-firefox-v${version}.zip`;
    await createZip(firefoxZip, distDir);

    console.log('\n🎉 Packaging completed!');
    console.log('\n📦 Created packages:');
    console.log(`  - ${universalZip} (Universal)`);
    console.log(`  - ${chromeZip} (Chrome Web Store)`);
    console.log(`  - ${firefoxZip} (Firefox Add-ons)`);
    
    console.log('\n💡 Next steps:');
    console.log('  - Upload to Chrome Web Store: https://chrome.google.com/webstore/devconsole');
    console.log('  - Upload to Firefox Add-ons: https://addons.mozilla.org/developers/');

  } catch (error) {
    console.error('\n❌ Packaging failed:', error.message);
    process.exit(1);
  }
}

main();