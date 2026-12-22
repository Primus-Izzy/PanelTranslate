import { TranslationCache } from '@core/translation/cache';
import type { Translation } from '@core/types';

function translation(translatedText: string): Translation {
  return {
    id: `t_${translatedText}`,
    originalText: 'src',
    translatedText,
    confidence: 0.9,
    provider: 'google',
    processingTime: 1,
  };
}

describe('TranslationCache', () => {
  let cache: TranslationCache;

  beforeEach(() => {
    cache = new TranslationCache();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  // The regression: the key was made from the text alone, so the first translation
  // of a line was returned for every other target language.
  it('does not serve one target language from another', () => {
    const text = 'こんにちは';
    cache.set(text, 'ja', 'en', translation('Hello'));

    expect(cache.get(text, 'ja', 'en')?.translatedText).toBe('Hello');
    expect(cache.get(text, 'ja', 'es')).toBeNull();
    expect(cache.get(text, 'ja', 'fr')).toBeNull();
  });

  it('keeps source languages apart too', () => {
    cache.set('ambiguous', 'ja', 'en', translation('from-ja'));

    expect(cache.get('ambiguous', 'ja', 'en')?.translatedText).toBe('from-ja');
    expect(cache.get('ambiguous', 'zh', 'en')).toBeNull();
  });

  // The regression: the key kept only the first 24 bytes of the text. Japanese takes
  // 3 bytes per character, so two lines with the same first eight characters collided.
  it('does not mix up long lines that share an opening', () => {
    const shared = '今日はとても良い';
    const a = `${shared}天気ですね、散歩に行きましょう`;
    const b = `${shared}日ですが、雨が降りそうです`;

    cache.set(a, 'ja', 'en', translation('A translation'));
    cache.set(b, 'ja', 'en', translation('B translation'));

    expect(cache.get(a, 'ja', 'en')?.translatedText).toBe('A translation');
    expect(cache.get(b, 'ja', 'en')?.translatedText).toBe('B translation');
    expect(cache.get(shared, 'ja', 'en')).toBeNull();
  });

  it('finds the same text whatever its case and spacing', () => {
    cache.set('  Hello   World ', 'en', 'fr', translation('Bonjour'));
    expect(cache.get('hello world', 'en', 'fr')?.translatedText).toBe('Bonjour');
  });

  it('forgets what it holds when it is switched off, and holds texts again once back on', () => {
    cache.set('a', 'en', 'ja', translation('b'));
    cache.setEnabled(false);
    expect(cache.get('a', 'en', 'ja')).toBeNull();

    cache.set('a', 'en', 'ja', translation('b'));
    cache.setEnabled(true);
    expect(cache.get('a', 'en', 'ja')).toBeNull();

    cache.set('a', 'en', 'ja', translation('b'));
    expect(cache.get('a', 'en', 'ja')?.translatedText).toBe('b');
  });

  it('can be cleared while it stays on', () => {
    cache.set('a', 'en', 'ja', translation('b'));
    cache.clear();
    expect(cache.get('a', 'en', 'ja')).toBeNull();

    cache.set('a', 'en', 'ja', translation('b'));
    expect(cache.get('a', 'en', 'ja')?.translatedText).toBe('b');
  });

  it('keeps a translation for 30 days', () => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date('2026-01-01T00:00:00Z'));
    cache.set('a', 'en', 'ja', translation('b'));

    jest.setSystemTime(new Date('2026-01-30T23:00:00Z'));
    expect(cache.get('a', 'en', 'ja')?.translatedText).toBe('b');

    jest.setSystemTime(new Date('2026-01-31T01:00:00Z'));
    expect(cache.get('a', 'en', 'ja')).toBeNull();
  });

  it('drops the oldest text once it holds more than 1,000', () => {
    for (let i = 0; i <= 1000; i++) {
      cache.set(`text-${i}`, 'en', 'ja', translation(`t${i}`));
    }
    expect(cache.get('text-0', 'en', 'ja')).toBeNull();
    expect(cache.get('text-1', 'en', 'ja')?.translatedText).toBe('t1');
    expect(cache.get('text-1000', 'en', 'ja')?.translatedText).toBe('t1000');
  });
});
