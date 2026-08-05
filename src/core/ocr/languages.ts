/**
 * OCR language helpers, kept free of tesseract.js imports so the background
 * service worker can use them without pulling the OCR runtime into its bundle.
 */

export const DEFAULT_TESSDATA_URL = 'https://tessdata.projectnaptha.com/4.0.0';
export const DEFAULT_OCR_LANGUAGES = 'jpn+eng';

/**
 * What source language "auto" loads: the main comic scripts. The old value
 * (jpn+eng) silently read Korean manhwa and Chinese manhua with Japanese
 * models. Personal builds serve these from the local bundle; remote builds
 * fetch each model once and cache it in IndexedDB.
 */
export const AUTO_OCR_LANGUAGES = 'jpn+eng+kor+chi_sim';

/**
 * Traineddata shipped inside this build (dist/tessdata), injected by webpack.
 * Store builds compile to an empty list and fetch from the CDN chain instead.
 */
export const BUNDLED_TESSDATA_LANGS: readonly string[] =
  typeof __PT_BUNDLED_TESSDATA__ !== 'undefined' && __PT_BUNDLED_TESSDATA__
    ? __PT_BUNDLED_TESSDATA__
    : [];

/** True when every language in a tesseract string is in the available list. */
export function languagesCoveredBy(languages: string, available: readonly string[]): boolean {
  const langs = languages
    .split('+')
    .map((l) => l.trim())
    .filter(Boolean);
  return langs.length > 0 && langs.every((l) => available.includes(l));
}

/** True when this build can serve the requested languages without network. */
export function isBundledLanguageSet(languages: string): boolean {
  return languagesCoveredBy(languages, BUNDLED_TESSDATA_LANGS);
}

/** Map an ISO 639-1 UI language to the tesseract traineddata string to load. */
export function isoToTesseractLanguages(iso: string | undefined): string {
  switch ((iso ?? 'auto').toLowerCase()) {
    case 'ja':
      return 'jpn';
    case 'ko':
      return 'kor';
    case 'zh':
    case 'zh-cn':
      return 'chi_sim';
    case 'zh-tw':
      return 'chi_tra';
    case 'en':
      return 'eng';
    case 'auto':
    default:
      return AUTO_OCR_LANGUAGES;
  }
}
