# PanelTranslate User Guide

> Parts of this guide describe features from the original plan that were not built. The
> [README](../README.md) describes the extension as it is.

## Table of Contents

1. [Getting Started](#getting-started)
2. [Basic Usage](#basic-usage)
3. [Advanced Features](#advanced-features)
4. [Settings and Customization](#settings-and-customization)
5. [Troubleshooting](#troubleshooting)
6. [Tips and Best Practices](#tips-and-best-practices)
7. [Frequently Asked Questions](#frequently-asked-questions)

## Getting Started

### Installation

#### Chrome/Edge
1. Visit the [Chrome Web Store](https://chrome.google.com/webstore)
2. Search for "PanelTranslate"
3. Click "Add to Chrome" or "Add to Edge"
4. Confirm installation when prompted

#### Firefox
1. Visit [Firefox Add-ons](https://addons.mozilla.org)
2. Search for "PanelTranslate"
3. Click "Add to Firefox"
4. Grant necessary permissions

### First Setup

1. **Pin the Extension**: Click the puzzle piece icon in your browser toolbar and pin PanelTranslate for easy access
2. **Set Default Language**: Click the extension icon and set your preferred translation language
3. **Choose Translation Provider**: Select between Google Translate or DeepL in settings
4. **Enable Auto-Translate**: Toggle automatic translation for seamless browsing

## Basic Usage

### Auto-Translate Mode (Recommended)

The easiest way to use PanelTranslate:

1. **Visit any page with images containing text** (manga sites, social media, etc.)
2. **Look for the notification bar** at the top of the page: "This page's images appear to be in [Language]. Translate to [Your Language]?"
3. **Click "Translate"** to enable automatic translation for all images
4. **Select "Always translate"** to remember your preference for this site

**Example workflow:**
```
You visit a Japanese manga site
↓
PanelTranslate detects Japanese text in images
↓
Notification appears: "Translate Japanese images to English?"
↓
Click "Yes" → All panels automatically translate
↓
Continue reading with seamless English translation
```

### Manual Translation Mode

For selective translation:

1. **Right-click on any image** containing text
2. **Select "Translate with PanelTranslate"** from the context menu
3. **Wait for processing** (usually 2-5 seconds)
4. **View the translated overlay** on the original image

### Local File Translation

For offline images:

1. **Click the PanelTranslate extension icon**
2. **Select "Upload Local Images"**
3. **Drag and drop** your image files or click to browse
4. **Choose target language** and click "Translate"
5. **Download translated images** when processing is complete

## Advanced Features

### Batch Processing

Translate multiple images efficiently:

1. **Enable batch mode** in extension settings
2. **Visit a page** with multiple images
3. **Click the extension icon** and select "Translate All Images"
4. **Monitor progress** in the popup interface
5. **View results** as each image completes

### Side-by-Side View

Compare original and translated versions:

1. **Right-click a translated image**
2. **Select "Show Original"** from the context menu
3. **Toggle between views** using the overlay controls
4. **Use keyboard shortcut** `Ctrl+Shift+T` (customizable in settings)

### Overlay Customization

Personalize the translation appearance:

1. **Open extension settings** (click the gear icon in popup)
2. **Navigate to "Overlay Settings"**
3. **Adjust the following options:**
   - **Font Family**: Choose from available fonts
   - **Font Size**: Automatic or manual sizing
   - **Text Color**: Pick colors that contrast well
   - **Background**: Solid color, transparent, or bubble style
   - **Opacity**: Adjust visibility of overlay

### Language Detection

Automatic language identification:

- **Auto-detection**: PanelTranslate automatically identifies source languages
- **Manual override**: Force a specific source language if detection is incorrect
- **Multiple languages**: Handles images with mixed languages
- **Language confidence**: View detection confidence scores in developer mode

## Settings and Customization

### General Settings

Access via extension popup → Settings (gear icon):

#### Translation Settings
- **Default Target Language**: Your preferred translation language
- **Translation Provider**: Google Translate, DeepL, or Custom
- **Auto-translate Mode**: Enable/disable automatic page scanning
- **Language Detection**: Automatic or manual source language selection

#### Performance Settings
- **Cache Duration**: How long to store translations (1 day to 30 days)
- **Concurrent Translations**: Number of simultaneous translation requests
- **Image Processing Quality**: Balance between speed and accuracy
- **Background Processing**: Enable/disable background translation

#### Privacy Settings
- **Data Collection**: Opt-in/out of usage analytics
- **Translation History**: Enable/disable saving translation history
- **API Key Storage**: Manage your custom API keys
- **Cache Management**: Clear stored translations and settings

### Keyboard Shortcuts

Customize shortcuts in browser settings (chrome://extensions/shortcuts):

- **Toggle Auto-translate**: `Ctrl+Shift+A` (default)
- **Translate Current Image**: `Ctrl+Shift+T` (default)
- **Show/Hide Original**: `Ctrl+Shift+O` (default)
- **Open Settings**: `Ctrl+Shift+S` (default)

### Site-Specific Settings

Configure per-site preferences:

1. **Visit the target website**
2. **Click the extension icon**
3. **Select "Site Settings"**
4. **Configure:**
   - Auto-translate preference
   - Default source/target languages
   - Overlay style for this site
   - Processing quality level

## Troubleshooting

### Common Issues

#### "No text detected in image"
**Causes:**
- Image contains only graphics/artwork
- Text is too stylized or small
- Poor image quality

**Solutions:**
- Try manual region selection mode
- Increase image processing quality in settings
- Use higher resolution images when possible

#### "Translation failed"
**Causes:**
- API rate limit exceeded
- Network connectivity issues
- Unsupported language pair

**Solutions:**
- Wait a few minutes and try again
- Check internet connection
- Verify language support in settings
- Switch to alternative translation provider

#### "Extension not working on this site"
**Causes:**
- Site blocks extension access
- Images loaded dynamically
- CORS restrictions

**Solutions:**
- Refresh the page after enabling the extension
- Try manual translation mode
- Check if site is in the blocked list
- Report site compatibility issues

#### Poor translation quality
**Causes:**
- Unclear source text
- Context-specific terminology
- OCR misreading original text

**Solutions:**
- Use higher quality images
- Try different translation providers
- Enable context-aware translation (Pro feature)
- Manually correct OCR results

### Performance Issues

#### Slow translation speed
- **Reduce concurrent translations** in settings
- **Lower image processing quality** for faster results
- **Enable caching** to avoid re-translating same content
- **Use faster translation provider** (Google vs DeepL)

#### High memory usage
- **Clear translation cache** regularly
- **Reduce cache duration** in settings
- **Disable background processing** if not needed
- **Close unused tabs** with translated content

#### Browser lag during translation
- **Enable background processing** to avoid UI blocking
- **Reduce batch size** for large image sets
- **Pause other extensions** during heavy translation work
- **Restart browser** if memory issues persist

### Error Messages

| Error | Meaning | Solution |
|-------|---------|----------|
| `RATE_LIMIT_EXCEEDED` | Too many API requests | Wait or upgrade to Pro |
| `INVALID_IMAGE_FORMAT` | Unsupported image type | Use JPG, PNG, or WebP |
| `NETWORK_ERROR` | Connection issues | Check internet connection |
| `OCR_PROCESSING_FAILED` | Text detection failed | Try different image or settings |
| `TRANSLATION_UNAVAILABLE` | Service temporarily down | Try alternative provider |

## Tips and Best Practices

### For Manga Readers

1. **Enable auto-translate** for your favorite manga sites
2. **Use bubble overlay style** for better integration
3. **Set Japanese as default source language** if reading Japanese manga
4. **Enable infinite scroll support** for long-form content
5. **Use side-by-side mode** when learning Japanese

### For Content Creators

1. **Use batch processing** for multiple images
2. **Download translated versions** for editing
3. **Verify translations** manually for important content
4. **Use consistent terminology** by enabling translation memory
5. **Export translation logs** for reference

### For Language Learners

1. **Enable side-by-side comparison** to see original text
2. **Use hover tooltips** to see original text snippets
3. **Enable pronunciation guides** (if available)
4. **Save interesting translations** to personal dictionary
5. **Practice by guessing** before revealing translations

### Optimization Tips

1. **Pin frequently used sites** to auto-translate whitelist
2. **Use keyboard shortcuts** for faster workflow
3. **Organize translation history** by topic or source
4. **Regular cache cleanup** for optimal performance
5. **Update extension regularly** for latest features

## Frequently Asked Questions

### General Questions

**Q: Is PanelTranslate free to use?**
A: Yes, with a free tier offering 20 translations per day. Pro subscription available for unlimited usage.

**Q: Which browsers are supported?**
A: Chrome, Edge, and Firefox. Safari support planned for future release.

**Q: Can I use PanelTranslate offline?**
A: Basic OCR works offline, but translation requires internet connection. Offline translation coming in Pro version.

**Q: How accurate are the translations?**
A: OCR accuracy: 85-95% for clear text. Translation quality depends on provider (Google Translate/DeepL standards).

### Privacy and Security

**Q: What data does PanelTranslate collect?**
A: Only translation requests for processing. No personal data stored unless explicitly opted-in for analytics.

**Q: Are my translations private?**
A: Yes, translations are processed through secure APIs and not stored on our servers unless you enable cloud sync.

**Q: Can I use my own translation API keys?**
A: Yes, Pro users can configure custom API keys for Google Translate or DeepL.

### Technical Questions

**Q: Why is translation slow on some images?**
A: Large images, complex layouts, or poor image quality can slow processing. Try reducing image size or quality settings.

**Q: Can PanelTranslate handle vertical text?**
A: Yes, our OCR engine is optimized for vertical text common in Japanese/Chinese manga.

**Q: What image formats are supported?**
A: JPG, PNG, WebP, and SVG. GIF support coming soon.

**Q: How do I report bugs or request features?**
A: Use the GitHub issues page or contact support through the extension popup.

### Subscription Questions

**Q: What's included in the Pro subscription?**
A: Unlimited translations, batch processing, offline OCR, priority support, and advanced customization.

**Q: Can I cancel my subscription anytime?**
A: Yes, cancel anytime through account settings. Access continues until billing period ends.

**Q: Are there student discounts?**
A: Yes, 50% discount available for students with valid .edu email address.

---

## Getting Help

### Support Channels

- **Built-in Help**: Click "Help" in extension popup
- **Documentation**: the [README](../README.md)
- **GitHub Issues**: <https://github.com/Primus-Izzy/PanelTranslate/issues> for questions, bug reports and feature requests

### Community Resources

- **User Forum**: Share tips and get help from other users
- **Video Tutorials**: Step-by-step guides on YouTube
- **Blog**: Latest features and best practices
- **Social Media**: Follow @PanelTranslate for updates

---

*This guide is regularly updated. Last updated: September 2024*