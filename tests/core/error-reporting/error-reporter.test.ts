import { ErrorReport, ErrorReporter } from '@core/error-reporting/error-reporter';
import { trackError } from '@core/analytics';

jest.mock('@core/analytics', () => ({ trackError: jest.fn() }));

const chromeMock = chrome as unknown as {
  runtime: { getManifest: jest.Mock };
  storage: {
    sync: { get: jest.Mock };
    local: { get: jest.Mock; set: jest.Mock };
  };
};

/** What is stored under error_reports. */
let stored: ErrorReport[];

const copy = <T>(value: T): T => JSON.parse(JSON.stringify(value));

/** Build a reporter that stores what it captures, and catch the global handlers it registers. */
function createReporter(config: ConstructorParameters<typeof ErrorReporter>[0] = {}) {
  const add = jest.spyOn(globalThis, 'addEventListener');
  const reporter = new ErrorReporter({ autoReport: true, ...config });
  const handlers = Object.fromEntries(
    add.mock.calls.map(([type, fn]) => [type, fn as (e: unknown) => void])
  );
  add.mockRestore();
  return { reporter, handlers };
}

/** captureError does not wait for storage, so give it a turn. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

/** Capture an error and return the report that was stored for it. */
async function capture(
  reporter: ErrorReporter,
  ...error: Parameters<ErrorReporter['captureError']>
): Promise<ErrorReport> {
  const id = await reporter.captureError(...error);
  await settle();
  const report = stored.find((item) => item.id === id);
  if (!report) throw new Error('No report was stored');
  return report;
}

