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

    it('measures and stores nothing when disabled', async () => {
      const analytics = new AnalyticsManager({ enabled: false });
      analytics.recordMetric('m', 1, 'count');
      analytics.trackError(new Error('x'));
      analytics.trackEvent('click', 'ui', 'press');
      await flush();

      expect(analytics.exportAnalytics().metrics).toHaveLength(0);
      expect(chromeMock.storage.local.get).not.toHaveBeenCalled();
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

  describe('trackError', () => {
    it('logs the error with its message and context', () => {
      const analytics = new AnalyticsManager();
      analytics.trackError(new RangeError('too big'), 'ctx', { extra: 1 });
      const [event] = analytics.exportAnalytics().events;
      expect(event).toMatchObject({ category: 'error', action: 'RangeError', label: 'ctx' });
      expect(event.metadata).toMatchObject({ message: 'too big', extra: 1 });
    });

    it('does nothing when error collection is off', () => {
      const analytics = new AnalyticsManager({ collectErrorReports: false });
      analytics.trackError(new Error('e'));
      expect(analytics.exportAnalytics().events).toHaveLength(0);
    });
  });

  describe('config', () => {
    it('updateConfig changes behaviour right away', () => {
      const analytics = new AnalyticsManager();
      analytics.updateConfig({ enabled: false });
      analytics.trackEvent('x', 'ui', 'y');
      expect(analytics.exportAnalytics().events).toHaveLength(0);
    });
  });

  describe('the log in storage', () => {
    const LOG = 'paneltranslate_analytics';
    let store: Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
    const loggedNames = () => store[LOG].events.map((e: { name: string }) => e.name);

    beforeEach(() => {
      store = {};
      chromeMock.storage.local.get.mockImplementation(async (key: string) =>
        key in store ? { [key]: store[key] } : {}
      );
      chromeMock.storage.local.set.mockImplementation(async (items: object) => {
        Object.assign(store, JSON.parse(JSON.stringify(items)));
      });
    });

    it('keeps the last 100 events and nothing else', async () => {
      const analytics = new AnalyticsManager();
      for (let i = 0; i < 105; i++) analytics.trackEvent(`e${i}`, 'ui', 'a');
      analytics.recordMetric('m', 1, 'count');
      await flush();

      expect(loggedNames()).toHaveLength(100);
      expect(loggedNames()[0]).toBe('e5');
      expect(loggedNames()[99]).toBe('e104');
      expect(Object.keys(store[LOG]).sort()).toEqual(['events', 'lastUpdated']);
    });

    it('adds to what the background and earlier popups have written', async () => {
      new AnalyticsManager().trackEvent('translated', 'translation', 'classic');
      await flush();
      const popup = new AnalyticsManager();
      popup.trackEvent('first click', 'ui', 'button_click');
      await flush();
      popup.trackEvent('second click', 'ui', 'button_click');
      await flush();
      expect(loggedNames()).toEqual(['translated', 'first click', 'second click']);
    });

    it('does not lose one of two entries made at the same moment', async () => {
      const analytics = new AnalyticsManager();
      analytics.trackEvent('a', 'ui', 'x');
      await Promise.resolve(); // the first write is on its way
      analytics.trackEvent('b', 'ui', 'x');
      await flush();
      expect(loggedNames()).toEqual(['a', 'b']);
    });

    it('writes nothing any more once the log is switched off', async () => {
      const analytics = new AnalyticsManager();
      analytics.trackEvent('a', 'ui', 'x');
      analytics.updateConfig({ enabled: false }); // before the write started
      await flush();
      expect(store).toEqual({});

      analytics.updateConfig({ enabled: true });
      analytics.trackEvent('b', 'ui', 'x');
      await flush();
      expect(loggedNames()).toEqual(['b']);
    });

    it('is left alone when persistData is off', async () => {
      const analytics = new AnalyticsManager({ persistData: false });
      analytics.trackEvent('x', 'ui', 'y');
      await flush();
      expect(chromeMock.storage.local.get).not.toHaveBeenCalled();
      expect(chromeMock.storage.local.set).not.toHaveBeenCalled();
    });

    it('goes on after a write that failed', async () => {
      const analytics = new AnalyticsManager();
      chromeMock.storage.local.set.mockRejectedValueOnce(new Error('write fail'));
      analytics.trackEvent('lost', 'ui', 'y');
      await flush();
      expect(console.warn).toHaveBeenCalledWith(
        'Failed to save the activity log:',
        expect.any(Error)
      );
      analytics.trackEvent('kept', 'ui', 'y');
      await flush();
      expect(loggedNames()).toEqual(['kept']);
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
