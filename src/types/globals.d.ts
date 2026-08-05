/**
 * Injected by webpack's DefinePlugin (see webpack.config.js).
 *
 * Personal builds (scripts/build-personal.js) set this to the owner's API
 * keys, which the background seeds into chrome.storage.local on first run.
 * Store builds compile it to null, so published packages never contain keys.
 */
declare const __PT_SEEDED_KEYS__: {
  google?: string;
  deepl?: string;
  gemini?: string;
  openai?: string;
  anthropic?: string;
} | null;

/**
 * Injected by webpack's DefinePlugin (see webpack.config.js).
 *
 * Personal builds list the tesseract languages whose traineddata is copied
 * into dist/tessdata, so OCR runs without any network. Store builds compile
 * it to null and use the remote tessdata chain.
 */
declare const __PT_BUNDLED_TESSDATA__: string[] | null;
