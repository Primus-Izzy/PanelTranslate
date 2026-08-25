import { CostOptimizer } from '@core/cost-optimizer';
import { Translation } from '@core/types';

function translation(translatedText: string, originalText = 'src'): Translation {
  return {
    id: `t_${translatedText}`,
    originalText,
    translatedText,
    confidence: 0.9,
    provider: 'google',
    processingTime: 1,
  };
}

describe('cost optimizer cache key', () => {
  let optimizer: CostOptimizer;

  beforeEach(() => {
    optimizer = new CostOptimizer();
  });

  // The regression: getCacheKey took only the text, and this cache is consulted
  // before the engine's language-aware one, so the first translation of a line
  // was returned for every subsequent target language.
  it('does not serve one target language from another', () => {
    const text = 'こんにちは';
    optimizer.cacheTranslation(text, translation('Hello'), 'ja', 'en');

    expect(optimizer.getCachedTranslation(text, 'ja', 'en')?.translatedText).toBe('Hello');
    expect(optimizer.getCachedTranslation(text, 'ja', 'es')).toBeNull();
    expect(optimizer.getCachedTranslation(text, 'ja', 'fr')).toBeNull();
  });

  it('keeps source languages apart too', () => {
    optimizer.cacheTranslation('ambiguous', translation('from-ja'), 'ja', 'en');

    expect(optimizer.getCachedTranslation('ambiguous', 'ja', 'en')?.translatedText).toBe('from-ja');
    expect(optimizer.getCachedTranslation('ambiguous', 'zh', 'en')).toBeNull();
  });

  // The regression: the key was base64 truncated to 32 characters, which keeps
  // 24 bytes of input. UTF-8 Japanese is 3 bytes per character, so any two
  // lines sharing an eight-character opening collided.
  it('does not collide on long CJK lines that share an opening', () => {
    const shared = '今日はとても良い';
    const a = `${shared}天気ですね、散歩に行きましょう`;
    const b = `${shared}日ですが、雨が降りそうです`;

    expect(a.slice(0, 8)).toBe(b.slice(0, 8));
    expect(a).not.toBe(b);

    optimizer.cacheTranslation(a, translation('A translation'), 'ja', 'en');
    optimizer.cacheTranslation(b, translation('B translation'), 'ja', 'en');

    expect(optimizer.getCachedTranslation(a, 'ja', 'en')?.translatedText).toBe('A translation');
    expect(optimizer.getCachedTranslation(b, 'ja', 'en')?.translatedText).toBe('B translation');
  });

  it('still returns a hit for the same text and language pair', () => {
    optimizer.cacheTranslation('  Hello   World  ', translation('Bonjour'), 'en', 'fr');

    // Normalisation (case, collapsed whitespace) is intentional and preserved.
    expect(optimizer.getCachedTranslation('hello world', 'en', 'fr')?.translatedText).toBe('Bonjour');
  });

  it('reports a line as cached only for the pair it was cached under', () => {
    optimizer.cacheTranslation('dup', translation('X'), 'ja', 'en');

    expect(optimizer.isTextCached('dup', 'ja', 'en')).toBe(true);
    expect(optimizer.isTextCached('dup', 'ja', 'de')).toBe(false);
  });
});