describe('ErrorReporter', () => {
  beforeEach(() => {
    stored = [];
    jest.mocked(trackError).mockClear();
    chromeMock.storage.sync.get.mockResolvedValue({});
    chromeMock.storage.local.get.mockImplementation(async () => ({ error_reports: copy(stored) }));
    chromeMock.storage.local.set.mockImplementation(async (items) => {
      stored = copy(items.error_reports);
    });
    chromeMock.runtime.getManifest.mockReturnValue({ version: '1.2.3' });
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  describe('captureError', () => {
    it('stores the error, where it happened and the session id', async () => {
      const { reporter } = createReporter();

      const report = await capture(reporter, new TypeError('bad thing'), 'content', 'scan', {
        step: 1,
      });

      expect(report).toEqual({
        id: expect.stringMatching(/^error_/),
        timestamp: expect.any(Number),
        error: { name: 'TypeError', message: 'bad thing', stack: expect.any(String) },
        context: {
          component: 'content',
          action: 'scan',
          userAgent: navigator.userAgent,
          extensionVersion: '1.2.3',
          url: window.location.href,
        },
        metadata: {
          sessionId: expect.stringMatching(/^error_session_/),
          additionalInfo: { step: 1 },
        },
        severity: 'low',
        category: 'ui',
        resolved: false,
      });
    });

    it('stores nothing while Keep Error Details is off', async () => {
      const { reporter } = createReporter({ autoReport: false });
      expect(await reporter.captureError(new Error('x'), 'c', 'a')).toMatch(/^error_/);
      await settle();
      expect(chromeMock.storage.local.set).not.toHaveBeenCalled();
    });

    it('forwards the error to analytics with severity and category', async () => {
      const { reporter } = createReporter();
      const id = await reporter.captureError(new Error('x'), 'translation', 'run');
      expect(trackError).toHaveBeenCalledWith(expect.any(Error), 'translation:run', {
        reportId: id,
        severity: 'high',
        category: 'translation',
      });
    });

    it('returns an empty id and records nothing when disabled', async () => {
      const { reporter } = createReporter({ enabled: false });
      expect(await reporter.captureError(new Error('x'), 'a', 'b')).toBe('');
      await settle();
      expect(stored).toHaveLength(0);
    });

    it('rate-limits the same error key inside the window but not different keys', async () => {
      jest.useFakeTimers();
      jest.setSystemTime(1_000_000);
      const { reporter } = createReporter({ rateLimitWindow: 60_000 });
      try {
        expect(await reporter.captureError(new Error('x'), 'c', 'a')).not.toBe('');
        expect(await reporter.captureError(new Error('x'), 'c', 'a')).toBe('');
        expect(await reporter.captureError(new Error('x'), 'c', 'other')).not.toBe('');

        jest.setSystemTime(1_000_000 + 61_000);
        expect(await reporter.captureError(new Error('x'), 'c', 'a')).not.toBe('');
      } finally {
        jest.useRealTimers();
      }
    });

    it('stops after the per-session limit', async () => {
      const { reporter } = createReporter({ maxReportsPerSession: 2 });
      await capture(reporter, new Error('1'), 'c', 'a1');
      await capture(reporter, new Error('2'), 'c', 'a2');
      expect(await reporter.captureError(new Error('3'), 'c', 'a3')).toBe('');
      await settle();
      expect(stored.map((report) => report.error.message)).toEqual(['1', '2']);
      expect(console.warn).toHaveBeenCalledWith('Error reporting limit reached for this session');
    });

    it('withholds system info when configured off', async () => {
      const { reporter } = createReporter({ includeSystemInfo: false });
      const { context } = await capture(reporter, new Error('a'), 'c', '1');
      expect(context.userAgent).toBe('[withheld]');
      expect(context.extensionVersion).toBe('[withheld]');
      expect(context.url).toBeUndefined();
    });

    it('includes sanitized settings only when user data is allowed', async () => {
      chromeMock.storage.sync.get.mockResolvedValue({
        userSettings: {
          defaultLanguage: 'en',
          googleApiKey: 'test-key',
          deeplApiKey: 'test-key-2',
          userId: 'u1',
        },
      });

      const without = await capture(createReporter().reporter, new Error('a'), 'c', '1');
      expect(without.context.settings).toBeUndefined();

      const { reporter } = createReporter({ includeUserData: true });
      const withData = await capture(reporter, new Error('a'), 'c', '2');
      expect(withData.context.settings).toEqual({ defaultLanguage: 'en' });
    });

    it('falls back to empty settings when storage fails', async () => {
      chromeMock.storage.sync.get.mockRejectedValue(new Error('denied'));
      const { reporter } = createReporter({ includeUserData: true });
      const report = await capture(reporter, new Error('a'), 'c', '1');
      expect(report.context.settings).toEqual({});
    });

    it('reports "unknown" version when the manifest cannot be read', async () => {
      chromeMock.runtime.getManifest.mockImplementation(() => {
        throw new Error('gone');
      });
      const report = await capture(createReporter().reporter, new Error('a'), 'c', '1');
      expect(report.context.extensionVersion).toBe('unknown');
    });
  });

  describe('classification', () => {
    const cases: Array<[string, string, string, string, string]> = [
      // name, message, component, severity, category
      ['ChunkLoadError', 'load failed', 'x', 'critical', 'unknown'],
      ['Error', 'Extension context invalidated', 'content', 'critical', 'ui'],
      ['Error', 'storage full', 'background', 'critical', 'storage'],
      ['Error', 'tesseract blew up', 'ocr', 'high', 'ocr'],
      ['Error', 'oops', 'translation', 'high', 'translation'],
      ['Error', 'oops', 'popup', 'medium', 'ui'],
      ['Error', 'fetch failed', 'background', 'low', 'network'],
      ['NetworkError', 'x', 'background', 'low', 'network'],
      ['Error', 'could not translate', 'misc', 'low', 'translation'],
      ['Error', 'storage broke', 'misc', 'low', 'storage'],
      ['Error', 'whatever', 'misc', 'low', 'unknown'],
    ];

    it.each(cases)(
      '%s / "%s" in %s => severity %s, category %s',
      async (name, message, component, severity, category) => {
        const error = new Error(message);
        error.name = name;
        const report = await capture(createReporter().reporter, error, component, 'act');
        expect(report.severity).toBe(severity);
        expect(report.category).toBe(category);
      }
    );
  });

  describe('global handlers', () => {
    it('captures window error events with their location', async () => {
      const { handlers } = createReporter();
      handlers.error({ message: 'kaboom', filename: 'a.js', lineno: 3, colno: 9 });
      await settle();
      const [report] = stored;
      expect(report.error.message).toBe('kaboom');
      expect(report.context.component).toBe('global');
      expect(report.context.action).toBe('unhandled_error');
      expect(report.metadata.additionalInfo).toEqual({ filename: 'a.js', lineno: 3, colno: 9 });
    });

    it('captures unhandled rejections, wrapping non-Error reasons', async () => {
      const { handlers } = createReporter();
      handlers.unhandledrejection({ reason: 'plain string' });
      await settle();
      expect(stored[0].error.message).toBe('plain string');
      expect(stored[0].context.action).toBe('unhandled_promise_rejection');
    });

    it('keeps the original Error for Error rejection reasons', async () => {
      const { handlers } = createReporter();
      handlers.unhandledrejection({ reason: new RangeError('range') });
      await settle();
      expect(stored[0].error.name).toBe('RangeError');
    });
  });

  describe('storage', () => {
    it('adds the report to the ones that are there, the first one included', async () => {
      chromeMock.storage.local.get.mockResolvedValueOnce({});
      const { reporter } = createReporter();
      const first = await capture(reporter, new Error('a'), 'c', 'x');
      const second = await capture(reporter, new Error('b'), 'c', 'y');
      expect(stored).toEqual([first, second]);
    });

    it('keeps only the latest 50 stored reports', async () => {
      stored = Array.from({ length: 50 }, (_, i) => ({ id: `old${i}` }) as ErrorReport);
      const { id } = await capture(createReporter().reporter, new Error('a'), 'c', 'x');
      expect(stored).toHaveLength(50);
      expect(stored[0].id).toBe('old1');
      expect(stored[49].id).toBe(id);
    });

    it('logs it when storage refuses the report, and carries on', async () => {
      chromeMock.storage.local.set.mockRejectedValue(new Error('quota'));
      const { reporter } = createReporter();
      expect(await reporter.captureError(new Error('a'), 'c', 'x')).toMatch(/^error_/);
      await settle();
      expect(console.error).toHaveBeenCalledWith(
        'Failed to store error report locally:',
        expect.any(Error)
      );
    });
  });

  it('updateConfig takes effect immediately', async () => {
    const { reporter } = createReporter();
    reporter.updateConfig({ autoReport: false });
    await reporter.captureError(new Error('off'), 'c', 'a1');
    await settle();
    expect(stored).toHaveLength(0);

    reporter.updateConfig({ autoReport: true });
    expect((await capture(reporter, new Error('on'), 'c', 'a2')).error.message).toBe('on');
  });

  it('is shared by the whole extension page once it is started', async () => {
    let mod!: typeof import('@core/error-reporting/error-reporter');
    jest.isolateModules(() => {
      mod = require('@core/error-reporting/error-reporter');
    });
    expect(mod.getErrorReporter()).toBeNull();
    expect(await mod.reportError(new Error('x'), 'c', 'a')).toBe('');

    const reporter = mod.initializeErrorReporter({ autoReport: true });
    expect(mod.initializeErrorReporter()).toBe(reporter);
    expect(mod.getErrorReporter()).toBe(reporter);
    expect(await mod.reportError(new Error('x'), 'c', 'a')).toMatch(/^error_/);
    await settle();
    expect(stored).toHaveLength(1);

    // starting it again changes the settings of the reporter that is there
    mod.initializeErrorReporter({ autoReport: false });
    expect(await mod.reportError(new Error('later'), 'elsewhere', 'a')).toMatch(/^error_/);
    await settle();
    expect(stored).toHaveLength(1);
  });
});
