import {
  sanitizeApiKey,
  isLikelyValidApiKey,
  maskApiKey,
  providerLabel,
  apiKeyFormatHint,
  type ProviderKey,
} from '@extension/shared/api-keys';

describe('api key helpers', () => {
  it('sanitizes whitespace and pasting artifacts', () => {
    expect(sanitizeApiKey('google', '  AIza abc\n')).toBe('AIzaabc');
    expect(sanitizeApiKey('deepl', null)).toBe('');
    expect(sanitizeApiKey('gemini', '   ')).toBe('');
  });

  it('validates google-style keys', () => {
    expect(isLikelyValidApiKey('google', 'AIza' + 'x'.repeat(30))).toBe(true);
    expect(isLikelyValidApiKey('google', 'notakey')).toBe(false);
  });

  it('accepts gemini keys in any of the formats AI Studio has shipped', () => {
    expect(isLikelyValidApiKey('gemini', 'AIza' + 'y'.repeat(30))).toBe(true);
    // Newer keys are not guaranteed to carry the AIza prefix; a long token
    // without spaces must not be flagged as "unusual".
    expect(isLikelyValidApiKey('gemini', 'Gk9'.repeat(10) + '-x_epSw')).toBe(true);
    expect(isLikelyValidApiKey('gemini', 'sk-openai-style')).toBe(false);
    expect(isLikelyValidApiKey('gemini', 'has spaces inside the key')).toBe(false);
  });

  it('validates deepl free and pro keys', () => {
    expect(isLikelyValidApiKey('deepl', 'a1b2c3d4-1111-2222-3333-444455556666:fx')).toBe(true);
    expect(isLikelyValidApiKey('deepl', 'a1b2c3d4-1111-2222-3333-444455556666')).toBe(true);
    expect(isLikelyValidApiKey('deepl', 'short')).toBe(false);
  });

  it('masks all but the tail', () => {
    expect(maskApiKey('AIzaSecretKey1234')).toBe('****1234');
    expect(maskApiKey('')).toBe('');
  });

  it.each([
    ['google', 'Google Translate'],
    ['deepl', 'DeepL'],
    ['gemini', 'Gemini'],
    ['openai', 'OpenAI'],
    ['anthropic', 'Claude'],
  ] as Array<[ProviderKey, string]>)('labels the %s key as %s', (provider, label) => {
    expect(providerLabel(provider)).toBe(label);
  });

  it.each([
    ['openai', 'sk-'],
    ['anthropic', 'sk-ant-'],
    ['google', 'AIza'],
    ['deepl', ':fx'],
    ['gemini', 'aistudio.google.com'],
  ] as Array<[ProviderKey, string]>)('gives a %s-specific format hint', (provider, marker) => {
    expect(apiKeyFormatHint(provider)).toContain(marker);
  });
});
