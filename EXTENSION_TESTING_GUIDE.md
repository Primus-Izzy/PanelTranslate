# PanelTranslate Extension Testing Guide

This guide will help you test the PanelTranslate extension with real manga sites like colamanga.com to ensure it works correctly.

## 🚀 Quick Start Testing

### Prerequisites
1. **Build the Extension**:
   ```bash
   npm install
   npm run build
   ```

2. **Load Extension in Browser**:
   ```bash
   # For Chrome/Edge
   npm run load:chrome
   
   # Or manually:
   # 1. Open chrome://extensions/
   # 2. Enable "Developer mode"
   # 3. Click "Load unpacked"
   # 4. Select the 'dist' folder
   ```

3. **Verify Extension Loaded**:
   - Check that PanelTranslate icon appears in toolbar
   - Click icon to open popup interface
   - Ensure no console errors

## 🧪 Testing with Colamanga.com

### Step 1: Navigate to Test Page
1. Open: `https://www.colamanga.com/manga-jq58315/1/417.html`
2. Wait for page to fully load
3. Verify manga images are visible

### Step 2: Manual Translation Test
1. **Right-click on a manga panel/image**
2. **Select "Translate Image"** from context menu
3. **Observe**:
   - Loading indicator should appear
   - OCR processing notification
   - Translation overlay should render

### Step 3: Auto-Translate Test
1. **Open PanelTranslate popup** (click extension icon)
2. **Enable "Auto-Translate"** for current site
3. **Refresh the page**
4. **Observe**:
   - Automatic scanning should start
   - Multiple images should be processed
   - Translations should appear automatically

### Step 4: Settings Test
1. **Right-click extension icon** → **Options**
2. **Configure settings**:
   - Change target language (e.g., English, Spanish)
   - Switch translation provider (Google/DeepL)
   - Adjust overlay display mode
3. **Return to manga page and test again**
4. **Verify settings are applied**

## 🔍 Expected Behavior

### ✅ What Should Work
- **Image Detection**: Extension should detect manga panel images
- **Text Recognition**: OCR should identify Japanese/Chinese text in bubbles
- **Translation**: Text should be translated to selected language
- **Overlay Rendering**: Translations should appear over original text
- **Performance**: Processing should complete within 5-10 seconds per image

### ⚠️ Common Issues & Solutions

#### Issue: "No images detected"
**Cause**: Page uses dynamic loading or unusual image formats
**Solution**: 
- Try refreshing the page
- Check if images are loaded via JavaScript
- Use manual translation (right-click specific image)

#### Issue: "OCR failed" or poor text recognition
**Cause**: Low image quality, stylized fonts, or complex backgrounds
**Solution**:
- Try different manga pages with clearer text
- Adjust OCR confidence threshold in settings
- Use images with higher contrast

#### Issue: "Translation failed"
**Cause**: API key not configured or network issues
**Solution**:
- Configure Google Translate or DeepL API key in settings
- Check internet connection
- Try different translation provider

#### Issue: Overlay positioning is incorrect
**Cause**: Complex page layouts or CSS conflicts
**Solution**:
- Try different overlay modes (side-by-side, replace)
- Adjust overlay settings in options page
- Report as bug if consistently occurs

## 🧪 Advanced Testing Scenarios

### Test Different Manga Sites
Try the extension on various manga platforms:
- **Mangadex**: `https://mangadex.org/`
- **Webtoons**: `https://www.webtoons.com/`
- **Pixiv**: `https://www.pixiv.net/manga/`
- **Local images**: Upload manga images to test pages

### Test Different Languages
1. **Japanese manga** (hiragana, katakana, kanji)
2. **Korean manhwa** (hangul)
3. **Chinese manhua** (simplified/traditional)
4. **Mixed language content**

### Performance Testing
1. **Large pages** with 10+ panels
2. **High-resolution images**
3. **Batch translation** of multiple images
4. **Memory usage** during extended use

## 📊 Testing Checklist

### Core Functionality
- [ ] Extension loads without errors
- [ ] Popup interface opens and displays correctly
- [ ] Options page loads and saves settings
- [ ] Context menu "Translate Image" appears
- [ ] Manual translation works on single images
- [ ] Auto-translate detects and processes multiple images
- [ ] Overlay rendering displays translations correctly

### User Interface
- [ ] Popup shows current page status
- [ ] Settings persist across browser sessions
- [ ] Notifications appear for user feedback
- [ ] Loading indicators show during processing
- [ ] Error messages are user-friendly

### Performance & Reliability
- [ ] No memory leaks during extended use
- [ ] Processing completes within reasonable time
- [ ] Extension works after browser restart
- [ ] No conflicts with page functionality
- [ ] Graceful handling of network errors

### Accessibility
- [ ] Keyboard navigation works
- [ ] Screen reader compatibility
- [ ] High contrast mode support
- [ ] Works with browser zoom levels

## 🐛 Debugging Tools

### Browser Developer Tools
```javascript
// Check extension status
console.log('PanelTranslate loaded:', !!window.panelTranslate);

// View analytics data
chrome.runtime.sendMessage({type: 'get_analytics'}, (response) => {
  console.log('Analytics:', response);
});

// Check for errors
chrome.runtime.sendMessage({type: 'get_errors'}, (response) => {
  console.log('Recent errors:', response);
});
```

### Extension Debugging
1. **Background Script**: `chrome://extensions/` → PanelTranslate → "Inspect views: background page"
2. **Popup**: Right-click popup → "Inspect"
3. **Content Script**: F12 on manga page → Console tab
4. **Options Page**: Right-click options page → "Inspect"

### Log Analysis
Check these logs for issues:
- **Browser Console**: General JavaScript errors
- **Extension Console**: Background script logs
- **Network Tab**: API call failures
- **Performance Tab**: Memory and CPU usage

## 📈 Success Metrics

### Basic Success
- [ ] Can translate at least 1 manga image successfully
- [ ] Translation appears correctly positioned
- [ ] No critical errors in console

### Full Success  
- [ ] Auto-translate works on full manga page
- [ ] Settings customization functions properly
- [ ] Performance is acceptable (< 10s per image)
- [ ] Works consistently across browser sessions

### Production Ready
- [ ] Works on 3+ different manga sites
- [ ] Handles edge cases gracefully
- [ ] User experience is intuitive
- [ ] No data loss or corruption

## 🚨 Reporting Issues

If you encounter problems:

1. **Capture Information**:
   - Browser version and OS
   - Extension version
   - Exact steps to reproduce
   - Console error messages
   - Screenshots of issues

2. **Use Built-in Error Reporting**:
   - Open extension options
   - Go to "Error Reporting & Feedback"
   - Submit detailed issue report

3. **Export Debug Data**:
   ```bash
   # Export analytics and error logs
   # From extension options page
   ```

---

## 🎯 Test with Colamanga.com Specifically

For the URL you provided (`https://www.colamanga.com/manga-jq58315/1/417.html`):

1. **Check if images load**: The site may use lazy loading or require JavaScript
2. **Try different chapters**: Some pages may have better image quality
3. **Test multiple panels**: Verify batch processing works
4. **Check text detection**: Japanese text in manga bubbles should be recognized
5. **Verify translations**: Ensure Chinese/Japanese translates to English correctly

**Expected Result**: The extension should successfully detect manga panels, recognize text in speech bubbles, and display English translations as overlays.

Ready to test! 🚀