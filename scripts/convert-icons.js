#!/usr/bin/env node

const fs = require('fs');
const path = require('path');

console.log('🔄 Converting SVG icons to PNG format...\n');

const iconsDir = path.join(__dirname, '..', 'public', 'icons');
const sizes = [16, 32, 48, 128, 512];

// Check if sharp is available, otherwise provide instructions
try {
  const sharp = require('sharp');
  
  async function convertIcons() {
    for (const size of sizes) {
      const svgPath = path.join(iconsDir, `icon-${size}.svg`);
      const pngPath = path.join(iconsDir, `icon-${size}.png`);
      
      if (fs.existsSync(svgPath)) {
        try {
          await sharp(svgPath)
            .resize(size, size)
            .png({ quality: 100, compressionLevel: 0 })
            .toFile(pngPath);
          
          console.log(`✅ Converted icon-${size}.svg → icon-${size}.png`);
        } catch (error) {
          console.error(`❌ Failed to convert icon-${size}.svg:`, error.message);
        }
      } else {
        console.log(`⚠️  SVG file not found: icon-${size}.svg`);
      }
    }
    
    console.log('\n🎨 PNG conversion completed!');
    console.log('\n💡 Updated manifest icons should reference PNG files:');
    
    const manifestIcons = {};
    sizes.forEach(size => {
      if (size <= 128) { // Only include standard manifest sizes
        manifestIcons[size.toString()] = `icons/icon-${size}.png`;
      }
    });
    
    console.log(JSON.stringify(manifestIcons, null, 2));
  }
  
  convertIcons().catch(console.error);

} catch (error) {
  console.log('📦 Sharp package not found. Installing it now...\n');
  
  // Provide installation instructions
  console.log('To convert SVG icons to PNG, install the sharp package:');
  console.log('  npm install --save-dev sharp');
  console.log('\nThen run: npm run icons:convert');
  
  console.log('\n🔄 Alternative: Manual conversion');
  console.log('You can manually convert SVG files using:');
  console.log('  - Online tools like https://convertio.co/svg-png/');
  console.log('  - Desktop tools like Inkscape or Adobe Illustrator');
  console.log('  - Other command-line tools like ImageMagick');
  
  console.log('\n📁 SVG files location:', iconsDir);
  console.log('Required PNG sizes: 16×16, 32×32, 48×48, 128×128');
}