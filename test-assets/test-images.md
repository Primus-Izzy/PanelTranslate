# Test Images for PanelTranslate

This directory contains test images for validating PanelTranslate functionality.

## Test Image Categories

### 1. Manga/Comic Pages
- Japanese manga panels with speech bubbles
- Korean manhwa pages
- Chinese manhua content
- English comics (for baseline testing)

### 2. Text-heavy Images
- Screenshots with UI text
- Infographics with mixed text
- Social media posts
- Technical diagrams with labels

### 3. Edge Cases
- Low contrast text
- Overlapping text regions
- Rotated or skewed text
- Mixed languages in single image
- Very small text (under 12px)
- Stylized fonts and handwriting

### 4. Format Variations
- PNG images (lossless)
- JPEG images (compressed)
- WebP format
- High DPI/Retina images
- Different aspect ratios

## Creating Test Images

Since we cannot include copyrighted manga content, create test images using:

1. **Free/Public Domain Comics**
   - Open-source webcomics
   - Creative Commons licensed content
   - Generated comic panels

2. **Synthetic Test Images**
   - Create simple panels with text overlays
   - Use online comic generators
   - Screenshot translation apps for comparison

3. **Multi-language Text Images**
   - Create images with Japanese, Korean, Chinese text
   - Use Google Fonts for authentic typography
   - Include common phrases for consistency testing

## Test Image Naming Convention

```
{type}_{language}_{difficulty}_{index}.{ext}

Examples:
- manga_jp_simple_001.png
- infographic_ko_complex_001.jpg
- comic_zh_medium_001.png
- ui_en_baseline_001.png
```

## Testing Workflow

1. Load extension in browser
2. Navigate to test image
3. Trigger translation (manual or auto)
4. Verify:
   - Text detection accuracy
   - Translation quality
   - Overlay positioning
   - Performance metrics

## Automated Testing

Test images can be used with:
- Puppeteer for automated browser testing
- Jest integration tests
- Performance benchmarking
- Regression testing

## Image Sources

When adding test images, document sources:
- URL of original content
- License information
- Attribution requirements
- Date added/last updated

---

**Note**: Do not commit copyrighted content. Use only public domain, Creative Commons, or original content for testing.