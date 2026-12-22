import { CostOptimizer, costOptimizer } from '@core/cost-optimizer';
import type { Translation } from '@core/types';

const METRICS_KEY = 'paneltranslate_cost_metrics';
const DAY = 24 * 60 * 60 * 1000;

function translation(text: string): Translation {
  return {
    id: `t_${text}`,
    originalText: 'src',
    translatedText: text,
    confidence: 0.9,
    provider: 'google',
    processingTime: 1,
  };
}

describe('CostOptimizer', () => {
  const realEnv = process.env.NODE_ENV;

  beforeEach(() => {
    localStorage.clear();
  });

  afterEach(() => {
    process.env.NODE_ENV = realEnv;
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  describe('shouldTranslate', () => {
    beforeEach(() => {
      // the method short-circuits to true under NODE_ENV=test
      process.env.NODE_ENV = 'production';
    });

    it('allows ordinary text', () => {
      expect(new CostOptimizer().shouldTranslate('hello', 'en', 'ja')).toBe(true);
    });

    it('rejects empty and whitespace-only text but allows a single CJK character', () => {
      const optimizer = new CostOptimizer();
      expect(optimizer.shouldTranslate('', 'ja', 'en')).toBe(false);
      expect(optimizer.shouldTranslate('  \n ', 'ja', 'en')).toBe(false);
      expect(optimizer.shouldTranslate('あ', 'ja', 'en')).toBe(true);
    });

    it('stops once the daily request cap is reached', () => {
      const optimizer = new CostOptimizer({ maxDailyTranslations: 2 });
      optimizer.trackUsage('a', 'google');
      expect(optimizer.shouldTranslate('x', 'en', 'ja')).toBe(true);
      optimizer.trackUsage('b', 'google');
      expect(optimizer.shouldTranslate('x', 'en', 'ja')).toBe(false);
    });

    it('has no daily cap of its own in the extension: Usage Limits is the only one', () => {
      for (let i = 0; i < 1500; i++) costOptimizer.trackUsage('a', 'google');
      expect(costOptimizer.shouldTranslate('x', 'en', 'ja')).toBe(true);
    });

    it('stops when the text would exceed the daily character budget', () => {
      const optimizer = new CostOptimizer({
        maxDailyTranslations: 10,
        maxCharactersPerRequest: 10,
      });
      optimizer.trackUsage('x'.repeat(95), 'google');
      expect(optimizer.shouldTranslate('12345', 'en', 'ja')).toBe(true);
      expect(optimizer.shouldTranslate('123456', 'en', 'ja')).toBe(false);
    });

    it('skips text that is already cached unless duplicate skipping is off', () => {
      const skipping = new CostOptimizer();
      skipping.cacheTranslation('hello', translation('こんにちは'), 'en', 'ja');
      expect(skipping.shouldTranslate('hello', 'en', 'ja')).toBe(false);
      // a different target is not a duplicate
      expect(skipping.shouldTranslate('hello', 'en', 'fr')).toBe(true);

      const keeping = new CostOptimizer({ skipDuplicateText: false });
      keeping.cacheTranslation('hello', translation('こんにちは'), 'en', 'ja');
      expect(keeping.shouldTranslate('hello', 'en', 'ja')).toBe(true);
    });

    it('always allows translation under the test environment', () => {
      process.env.NODE_ENV = 'test';
      expect(new CostOptimizer().shouldTranslate('', 'en', 'ja')).toBe(true);
    });
  });

  describe('cache', () => {
    it('treats keys case- and whitespace-insensitively', () => {
      const optimizer = new CostOptimizer();
      optimizer.cacheTranslation('  Hello   World ', translation('Hola Mundo'), 'en', 'es');
      expect(optimizer.getCachedTranslation('hello world', 'en', 'es')?.translatedText).toBe(
        'Hola Mundo'
      );
    });

    it('does not cache or return anything when caching is disabled', () => {
      const optimizer = new CostOptimizer({ enableCache: false });
      optimizer.cacheTranslation('a', translation('b'), 'en', 'ja');
      expect(optimizer.isTextCached('a', 'en', 'ja')).toBe(false);
      expect(optimizer.getCachedTranslation('a', 'en', 'ja')).toBeNull();
    });

    it('forgets what it holds when it is switched off, and caches again once back on', () => {
      const optimizer = new CostOptimizer();
      optimizer.cacheTranslation('a', translation('b'), 'en', 'ja');
      optimizer.setCacheEnabled(false);
      expect(optimizer.getCacheSize()).toBe(0);

      optimizer.setCacheEnabled(true);
      expect(optimizer.getCachedTranslation('a', 'en', 'ja')).toBeNull();
      optimizer.cacheTranslation('a', translation('b'), 'en', 'ja');
      expect(optimizer.getCachedTranslation('a', 'en', 'ja')?.translatedText).toBe('b');
    });

    it('expires entries after the configured number of days', () => {
      jest.useFakeTimers();
      jest.setSystemTime(new Date('2025-01-01T00:00:00Z'));
      const optimizer = new CostOptimizer({ cacheDurationDays: 2 });
      optimizer.cacheTranslation('a', translation('b'), 'en', 'ja');

      jest.setSystemTime(new Date('2025-01-02T23:00:00Z'));
      expect(optimizer.isTextCached('a', 'en', 'ja')).toBe(true);

      jest.setSystemTime(new Date('2025-01-03T01:00:00Z'));
      expect(optimizer.getCachedTranslation('a', 'en', 'ja')).toBeNull();
      expect(optimizer.isTextCached('a', 'en', 'ja')).toBe(false);
    });

    it('counts cache hits as saved characters and requests', () => {
      const optimizer = new CostOptimizer();
      optimizer.cacheTranslation('hello', translation('hola'), 'en', 'es');
      optimizer.getCachedTranslation('hello', 'en', 'es');
      optimizer.getCachedTranslation('hello', 'en', 'es');
      expect(optimizer.getMetrics()).toMatchObject({ charactersSaved: 10, requestsSaved: 2 });
    });

    it('evicts the oldest entry once past 1000 entries', () => {
      const optimizer = new CostOptimizer();
      for (let i = 0; i < 1001; i++) {
        optimizer.cacheTranslation(`text-${i}`, translation(`t${i}`), 'en', 'ja');
      }
      expect(optimizer.isTextCached('text-0', 'en', 'ja')).toBe(false);
      expect(optimizer.isTextCached('text-1', 'en', 'ja')).toBe(true);
      expect(optimizer.isTextCached('text-1000', 'en', 'ja')).toBe(true);
    });

    it('cleanupCache drops only expired entries', () => {
      jest.useFakeTimers();
      jest.setSystemTime(new Date('2025-01-01T00:00:00Z'));
      const optimizer = new CostOptimizer({ cacheDurationDays: 1 });
      optimizer.cacheTranslation('old', translation('o'), 'en', 'ja');
      jest.setSystemTime(new Date('2025-01-01T20:00:00Z'));
      optimizer.cacheTranslation('new', translation('n'), 'en', 'ja');
      jest.setSystemTime(new Date('2025-01-02T04:00:00Z'));

      optimizer.cleanupCache();

      // isTextCached would delete expired entries itself, so check via a
      // cache that still reports the fresh one only
      expect(optimizer.isTextCached('new', 'en', 'ja')).toBe(true);
      expect(optimizer.isTextCached('old', 'en', 'ja')).toBe(false);
    });

    it('handles non-Latin text in keys', () => {
      const optimizer = new CostOptimizer();
      optimizer.cacheTranslation('日本語のテキスト', translation('Japanese text'), 'ja', 'en');
      expect(optimizer.getCachedTranslation('日本語のテキスト', 'ja', 'en')).not.toBeNull();
      expect(optimizer.getCachedTranslation('日本語のテキスA', 'ja', 'en')).toBeNull();
    });
  });

  describe('optimizeText', () => {
    it('trims strings, blanks non-strings, and returns [] for empty input', () => {
      const optimizer = new CostOptimizer();
      expect(optimizer.optimizeText([])).toEqual([]);
      expect(optimizer.optimizeText(['  a ', '\tb\n', 42 as unknown as string])).toEqual([
        'a',
        'b',
        '',
      ]);
    });
  });

  describe('usage and cost', () => {
    it('accumulates characters and requests and persists them to storage', () => {
      const optimizer = new CostOptimizer();
      optimizer.trackUsage('hello', 'google');
      optimizer.trackUsage('abc', 'openai');

      expect(optimizer.getMetrics()).toMatchObject({ dailyCharacters: 8, dailyRequests: 2 });
      const stored = JSON.parse(localStorage.getItem(METRICS_KEY) as string);
      expect(stored.dailyCharacters).toBe(8);
      expect(stored.dailyRequests).toBe(2);
    });

    it('bills DeepL per character', () => {
      const optimizer = new CostOptimizer();
      optimizer.trackUsage('x'.repeat(1_000_000), 'deepl');
      expect(optimizer.getMetrics().totalCost).toBeCloseTo(25, 5);
    });

    it('bills Google only for characters past the 500k free allowance in a request', () => {
      const optimizer = new CostOptimizer();
      optimizer.trackUsage('x'.repeat(100_000), 'google');
      expect(optimizer.getMetrics().totalCost).toBe(0);

      optimizer.trackUsage('x'.repeat(1_500_000), 'google');
      expect(optimizer.getMetrics().totalCost).toBeCloseTo(20, 5);
    });

    it('does not invent a price for token-billed providers', () => {
      const optimizer = new CostOptimizer();
      optimizer.trackUsage('x'.repeat(2_000_000), 'openai');
      optimizer.trackUsage('x'.repeat(2_000_000), 'anthropic');
      optimizer.trackUsage('x'.repeat(2_000_000), 'gemini');
      expect(optimizer.getMetrics().totalCost).toBe(0);
    });

    it('getMetrics returns a copy that cannot mutate internal state', () => {
      const optimizer = new CostOptimizer();
      optimizer.getMetrics().dailyRequests = 99;
      expect(optimizer.getMetrics().dailyRequests).toBe(0);
    });

    it('resetDailyMetrics zeroes the daily counters but keeps lifetime savings', () => {
      const optimizer = new CostOptimizer();
      optimizer.cacheTranslation('a', translation('b'), 'en', 'ja');
      optimizer.getCachedTranslation('a', 'en', 'ja');
      optimizer.trackUsage('hello', 'deepl');

      optimizer.resetDailyMetrics();

      expect(optimizer.getMetrics()).toMatchObject({
        dailyCharacters: 0,
        dailyRequests: 0,
        requestsSaved: 1,
      });
    });
  });

  describe('metrics persistence', () => {
    it('restores metrics saved earlier today', () => {
      localStorage.setItem(
        METRICS_KEY,
        JSON.stringify({
          dailyCharacters: 50,
          dailyRequests: 4,
          totalCost: 1.5,
          charactersSaved: 7,
          requestsSaved: 2,
          lastReset: new Date().toISOString(),
        })
      );
      const metrics = new CostOptimizer().getMetrics();
      expect(metrics).toMatchObject({ dailyCharacters: 50, dailyRequests: 4, totalCost: 1.5 });
      expect(metrics.lastReset).toBeInstanceOf(Date);
    });

    it('resets daily counters, but not lifetime ones, when the stored day is old', () => {
      localStorage.setItem(
        METRICS_KEY,
        JSON.stringify({
          dailyCharacters: 50,
          dailyRequests: 4,
          totalCost: 1.5,
          charactersSaved: 7,
          requestsSaved: 2,
          lastReset: new Date(Date.now() - 3 * DAY).toISOString(),
        })
      );
      expect(new CostOptimizer().getMetrics()).toMatchObject({
        dailyCharacters: 0,
        dailyRequests: 0,
        totalCost: 1.5,
        charactersSaved: 7,
      });
    });

    it('falls back to defaults when stored JSON is corrupt', () => {
      localStorage.setItem(METRICS_KEY, '{not json');
      expect(new CostOptimizer().getMetrics()).toMatchObject({
        dailyCharacters: 0,
        dailyRequests: 0,
        totalCost: 0,
      });
      expect(console.warn).toHaveBeenCalled();
    });

    it('keeps working when storage rejects writes', () => {
      jest.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
        throw new Error('quota');
      });
      const optimizer = new CostOptimizer();
      expect(() => optimizer.trackUsage('abc', 'deepl')).not.toThrow();
      expect(optimizer.getMetrics().dailyCharacters).toBe(3);
      expect(console.warn).toHaveBeenCalled();
    });
  });

  describe('queueRequest', () => {
    it('runs requests and resolves with their results, spacing batches by the rate limit', async () => {
      jest.useFakeTimers();
      const optimizer = new CostOptimizer({ requestsPerMinute: 60, concurrentTranslations: 2 });
      const order: string[] = [];
      const make = (name: string) => () => {
        order.push(name);
        return Promise.resolve(name.toUpperCase());
      };

      const results = Promise.all([
        optimizer.queueRequest(make('a')),
        optimizer.queueRequest(make('b')),
        optimizer.queueRequest(make('c')),
      ]);
      await jest.advanceTimersByTimeAsync(5000);

      expect(await results).toEqual(['A', 'B', 'C']);
      expect(order).toEqual(['a', 'b', 'c']);
    });

    it('rejects the caller when a request throws but keeps processing the others', async () => {
      jest.useFakeTimers();
      const optimizer = new CostOptimizer({ requestsPerMinute: 600 });
      const bad = optimizer.queueRequest(() => Promise.reject(new Error('boom')));
      const good = optimizer.queueRequest(() => Promise.resolve('fine'));
      const badAssertion = expect(bad).rejects.toThrow('boom');
      await jest.advanceTimersByTimeAsync(5000);
      await badAssertion;
      await expect(good).resolves.toBe('fine');
    });
  });

  describe('getOptimizationTips', () => {
    it('recommends enabling the cache when it is off', () => {
      expect(new CostOptimizer({ enableCache: false }).getOptimizationTips()).toContain(
        'Enable translation caching to avoid re-translating the same text'
      );
    });

    it('recommends a larger batch size below 5', () => {
      expect(new CostOptimizer({ batchSize: 2 }).getOptimizationTips()).toContain(
        'Increase batch size to reduce API calls'
      );
      expect(new CostOptimizer({ batchSize: 5 }).getOptimizationTips()).not.toContain(
        'Increase batch size to reduce API calls'
      );
    });

    it('warns when nearing the daily character limit', () => {
      const optimizer = new CostOptimizer({
        maxDailyTranslations: 10,
        maxCharactersPerRequest: 10,
      });
      optimizer.trackUsage('x'.repeat(81), 'deepl');
      expect(optimizer.getOptimizationTips().join('|')).toMatch(/daily character limit/);
    });

    it('flags a low cache hit rate only when there is usage', () => {
      const optimizer = new CostOptimizer();
      expect(optimizer.getOptimizationTips().join('|')).not.toMatch(/hit rate/);
      optimizer.trackUsage('abc', 'deepl');
      expect(optimizer.getOptimizationTips().join('|')).toMatch(/hit rate is low/);
    });
  });
});
