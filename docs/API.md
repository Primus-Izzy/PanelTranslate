# PanelTranslate API Documentation

> **Early design document.** It describes plans, not the extension as built. There is no hosted
> PanelTranslate API or `paneltranslate.com` service: the extension reads text with OCR on your computer
> and calls the translation or AI provider you choose directly, with your own key. For how it works
> today, see the [README](../README.md) and [BUILD.md](../BUILD.md).

## Overview

The PanelTranslate API provides programmatic access to image text detection, translation, and overlay rendering capabilities. This documentation covers both the internal extension APIs and the public developer API.

## Table of Contents

1. [Extension Internal APIs](#extension-internal-apis)
2. [Public Developer API](#public-developer-api)
3. [Authentication](#authentication)
4. [Rate Limiting](#rate-limiting)
5. [Error Handling](#error-handling)
6. [Code Examples](#code-examples)

---

## Extension Internal APIs

### OCR Engine API

#### `OCREngine.detectText(imageData: ImageData): Promise<TextRegion[]>`

Detects text regions in the provided image data.

**Parameters:**
- `imageData` (ImageData): Canvas image data object

**Returns:**
- Promise resolving to array of `TextRegion` objects

**Example:**
```typescript
const ocrEngine = new OCREngine()
const canvas = document.createElement('canvas')
const ctx = canvas.getContext('2d')
const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height)

const regions = await ocrEngine.detectText(imageData)
console.log(`Detected ${regions.length} text regions`)
```

#### `OCREngine.analyzeLayout(regions: TextRegion[]): LayoutInfo`

Analyzes the layout and relationships between detected text regions.

**Parameters:**
- `regions` (TextRegion[]): Array of detected text regions

**Returns:**
- `LayoutInfo` object containing layout analysis

---

### Translation Engine API

#### `TranslationEngine.translate(text: string, from: Language, to: Language): Promise<Translation>`

Translates a single text string.

**Parameters:**
- `text` (string): Text to translate
- `from` (Language): Source language code
- `to` (Language): Target language code

**Returns:**
- Promise resolving to `Translation` object

**Example:**
```typescript
const engine = new TranslationEngine()
const result = await engine.translate('こんにちは', 'ja', 'en')
console.log(result.translatedText) // "Hello"
```

#### `TranslationEngine.translateBatch(texts: string[], from: Language, to: Language): Promise<Translation[]>`

Translates multiple text strings in a single batch operation.

**Parameters:**
- `texts` (string[]): Array of texts to translate
- `from` (Language): Source language code
- `to` (Language): Target language code

**Returns:**
- Promise resolving to array of `Translation` objects

---

### Overlay Renderer API

#### `OverlayRenderer.renderOverlay(image: HTMLImageElement, translations: Translation[], regions: TextRegion[]): Promise<void>`

Renders translated text overlay on the provided image.

**Parameters:**
- `image` (HTMLImageElement): Target image element
- `translations` (Translation[]): Array of translation objects
- `regions` (TextRegion[]): Array of corresponding text regions

**Returns:**
- Promise resolving when overlay is complete

---

## Public Developer API

### Base URL
```
https://api.paneltranslate.com/v1
```

### Authentication

All API requests require authentication using an API key:

```bash
curl -H "Authorization: Bearer YOUR_API_KEY" \
     -H "Content-Type: application/json" \
     https://api.paneltranslate.com/v1/translate
```

### Endpoints

#### POST /translate

Translate text detected in an uploaded image.

**Request Body:**
```json
{
  "image": "base64_encoded_image_data",
  "source_language": "auto",
  "target_language": "en",
  "options": {
    "preserve_layout": true,
    "overlay_style": "bubble",
    "return_regions": true
  }
}
```

**Response:**
```json
{
  "success": true,
  "data": {
    "original_image_url": "https://cdn.paneltranslate.com/original/abc123.jpg",
    "translated_image_url": "https://cdn.paneltranslate.com/translated/abc123.jpg",
    "detected_language": "ja",
    "text_regions": [
      {
        "id": "region_1",
        "original_text": "こんにちは",
        "translated_text": "Hello",
        "bounding_box": {
          "x": 100,
          "y": 50,
          "width": 80,
          "height": 20
        },
        "confidence": 0.95
      }
    ],
    "processing_time_ms": 1250
  }
}
```

#### POST /translate/batch

Translate multiple images in a single request.

**Request Body:**
```json
{
  "images": [
    {
      "id": "img_1",
      "data": "base64_encoded_image_data_1"
    },
    {
      "id": "img_2", 
      "data": "base64_encoded_image_data_2"
    }
  ],
  "source_language": "auto",
  "target_language": "en",
  "options": {
    "preserve_layout": true,
    "return_original": false
  }
}
```

**Response:**
```json
{
  "success": true,
  "data": {
    "batch_id": "batch_abc123",
    "results": [
      {
        "id": "img_1",
        "status": "completed",
        "translated_image_url": "https://cdn.paneltranslate.com/translated/img1.jpg",
        "text_regions": [...]
      },
      {
        "id": "img_2",
        "status": "completed", 
        "translated_image_url": "https://cdn.paneltranslate.com/translated/img2.jpg",
        "text_regions": [...]
      }
    ],
    "total_processing_time_ms": 3500
  }
}
```

#### GET /languages

Get list of supported languages.

**Response:**
```json
{
  "success": true,
  "data": {
    "languages": [
      {
        "code": "en",
        "name": "English",
        "native_name": "English"
      },
      {
        "code": "ja", 
        "name": "Japanese",
        "native_name": "日本語"
      },
      {
        "code": "ko",
        "name": "Korean", 
        "native_name": "한국어"
      }
    ]
  }
}
```

#### GET /usage

Get current API usage statistics.

**Response:**
```json
{
  "success": true,
  "data": {
    "current_period": {
      "start_date": "2024-01-01",
      "end_date": "2024-01-31",
      "images_translated": 1250,
      "characters_translated": 45000,
      "api_calls": 2100
    },
    "limits": {
      "images_per_month": 5000,
      "characters_per_month": 200000,
      "api_calls_per_minute": 100
    },
    "remaining": {
      "images": 3750,
      "characters": 155000,
      "api_calls_today": 8900
    }
  }
}
```

---

## Data Models

### TextRegion

```typescript
interface TextRegion {
  id: string
  text: string
  boundingBox: BoundingBox
  confidence: number
  orientation: 'horizontal' | 'vertical' | 'curved'
  fontSize: number
  fontFamily?: string
  backgroundColor?: string
  textColor?: string
}
```

### BoundingBox

```typescript
interface BoundingBox {
  x: number
  y: number
  width: number
  height: number
}
```

### Translation

```typescript
interface Translation {
  id: string
  originalText: string
  translatedText: string
  confidence: number
  provider: TranslationProvider
  alternatives?: string[]
  detectedLanguage?: string
}
```

### TranslationProvider

```typescript
type TranslationProvider = 'google' | 'deepl' | 'custom_llm' | 'offline'
```

### Language

```typescript
interface Language {
  code: string
  name: string
  nativeName: string
  rtl: boolean
}
```

---

## Rate Limiting

API requests are rate limited based on your subscription tier:

### Free Tier
- 100 API calls per day
- 20 images per day
- 10,000 characters per day
- 10 requests per minute

### Pro Tier
- 10,000 API calls per month
- 5,000 images per month
- 500,000 characters per month
- 100 requests per minute

### Enterprise Tier
- Custom limits
- Dedicated infrastructure
- SLA guarantees

**Rate Limit Headers:**
```
X-RateLimit-Limit: 100
X-RateLimit-Remaining: 95
X-RateLimit-Reset: 1640995200
```

---

## Error Handling

### Error Response Format

```json
{
  "success": false,
  "error": {
    "code": "INVALID_IMAGE_FORMAT",
    "message": "Unsupported image format. Please use JPG, PNG, or WebP.",
    "details": {
      "provided_format": "gif",
      "supported_formats": ["jpg", "jpeg", "png", "webp"]
    }
  }
}
```

### Error Codes

| Code | Description | HTTP Status |
|------|-------------|-------------|
| `INVALID_API_KEY` | API key is missing or invalid | 401 |
| `RATE_LIMIT_EXCEEDED` | Rate limit exceeded | 429 |
| `INVALID_IMAGE_FORMAT` | Unsupported image format | 400 |
| `IMAGE_TOO_LARGE` | Image exceeds size limit | 400 |
| `NO_TEXT_DETECTED` | No text found in image | 200 |
| `TRANSLATION_FAILED` | Translation service unavailable | 503 |
| `UNSUPPORTED_LANGUAGE` | Language not supported | 400 |
| `INSUFFICIENT_CREDITS` | Account credits exhausted | 402 |

---

## Code Examples

### JavaScript/Node.js

```javascript
const PanelTranslate = require('paneltranslate-api')

const client = new PanelTranslate({
  apiKey: 'your-api-key-here'
})

// Translate single image
async function translateImage(imageBuffer) {
  try {
    const result = await client.translate({
      image: imageBuffer.toString('base64'),
      targetLanguage: 'en',
      options: {
        preserveLayout: true,
        overlayStyle: 'bubble'
      }
    })
    
    console.log('Translation completed:', result.data.translated_image_url)
    return result.data
  } catch (error) {
    console.error('Translation failed:', error.message)
  }
}

// Batch translate multiple images
async function batchTranslate(imageBuffers) {
  const images = imageBuffers.map((buffer, index) => ({
    id: `image_${index}`,
    data: buffer.toString('base64')
  }))
  
  const result = await client.translateBatch({
    images,
    targetLanguage: 'en'
  })
  
  return result.data.results
}
```

### Python

```python
import paneltranslate
import base64

client = paneltranslate.Client(api_key='your-api-key-here')

# Translate single image
def translate_image(image_path):
    with open(image_path, 'rb') as f:
        image_data = base64.b64encode(f.read()).decode()
    
    result = client.translate(
        image=image_data,
        target_language='en',
        options={
            'preserve_layout': True,
            'overlay_style': 'bubble'
        }
    )
    
    return result['data']

# Check usage
def check_usage():
    usage = client.get_usage()
    print(f"Images remaining: {usage['data']['remaining']['images']}")
    return usage['data']
```

### curl

```bash
# Translate single image
curl -X POST https://api.paneltranslate.com/v1/translate \
  -H "Authorization: Bearer YOUR_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "image": "base64_encoded_image_data",
    "target_language": "en",
    "options": {
      "preserve_layout": true,
      "overlay_style": "bubble"
    }
  }'

# Check supported languages
curl -X GET https://api.paneltranslate.com/v1/languages \
  -H "Authorization: Bearer YOUR_API_KEY"

# Check usage statistics
curl -X GET https://api.paneltranslate.com/v1/usage \
  -H "Authorization: Bearer YOUR_API_KEY"
```

---

## Webhooks

### Configuration

Configure webhooks to receive notifications when translations are completed:

```json
POST /webhooks
{
  "url": "https://your-app.com/webhook",
  "events": ["translation.completed", "batch.completed"],
  "secret": "webhook_secret_key"
}
```

### Webhook Payload

```json
{
  "event": "translation.completed",
  "timestamp": "2024-01-15T10:30:00Z",
  "data": {
    "id": "trans_abc123",
    "status": "completed",
    "original_image_url": "https://cdn.paneltranslate.com/original/abc123.jpg",
    "translated_image_url": "https://cdn.paneltranslate.com/translated/abc123.jpg",
    "processing_time_ms": 1250,
    "text_regions": [...]
  }
}
```

---

## SDK Support

Official SDKs are available for:

- **JavaScript/Node.js**: `npm install paneltranslate-api`
- **Python**: `pip install paneltranslate`
- **PHP**: `composer require paneltranslate/api`
- **Go**: `go get github.com/paneltranslate/go-sdk`

Community SDKs:
- **Ruby**: `gem install paneltranslate-ruby`
- **Java**: Maven/Gradle packages available
- **C#**: NuGet package available

---

## Support

- **API Documentation**: https://docs.paneltranslate.com/api
- **Status Page**: https://status.paneltranslate.com
- **Support Email**: api-support@paneltranslate.com
- **Developer Discord**: https://discord.gg/paneltranslate-dev

---

*Last Updated: September 2024*