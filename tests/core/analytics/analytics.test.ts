import { AnalyticsEvent, AnalyticsManager } from '@core/analytics';

const chromeMock = chrome as unknown as {
  storage: { local: { get: jest.Mock; set: jest.Mock } };
};

const LOG = 'paneltranslate_analytics';

/** What is in chrome.storage.local. */
let store: Record<string, { events: AnalyticsEvent[]; lastUpdated: number }>;

const logged = () => store[LOG]?.events ?? [];
const loggedNames = () => logged().map((event) => event.name);

/** Entries are written behind the caller's back, so give them a turn. */
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

beforeEach(() => {
  store = {};
  chromeMock.storage.local.get.mockReset().mockImplementation(async (key: string) =>
    // Storage hands out copies, and leaves out what is undefined.
    key in store ? { [key]: JSON.parse(JSON.stringify(store[key])) } : {}
  );
  chromeMock.storage.local.set.mockReset().mockImplementation(async (items: object) => {
    Object.assign(store, JSON.parse(JSON.stringify(items)));
  });
});

afterEach(() => {
  jest.restoreAllMocks();
});

describe('AnalyticsManager', () => {
  it('logs an event with its session, label, value and metadata', async () => {
    new AnalyticsManager().trackEvent('click', 'ui', 'press', {
      label: 'btn',
      value: 3,
      metadata: { a: 1 },
    });
    await flush();

    expect(store).toEqual({
      [LOG]: {
        events: [
          {
            name: 'click',
            category: 'ui',
            action: 'press',
            label: 'btn',
            value: 3,
            timestamp: expect.any(Number),
            sessionId: expect.stringMatching(/^session_\d+_[a-z0-9]+$/),
            metadata: { a: 1 },
          },
        ],
        lastUpdated: expect.any(Number),
      },
    });
  });

  it('logs nothing when disabled', async () => {
    const analytics = new AnalyticsManager({ enabled: false });
    analytics.trackEvent('click', 'ui', 'press');
    analytics.trackError(new Error('x'));
    await flush();
    expect(chromeMock.storage.local.get).not.toHaveBeenCalled();
    expect(chromeMock.storage.local.set).not.toHaveBeenCalled();
  });

  it('logs an error with its message, stack and context', async () => {
    new AnalyticsManager().trackError(new RangeError('too big'), 'ctx', { extra: 1 });
    await flush();
    expect(logged()).toEqual([
      expect.objectContaining({
        name: 'error',
        category: 'error',
        action: 'RangeError',
        label: 'ctx',
        metadata: { message: 'too big', stack: expect.any(String), extra: 1 },
      }),
    ]);
  });

  it('leaves errors out unless they are kept too', async () => {
    const analytics = new AnalyticsManager({ collectErrorReports: false });
    analytics.trackError(new Error('e'));
    analytics.trackEvent('click', 'ui', 'press');
    await flush();
    expect(loggedNames()).toEqual(['click']);
  });

  it('keeps the last 100 events', async () => {
    const analytics = new AnalyticsManager();
    for (let i = 0; i < 105; i++) analytics.trackEvent(`e${i}`, 'ui', 'a');
    await flush();

    expect(loggedNames()).toHaveLength(100);
    expect(loggedNames()[0]).toBe('e5');
    expect(loggedNames()[99]).toBe('e104');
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

describe('trackEvent and trackError', () => {
  it('log nothing until the log is started, and then share one log', async () => {
    let mod!: typeof import('@core/analytics');
    jest.isolateModules(() => {
      mod = require('@core/analytics');
    });
    mod.trackEvent('too early', 'ui', 'b');
    mod.trackError(new Error('too early'));
    await flush();
    expect(store).toEqual({});

    const instance = mod.initializeAnalytics();
    expect(mod.initializeAnalytics()).toBe(instance);
    mod.trackEvent('a', 'ui', 'b', { label: 'l' });
    mod.trackError(new Error('x'), 'ctx');
    await flush();
    expect(logged().map((event) => [event.name, event.label])).toEqual([
      ['a', 'l'],
      ['error', 'ctx'],
    ]);

    // starting it again changes the settings of the log that is there
    mod.initializeAnalytics({ enabled: false });
    mod.trackEvent('later', 'ui', 'b');
    await flush();
    expect(logged()).toHaveLength(2);
  });
});
