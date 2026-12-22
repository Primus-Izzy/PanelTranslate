import {
  AnalyticsManager,
  getAnalytics,
  initializeAnalytics,
  recordMetric,
  trackError,
  trackEvent,
} from '@core/analytics';

const chromeMock = chrome as unknown as {
  storage: { local: { get: jest.Mock; set: jest.Mock } };
};

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('AnalyticsManager', () => {
  beforeEach(() => {
    chromeMock.storage.local.get.mockResolvedValue({});
    chromeMock.storage.local.set.mockResolvedValue(undefined);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  describe('events', () => {
    it('records events with session id, label, value and metadata', () => {
      const analytics = new AnalyticsManager();
      analytics.trackEvent('click', 'ui', 'press', {
        label: 'btn',
        value: 3,
        metadata: { a: 1 },
      });

      const { events, sessionInfo } = analytics.exportAnalytics();
      expect(events).toHaveLength(1);
      expect(events[0]).toMatchObject({
        name: 'click',
        category: 'ui',
        action: 'press',
        label: 'btn',
        value: 3,
        metadata: { a: 1 },
        sessionId: sessionInfo.sessionId,
      });
      expect(sessionInfo.eventCount).toBe(1);
    });

    it('records nothing when disabled', () => {
      const analytics = new AnalyticsManager({ enabled: false });
      analytics.trackEvent('click', 'ui', 'press');
      expect(analytics.exportAnalytics().events).toHaveLength(0);
    });

    it('counts, times and stores nothing when disabled', async () => {
      const analytics = new AnalyticsManager({ enabled: false });
      analytics.trackTranslation({
        sourceLanguage: 'ja',
        targetLanguage: 'en',
        provider: 'google',
        duration: 5,
        textLength: 1,
        success: true,
      });
      analytics.trackOCR({
        duration: 5,
        textRegionsFound: 1,
        confidence: 90,
        imageSize: { width: 1, height: 1 },
        success: true,
      });
      analytics.recordMetric('m', 1, 'count');
      analytics.trackError(new Error('x'));
      await flush();

      expect(analytics.getUsageStats()).toMatchObject({
        totalTranslations: 0,
        totalOCRProcessed: 0,
        popularLanguagePairs: {},
        dailyUsage: {},
      });
      expect(analytics.exportAnalytics().metrics).toHaveLength(0);
      expect(chromeMock.storage.local.set).not.toHaveBeenCalled();
    });

    it('keeps only the newest events past maxEventsPerSession', () => {
      const analytics = new AnalyticsManager({ maxEventsPerSession: 3 });
      for (let i = 0; i < 5; i++) analytics.trackEvent(`e${i}`, 'ui', 'a');
      expect(analytics.exportAnalytics().events.map((e) => e.name)).toEqual(['e2', 'e3', 'e4']);
    });

    it('exports copies so callers cannot mutate internal state', () => {
      const analytics = new AnalyticsManager();
      analytics.trackEvent('a', 'ui', 'x');
      analytics.exportAnalytics().events.pop();
      expect(analytics.exportAnalytics().events).toHaveLength(1);
    });
  });

  describe('metrics', () => {
    it('records metrics unless performance collection is off', () => {
      const on = new AnalyticsManager();
      on.recordMetric('m', 5, 'count', { k: 'v' });
      expect(on.exportAnalytics().metrics[0]).toMatchObject({
        name: 'm',
        value: 5,
        unit: 'count',
        metadata: { k: 'v' },
      });

      const off = new AnalyticsManager({ collectPerformanceMetrics: false });
      off.recordMetric('m', 5, 'count');
      expect(off.exportAnalytics().metrics).toHaveLength(0);
    });

    it('keeps the newest 1000 metrics when trimming', () => {
      const analytics = new AnalyticsManager();
      for (let i = 0; i < 1002; i++) analytics.recordMetric('m', i, 'count');
      // metrics are trimmed on the next event
      analytics.trackEvent('trim', 'ui', 'x');
      const { metrics } = analytics.exportAnalytics();
      expect(metrics).toHaveLength(1000);
      expect(metrics[0].value).toBe(2);
    });

    it('startTimer records elapsed milliseconds when stopped', () => {
      const now = jest.spyOn(performance, 'now');
      now.mockReturnValueOnce(100).mockReturnValueOnce(142.5);
      const analytics = new AnalyticsManager();

      const stop = analytics.startTimer('load');
      stop();

      expect(analytics.exportAnalytics().metrics[0]).toMatchObject({
        name: 'load',
        value: 42.5,
        unit: 'ms',
      });
    });

    it('recordMemoryUsage records heap figures only when the browser exposes them', () => {
      const analytics = new AnalyticsManager();
      analytics.recordMemoryUsage();
      expect(analytics.exportAnalytics().metrics).toHaveLength(0);

      Object.defineProperty(performance, 'memory', {
        configurable: true,
        value: { usedJSHeapSize: 10, totalJSHeapSize: 20, jsHeapSizeLimit: 30 },
      });
      try {
        analytics.recordMemoryUsage();
      } finally {
        delete (performance as unknown as { memory?: unknown }).memory;
      }
      const metrics = analytics.exportAnalytics().metrics;
      expect(metrics.map((m) => [m.name, m.value, m.unit])).toEqual([
        ['memory_used', 10, 'bytes'],
        ['memory_total', 20, 'bytes'],
        ['memory_limit', 30, 'bytes'],
      ]);
    });
  });

  describe('trackTranslation', () => {
    const base = {
      sourceLanguage: 'ja',
      targetLanguage: 'en',
      provider: 'google',
      duration: 120,
      textLength: 12,
    };

    it('counts successes by language pair and day', () => {
      const analytics = new AnalyticsManager();
      analytics.trackTranslation({ ...base, success: true });
      analytics.trackTranslation({ ...base, success: true });
      analytics.trackTranslation({ ...base, targetLanguage: 'es', success: true });

      const stats = analytics.getUsageStats();
      const today = new Date().toISOString().split('T')[0];
      expect(stats.totalTranslations).toBe(3);
      expect(stats.popularLanguagePairs).toEqual({ 'ja-en': 2, 'ja-es': 1 });
      expect(stats.dailyUsage[today]).toBe(3);
    });

    it('logs failures as error events without counting them as translations', () => {
      const analytics = new AnalyticsManager();
      analytics.trackTranslation({ ...base, success: false, error: 'quota' });

      const { events } = analytics.exportAnalytics();
      expect(events[0]).toMatchObject({ category: 'translation', action: 'error', label: 'ja-en' });
      expect(events[0].metadata).toMatchObject({ provider: 'google', error: 'quota' });
      expect(analytics.getUsageStats().totalTranslations).toBe(0);
    });

    it('records a duration metric tagged with provider and outcome', () => {
      const analytics = new AnalyticsManager();
      analytics.trackTranslation({ ...base, success: true });
      expect(analytics.exportAnalytics().metrics[0]).toMatchObject({
        name: 'translation_duration',
        value: 120,
        metadata: { provider: 'google', success: true },
      });
    });

    test('averageTranslationTime is the mean of recorded durations', () => {
      const analytics = new AnalyticsManager();
      analytics.trackTranslation({ ...base, duration: 100, success: true });
      analytics.trackTranslation({ ...base, duration: 200, success: true });
      expect(analytics.getUsageStats().averageTranslationTime).toBe(150);
    });

    test('a failed translation leaves averageTranslationTime alone', () => {
      const analytics = new AnalyticsManager();
      analytics.trackTranslation({ ...base, duration: 100, success: true });
      analytics.trackTranslation({ ...base, duration: 200, success: true });
      analytics.trackTranslation({ ...base, duration: 9000, success: false, error: 'quota' });
      expect(analytics.getUsageStats().averageTranslationTime).toBe(150);
    });
  });

  describe('trackOCR', () => {
    it('records events, duration and confidence metrics and counts successes', () => {
      const analytics = new AnalyticsManager();
      analytics.trackOCR({
        duration: 300,
        textRegionsFound: 4,
        confidence: 88,
        imageSize: { width: 10, height: 20 },
        success: true,
      });
      analytics.trackOCR({
        duration: 10,
        textRegionsFound: 0,
        confidence: 0,
        imageSize: { width: 1, height: 1 },
        success: false,
        error: 'bad image',
      });

      const { events, metrics, usageStats } = analytics.exportAnalytics();
      expect(events.map((e) => e.action)).toEqual(['complete', 'error']);
      expect(events[0].metadata).toMatchObject({ textRegions: 4, confidence: 88 });
      expect(events[1].metadata).toMatchObject({ error: 'bad image' });
      expect(metrics.map((m) => m.name)).toEqual([
        'ocr_duration',
        'ocr_confidence',
        'ocr_duration',
        'ocr_confidence',
      ]);
      expect(usageStats.totalOCRProcessed).toBe(1);
    });

    test('averageOCRTime is the mean of recorded durations', () => {
      const analytics = new AnalyticsManager();
      const ocr = (duration: number) =>
        analytics.trackOCR({
          duration,
          textRegionsFound: 1,
          confidence: 90,
          imageSize: { width: 1, height: 1 },
          success: true,
        });
      ocr(100);
      ocr(200);
      expect(analytics.getUsageStats().averageOCRTime).toBe(150);
    });

    test('a failed OCR run leaves averageOCRTime alone', () => {
      const analytics = new AnalyticsManager();
      const ocr = (duration: number, success: boolean) =>
        analytics.trackOCR({
          duration,
          textRegionsFound: success ? 1 : 0,
          confidence: 90,
          imageSize: { width: 1, height: 1 },
          success,
        });
      ocr(100, true);
      ocr(200, true);
      ocr(9000, false);
      expect(analytics.getUsageStats().averageOCRTime).toBe(150);
    });
  });

  describe('trackError', () => {
    it('logs the error with its message and context', () => {
      const analytics = new AnalyticsManager();
      analytics.trackError(new RangeError('too big'), 'ctx', { extra: 1 });
      const [event] = analytics.exportAnalytics().events;
      expect(event).toMatchObject({ category: 'error', action: 'RangeError', label: 'ctx' });
      expect(event.metadata).toMatchObject({ message: 'too big', extra: 1 });
    });

    it('updates the error rate relative to translation and OCR events', () => {
      const analytics = new AnalyticsManager();
      expect(analytics.getUsageStats().errorRate).toBe(0);
      analytics.trackTranslation({
        sourceLanguage: 'a',
        targetLanguage: 'b',
        provider: 'p',
        duration: 1,
        textLength: 1,
        success: true,
      });
      analytics.trackEvent('x', 'ocr', 'complete');
      analytics.trackError(new Error('e'));
      expect(analytics.getUsageStats().errorRate).toBeCloseTo(1 / 2);
    });

    it('does nothing when error collection is off', () => {
      const analytics = new AnalyticsManager({ collectErrorReports: false });
      analytics.trackError(new Error('e'));
      expect(analytics.exportAnalytics().events).toHaveLength(0);
    });
  });

  describe('clear and config', () => {
    it('clear wipes events, metrics and stats', () => {
      const analytics = new AnalyticsManager();
      analytics.trackTranslation({
        sourceLanguage: 'a',
        targetLanguage: 'b',
        provider: 'p',
        duration: 1,
        textLength: 1,
        success: true,
      });
      analytics.clear();
      const data = analytics.exportAnalytics();
      expect(data.events).toEqual([]);
      expect(data.metrics).toEqual([]);
      expect(data.usageStats).toMatchObject({ totalTranslations: 0, popularLanguagePairs: {} });
    });

    it('updateConfig changes behaviour right away', () => {
      const analytics = new AnalyticsManager();
      analytics.updateConfig({ enabled: false });
      analytics.trackEvent('x', 'ui', 'y');
      expect(analytics.exportAnalytics().events).toHaveLength(0);
    });
  });

  describe('persistence', () => {
    it('writes the last 100 events plus stats to chrome.storage.local', async () => {
      const analytics = new AnalyticsManager();
      for (let i = 0; i < 105; i++) analytics.trackEvent(`e${i}`, 'ui', 'a');
      await flush();

      const saved = chromeMock.storage.local.set.mock.calls.at(-1)![0].paneltranslate_analytics;
      expect(saved.events).toHaveLength(100);
      expect(saved.events[99].name).toBe('e104');
      expect(saved.usageStats).toMatchObject({ totalTranslations: 0 });
      expect(typeof saved.lastUpdated).toBe('number');
    });

    it('does not touch storage when persistData is off', async () => {
      const analytics = new AnalyticsManager({ persistData: false });
      analytics.trackEvent('x', 'ui', 'y');
      await flush();
      expect(chromeMock.storage.local.get).not.toHaveBeenCalled();
      expect(chromeMock.storage.local.set).not.toHaveBeenCalled();
    });

    it('restores the stats of an earlier session, but not the choices saved with them', async () => {
      chromeMock.storage.local.get.mockResolvedValue({
        paneltranslate_analytics: {
          usageStats: { totalTranslations: 7, popularLanguagePairs: { 'ja-en': 7 } },
          // versions before 1.1.8 saved this, and it overruled the setting
          config: { enabled: false },
        },
      });
      const analytics = new AnalyticsManager({ enabled: true });
      await flush();

      expect(analytics.getUsageStats().totalTranslations).toBe(7);
      analytics.trackEvent('e', 'ui', 'a');
      expect(analytics.exportAnalytics().events).toHaveLength(1);
    });

    it('survives storage failures on load and save', async () => {
      chromeMock.storage.local.get.mockRejectedValue(new Error('read fail'));
      chromeMock.storage.local.set.mockRejectedValue(new Error('write fail'));
      const analytics = new AnalyticsManager();
      analytics.trackEvent('x', 'ui', 'y');
      await flush();
      expect(console.warn).toHaveBeenCalledWith(
        'Failed to load persisted analytics data:',
        expect.any(Error)
      );
      expect(console.warn).toHaveBeenCalledWith(
        'Failed to persist analytics data:',
        expect.any(Error)
      );
      expect(analytics.exportAnalytics().events).toHaveLength(1);
    });
  });
});

describe('module-level analytics helpers', () => {
  it('are no-ops before initialisation and delegate to the singleton after', () => {
    let mod!: typeof import('@core/analytics');
    jest.isolateModules(() => {
      mod = require('@core/analytics');
    });
    expect(mod.getAnalytics()).toBeNull();
    expect(() => {
      mod.trackEvent('a', 'ui', 'b');
      mod.recordMetric('m', 1, 'count');
      mod.trackError(new Error('x'));
    }).not.toThrow();

    const instance = mod.initializeAnalytics({ persistData: false });
    expect(mod.initializeAnalytics()).toBe(instance);
    expect(mod.getAnalytics()).toBe(instance);

    mod.trackEvent('a', 'ui', 'b', { label: 'l' });
    mod.recordMetric('m', 1, 'count');
    mod.trackError(new Error('x'), 'ctx');

    const data = instance.exportAnalytics();
    expect(data.events.map((e) => e.name)).toEqual(['a', 'error']);
    expect(data.metrics.map((m) => m.name)).toEqual(['m']);

    // initialising again changes the settings of the instance that is there
    mod.initializeAnalytics({ enabled: false });
    mod.trackEvent('later', 'ui', 'b');
    expect(instance.exportAnalytics().events).toHaveLength(2);
  });

  it('imported helpers exist on the shared module', () => {
    // initializeAnalytics on the shared module registers the instance the
    // top-level helpers use
    const instance = initializeAnalytics({ persistData: false });
    trackEvent('shared', 'ui', 'x');
    recordMetric('shared_metric', 2, 'ms');
    trackError(new Error('shared'));
    expect(getAnalytics()).toBe(instance);
    expect(instance.exportAnalytics().events.map((e) => e.name)).toEqual(['shared', 'error']);
    expect(instance.exportAnalytics().metrics[0].value).toBe(2);
  });
});
