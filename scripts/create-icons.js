#!/usr/bin/env node

const fs = require('fs');
const path = require('path');

// Simple SVG-based icon generator for PanelTranslate
// Creates placeholder icons until professional designs are available

console.log('🎨 Creating PanelTranslate Extension Icons...\n');

const iconsDir = path.join(__dirname, '..', 'public', 'icons');

// Ensure icons directory exists
if (!fs.existsSync(iconsDir)) {
  fs.mkdirSync(iconsDir, { recursive: true });
}

const sizes = [16, 32, 48, 128];
const primaryColor = '#667eea';
const secondaryColor = '#764ba2';

// SVG template for PanelTranslate icon
function createIconSVG(size) {
  const strokeWidth = Math.max(1, size / 16);
  const fontSize = Math.max(8, size / 8);
  
  return `<?xml version="1.0" encoding="UTF-8"?>
<svg width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" xmlns="http://www.w3.org/2000/svg">
  <!-- Background gradient -->
  <defs>
    <linearGradient id="bg-gradient" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" style="stop-color:${primaryColor};stop-opacity:1" />
      <stop offset="100%" style="stop-color:${secondaryColor};stop-opacity:1" />
    </linearGradient>
  </defs>
  
  <!-- Main background -->
  <rect width="${size}" height="${size}" rx="${size/8}" ry="${size/8}" fill="url(#bg-gradient)"/>
  
  <!-- Panel/Comic bubble shape -->
  <rect x="${size/8}" y="${size/4}" width="${size*3/4}" height="${size/2}" rx="${size/16}" ry="${size/16}" 
        fill="white" opacity="0.9" stroke="none"/>
  
  <!-- Translation arrows -->
  <g stroke="white" stroke-width="${strokeWidth}" fill="none" opacity="0.8">
    <!-- Left arrow -->
    <line x1="${size/4}" y1="${size/2}" x2="${size*3/8}" y2="${size/2}"/>
    <polyline points="${size*3/8-size/16},${size/2-size/16} ${size*3/8},${size/2} ${size*3/8-size/16},${size/2+size/16}"/>
    
    <!-- Right arrow -->
    <line x1="${size*5/8}" y1="${size/2}" x2="${size*3/4}" y2="${size/2}"/>
    <polyline points="${size*3/4-size/16},${size/2-size/16} ${size*3/4},${size/2} ${size*3/4-size/16},${size/2+size/16}"/>
  </g>
  
  <!-- Text representation -->
  <g fill="${primaryColor}" opacity="0.6">
    <!-- Original text (wavy lines representing Japanese/other scripts) -->
    <path d="M${size/4} ${size/2-size/16} Q${size*5/16} ${size/2-size/20} ${size*3/8} ${size/2-size/16}" 
          stroke="${primaryColor}" stroke-width="${strokeWidth/2}" fill="none"/>
    <path d="M${size/4} ${size/2} Q${size*5/16} ${size/2+size/20} ${size*3/8} ${size/2}" 
          stroke="${primaryColor}" stroke-width="${strokeWidth/2}" fill="none"/>
    
    <!-- Translated text (straight lines representing Latin) -->
    <line x1="${size*5/8}" y1="${size/2-size/16}" x2="${size*3/4}" y2="${size/2-size/16}" 
          stroke="${primaryColor}" stroke-width="${strokeWidth/2}"/>
    <line x1="${size*5/8}" y1="${size/2}" x2="${size*3/4}" y2="${size/2}" 
          stroke="${primaryColor}" stroke-width="${strokeWidth/2}"/>
  </g>
  
  ${size >= 48 ? `
  <!-- Small "PT" text for larger icons -->
  <text x="${size/2}" y="${size*7/8}" text-anchor="middle" 
        font-family="Arial, sans-serif" font-size="${fontSize}" 
        font-weight="bold" fill="white" opacity="0.8">PT</text>
  ` : ''}
</svg>`;
}

// Convert SVG to different formats (for now, just save as SVG)
// In a real implementation, you'd use a library like sharp or canvas to convert to PNG

async function createIcons() {
  try {
    for (const size of sizes) {
      const svgContent = createIconSVG(size);
      const filename = `icon-${size}.svg`;
      const filepath = path.join(iconsDir, filename);
      
      fs.writeFileSync(filepath, svgContent);
      console.log(`✅ Created ${filename}`);
    }
    
    // Create a larger icon for promotional use
    const promoSvg = createIconSVG(512);
    fs.writeFileSync(path.join(iconsDir, 'icon-512.svg'), promoSvg);
    console.log('✅ Created icon-512.svg (promotional)');
    
    // Create manifest icon references
    const manifestIcons = {
      "16": "icons/icon-16.svg",
      "32": "icons/icon-32.svg", 
      "48": "icons/icon-48.svg",
      "128": "icons/icon-128.svg"
    };
    
    console.log('\n📋 Icon references for manifest.json:');
    console.log(JSON.stringify(manifestIcons, null, 2));
    
    console.log('\n💡 Next steps:');
    console.log('  - Convert SVG icons to PNG format for better browser support');
    console.log('  - Consider hiring a designer for professional icon design');
    console.log('  - Test icons at different sizes and backgrounds');
    console.log('  - Update manifest.json with icon references');
    
    console.log('\n🎨 Icon creation completed!');
    
  } catch (error) {
    console.error('❌ Error creating icons:', error);
    process.exit(1);
  }
}

createIcons();