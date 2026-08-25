import { buildDeepLParams } from '@core/translation';

describe('buildDeepLParams', () => {
  // The regression: source_lang was set to '' for auto, and URLSearchParams
  // sends `source_lang=`. DeepL auto-detects only when the parameter is
  // absent, and Classic mode always passes 'auto', so every call carried it.
  it('omits source_lang entirely when the source is auto', () => {
    const params = buildDeepLParams('text', 'auto', 'en');

    expect(params.has('source_lang')).toBe(false);
    expect(params.toString()).not.toContain('source_lang');
  });

  it('sends an explicit source language uppercased', () => {
    const params = buildDeepLParams('text', 'ja', 'en');

    expect(params.get('source_lang')).toBe('JA');
  });

  it('always sends the text and an uppercased target', () => {
    const params = buildDeepLParams('こんにちは', 'auto', 'de');

    expect(params.get('text')).toBe('こんにちは');
    expect(params.get('target_lang')).toBe('DE');
  });

  it('treats an empty source the same as auto', () => {
    expect(buildDeepLParams('t', '' as unknown as string, 'en').has('source_lang')).toBe(false);
  });
});
