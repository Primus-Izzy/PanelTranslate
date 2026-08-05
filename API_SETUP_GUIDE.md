# 🔑 API Setup Guide for PanelTranslate

## Required APIs

The PanelTranslate extension requires **translation API keys** to function. You need **at least one** of the following:

### Option 1: Google Translate API (Recommended)
**Cost**: Pay-per-use (very affordable for personal use)
**Quality**: High-quality translations
**Languages**: 100+ languages supported

#### Setup Steps:
1. **Go to Google Cloud Console**: https://console.cloud.google.com/
2. **Create a project** (or select existing)
3. **Enable the API**:
   - Search for "Cloud Translation API"
   - Click "Enable"
4. **Create API Key**:
   - Go to "Credentials" → "Create Credentials" → "API Key"
   - Copy the generated API key (looks like: `AIzaSyC...`)
   - **Optional**: Restrict the key to only Translation API for security

#### Pricing:
- First 500,000 characters/month: FREE
- After that: $20 per million characters
- For manga translation: Very cost-effective

### Option 2: DeepL API (Alternative)
**Cost**: Free tier available, then subscription
**Quality**: Excellent for European languages
**Languages**: 30+ languages supported

#### Setup Steps:
1. **Go to DeepL API**: https://www.deepl.com/pro-api
2. **Sign up** for DeepL API account
3. **Get your key**:
   - Login to your account
   - Go to "Account" tab
   - Copy "Authentication Key" (looks like: `abc123...`)

#### Pricing:
- Free tier: 500,000 characters/month
- Pro: Starting at $6.99/month

---

## 🚀 Testing the Extension

Once you have your API key(s), follow these steps:

### Step 1: Load Extension in Chrome/Edge
```bash
1. Open Chrome/Edge
2. Go to: chrome://extensions/
3. Enable "Developer mode" (top-right toggle)
4. Click "Load unpacked"
5. Select the "dist" folder from PanelTranslate directory
6. Verify extension appears with PanelTranslate icon
```

### Step 2: Configure API Keys
```bash
1. Click the PanelTranslate extension icon in toolbar
2. Click "Settings" or right-click extension icon → "Options"
3. In the settings page:
   - Find "Translation Provider" section
   - Select "Google Translate" or "DeepL"
   - Paste your API key in the appropriate field
   - Click "Save Settings"
```

### Step 3: Test with Colamanga.com
```bash
1. Navigate to: https://www.colamanga.com/manga-jq58315/1/417.html
2. Wait for page to fully load
3. Right-click on any manga panel image
4. Select "Translate Image" from context menu
5. OR: Click extension icon → Enable "Auto-Translate"
6. Watch for translation overlays to appear
```

### Step 4: Verify Functionality

#### What Should Happen:
- ✅ **Extension loads** without console errors
- ✅ **Context menu appears** when right-clicking images
- ✅ **OCR processing** detects Japanese/Chinese text in manga panels
- ✅ **Translation request** sent to your configured API
- ✅ **Overlay rendering** displays English translations over original text
- ✅ **Settings persist** between browser sessions

#### Expected Performance:
- **Text Detection**: 2-5 seconds per image
- **Translation**: 1-2 seconds per API call
- **Overlay Rendering**: Near-instant
- **Total Time**: 3-7 seconds per manga panel

---

## 🔧 Configuration Options

### Translation Settings:
- **Source Language**: Auto-detect, Japanese, Korean, Chinese
- **Target Language**: English (default), Spanish, French, German, etc.
- **Provider**: Google Translate, DeepL, or both
- **Quality**: Speed vs. Accuracy balance

### Display Options:
- **Overlay Mode**: Show over original, side-by-side, or replace
- **Font Matching**: Try to match original font style
- **Bubble Detection**: Auto-detect speech bubbles
- **Preserve Original**: Option to toggle between original/translated

### Performance Options:
- **Auto-translate**: Batch process all images on page load
- **Cache Translations**: Save translations to avoid re-processing
- **Concurrent Limits**: Number of simultaneous translations

---

## 🐛 Troubleshooting

### Common Issues:

#### "No API key configured"
- **Solution**: Add your Google/DeepL API key in extension settings

#### "API key invalid"
- **Solution**: Verify key is correct and API is enabled in cloud console

#### "No text detected"
- **Solution**: Try images with clearer text, check if image format is supported

#### "Translation failed"
- **Solution**: Check internet connection, verify API quotas not exceeded

#### Extension not loading
- **Solution**: Check browser console (F12) for errors, verify manifest.json is valid

### Debug Information:
```bash
1. Right-click extension icon → "Inspect popup" (for popup issues)
2. Chrome DevTools → Console tab (for content script issues)  
3. chrome://extensions → "service worker" (for background script issues)
4. Extension options page → "Error Reports" (for detailed logs)
```

---

## 💡 Testing Checklist

Before considering the extension working properly, verify:

- [ ] Extension loads without console errors
- [ ] API key configured and validated
- [ ] Right-click context menu shows "Translate Image"
- [ ] OCR detects text in manga images
- [ ] Translation API calls succeed
- [ ] Overlay displays translated text correctly
- [ ] Settings persist after browser restart
- [ ] Performance is acceptable (< 10 seconds per image)
- [ ] Works on multiple manga sites beyond colamanga.com

---

## 📞 Next Steps

1. **Get API Key**: Choose Google Translate or DeepL and obtain API credentials
2. **Load Extension**: Follow Step 1 above to install in browser
3. **Configure**: Add your API key in extension settings
4. **Test**: Try with the colamanga.com URL
5. **Report Results**: Let me know what happens - success or any errors encountered

The extension is fully built and ready - it just needs API credentials to enable the translation functionality!