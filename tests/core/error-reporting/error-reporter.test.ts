import { ErrorReporter } from '@core/error-reporting/error-reporter';
import { getAnalytics, trackError } from '@core/analytics';

jest.mock('@core/analytics', () => ({
  trackError: jest.fn(),
  getAnalytics: jest.fn(() => null),
}));

const chromeMock = chrome as unknown as {
  runtime: { onMessage: { addListener: jest.Mock }; getManifest: jest.Mock };
  storage: {
    sync: { get: jest.Mock };
    local: { get: jest.Mock; set: jest.Mock };
  };
};

/** Build a reporter and capture the global/extension handlers it registers. */
function createReporter(config: ConstructorParameters<typeof ErrorReporter>[0] = {}) {
  const add = jest.spyOn(globalThis, 'addEventListener');
  const reporter = new ErrorReporter(config);
  const handlers = Object.fromEntries(
    add.mock.calls.map(([type, fn]) => [type, fn as (e: unknown) => void])
  );
  const runtimeListener = chromeMock.runtime.onMessage.addListener.mock.calls.at(-1)?.[0] as (
    message: unknown
  ) => void;
  add.mockRestore();
  return { reporter, handlers, runtimeListener };
}

describe('ErrorReporter', () => {
  beforeEach(() => {
    jest.mocked(trackError).mockClear();
    chromeMock.storage.sync.get.mockResolvedValue({});
    chromeMock.storage.local.get.mockResolvedValue({});
    chromeMock.storage.local.set.mockResolvedValue(undefined);
    chromeMock.runtime.getManifest.mockReturnValue({ version: '1.2.3' });
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  describe('captureError', () => {
    it('builds a report with the error, context and session id and stores it', async () => {
      const { reporter } = createReporter();
      const error = new TypeError('bad thing');

      const id = await reporter.captureError(error, 'content', 'scan', { step: 1 });

      expect(id).toMatch(/^error_/);
      const report = reporter.getReport(id)!;
      expect(report.error).toMatchObject({ name: 'TypeError', message: 'bad thing' });
      expect(report.context).toMatchObject({
        component: 'content',
        action: 'scan',
        extensionVersion: '1.2.3',
        userAgent: navigator.userAgent,
      });
      expect(report.metadata.additionalInfo).toEqual({ step: 1 });
      expect(report.metadata.sessionId).toMatch(/^error_session_/);
      expect(report.resolved).toBe(false);
      expect(reporter.getReports()).toHaveLength(1);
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
      expect(reporter.getReports()).toHaveLength(0);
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
      await reporter.captureError(new Error('1'), 'c', 'a1');
      await reporter.captureError(new Error('2'), 'c', 'a2');
      expect(await reporter.captureError(new Error('3'), 'c', 'a3')).toBe('');
      expect(reporter.getReports()).toHaveLength(2);
      expect(console.warn).toHaveBeenCalledWith('Error reporting limit reached for this session');
    });

    it('withholds system info when configured off, and per-report overrides win', async () => {
      const { reporter } = createReporter({ includeSystemInfo: false });
      const withheld = reporter.getReport(await reporter.captureError(new Error('a'), 'c', '1'))!;
      expect(withheld.context.userAgent).toBe('[withheld]');
      expect(withheld.context.extensionVersion).toBe('[withheld]');
      expect(withheld.context.url).toBeUndefined();

      const forced = reporter.getReport(
        await reporter.captureError(new Error('a'), 'c', '2', undefined, {
          includeSystemInfo: true,
        })
      )!;
      expect(forced.context.userAgent).toBe(navigator.userAgent);

      const { reporter: open } = createReporter({ includeSystemInfo: true });
      const hidden = open.getReport(
        await open.captureError(new Error('a'), 'c', '3', undefined, { includeSystemInfo: false })
      )!;
      expect(hidden.context.userAgent).toBe('[withheld]');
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
      const { reporter } = createReporter();

      const without = reporter.getReport(await reporter.captureError(new Error('a'), 'c', '1'))!;
      expect(without.context.settings).toBeUndefined();

      const withData = reporter.getReport(
        await reporter.captureError(new Error('a'), 'c', '2', undefined, { includeUserData: true })
      )!;
      expect(withData.context.settings).toEqual({ defaultLanguage: 'en' });
    });

    it('falls back to empty settings when storage fails', async () => {
      chromeMock.storage.sync.get.mockRejectedValue(new Error('denied'));
      const { reporter } = createReporter({ includeUserData: true });
      const report = reporter.getReport(await reporter.captureError(new Error('a'), 'c', '1'))!;
      expect(report.context.settings).toEqual({});
    });

    it('reports "unknown" version when the manifest cannot be read', async () => {
      chromeMock.runtime.getManifest.mockImplementation(() => {
        throw new Error('gone');
      });
      const { reporter } = createReporter();
      const report = reporter.getReport(await reporter.captureError(new Error('a'), 'c', '1'))!;
      expect(report.context.extensionVersion).toBe('unknown');
    });

    it('auto-submits to local storage when autoReport is on', async () => {
      const { reporter } = createReporter({ autoReport: true });
      const id = await reporter.captureError(new Error('a'), 'c', '1');
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(chromeMock.storage.local.set).toHaveBeenCalledWith({
        error_reports: [expect.objectContaining({ id })],
      });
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
        const { reporter } = createReporter();
        const error = new Error(message);
        error.name = name;
        const report = reporter.getReport(await reporter.captureError(error, component, 'act'))!;
        expect(report.severity).toBe(severity);
        expect(report.category).toBe(category);
      }
    );
  });

  describe('global handlers', () => {
    it('captures window error events with their location', async () => {
      const { reporter, handlers } = createReporter();
      handlers.error({ message: 'kaboom', filename: 'a.js', lineno: 3, colno: 9 });
      await new Promise((resolve) => setTimeout(resolve, 0));
      const [report] = reporter.getReports();
      expect(report.error.message).toBe('kaboom');
      expect(report.context.component).toBe('global');
      expect(report.context.action).toBe('unhandled_error');
      expect(report.metadata.additionalInfo).toEqual({ filename: 'a.js', lineno: 3, colno: 9 });
    });

    it('captures unhandled rejections, wrapping non-Error reasons', async () => {
      const { reporter, handlers } = createReporter();
      handlers.unhandledrejection({ reason: 'plain string' });
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(reporter.getReports()[0].error.message).toBe('plain string');
      expect(reporter.getReports()[0].context.action).toBe('unhandled_promise_rejection');
    });

    it('keeps the original Error for Error rejection reasons', async () => {
      const { reporter, handlers } = createReporter();
      const err = new RangeError('range');
      handlers.unhandledrejection({ reason: err });
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(reporter.getReports()[0].error.name).toBe('RangeError');
    });
  });

  describe('remote error messages', () => {
    it('turns an error_report message into a stored report', async () => {
      const { reporter, runtimeListener } = createReporter();
      runtimeListener({
        type: 'error_report',
        data: {
          message: 'from popup',
          name: 'PopupError',
          stack: 'stack-text',
          component: 'popup',
          action: 'open',
          metadata: { a: 1 },
        },
      });
      await new Promise((resolve) => setTimeout(resolve, 0));
      const [report] = reporter.getReports();
      expect(report.error).toEqual({
        name: 'PopupError',
        message: 'from popup',
        stack: 'stack-text',
      });
      expect(report.context.component).toBe('popup');
      expect(report.metadata.additionalInfo).toEqual({ a: 1 });
    });

    it('supplies defaults for missing or malformed fields', async () => {
      const { reporter, runtimeListener } = createReporter();
      runtimeListener({ type: 'error_report', data: { metadata: ['not', 'an', 'object'] } });
      runtimeListener({ type: 'error_report', data: null });
      await new Promise((resolve) => setTimeout(resolve, 0));
      const reports = reporter.getReports();
      expect(reports.length).toBeGreaterThan(0);
      expect(reports[0].error.message).toBe('Unknown error');
      expect(reports[0].error.name).toBe('Error');
      expect(reports[0].context.component).toBe('unknown');
      expect(reports[0].metadata.additionalInfo).toBeUndefined();
    });

    it('ignores other message types', async () => {
      const { reporter, runtimeListener } = createReporter();
      runtimeListener({ type: 'something_else', data: { message: 'x' } });
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(reporter.getReports()).toHaveLength(0);
    });
  });

  describe('submitReport and storage', () => {
    it('returns false for an unknown report id', async () => {
      const { reporter } = createReporter();
      expect(await reporter.submitReport('nope')).toBe(false);
    });

    it('stores the report, marks it resolved, and appends to existing reports', async () => {
      chromeMock.storage.local.get.mockResolvedValue({ error_reports: [{ id: 'old' }] });
      const { reporter } = createReporter();
      const id = await reporter.captureError(new Error('a'), 'c', 'x');

      expect(await reporter.submitReport(id)).toBe(true);

      expect(reporter.getReport(id)!.resolved).toBe(true);
      const saved = chromeMock.storage.local.set.mock.calls[0][0].error_reports;
      expect(saved.map((r: { id: string }) => r.id)).toEqual(['old', id]);
    });

    it('keeps only the latest 50 stored reports', async () => {
      const existing = Array.from({ length: 50 }, (_, i) => ({ id: `old${i}` }));
      chromeMock.storage.local.get.mockResolvedValue({ error_reports: existing });
      const { reporter } = createReporter();
      const id = await reporter.captureError(new Error('a'), 'c', 'x');
      await reporter.submitReport(id);
      const saved = chromeMock.storage.local.set.mock.calls[0][0].error_reports;
      expect(saved).toHaveLength(50);
      expect(saved[0].id).toBe('old1');
      expect(saved[49].id).toBe(id);
    });

    it('still reports success when local storage fails (error is logged)', async () => {
      chromeMock.storage.local.set.mockRejectedValue(new Error('quota'));
      const { reporter } = createReporter();
      const id = await reporter.captureError(new Error('a'), 'c', 'x');
      expect(await reporter.submitReport(id)).toBe(true);
      expect(console.error).toHaveBeenCalledWith(
        'Failed to store error report locally:',
        expect.any(Error)
      );
    });
  });

  describe('housekeeping', () => {
    it('clearReports empties reports and re-opens rate-limited keys', async () => {
      const { reporter } = createReporter();
      await reporter.captureError(new Error('x'), 'c', 'a');
      expect(await reporter.captureError(new Error('x'), 'c', 'a')).toBe('');
      reporter.clearReports();
      expect(reporter.getReports()).toHaveLength(0);
      expect(await reporter.captureError(new Error('x'), 'c', 'a')).not.toBe('');
    });

    it('updateConfig takes effect immediately', async () => {
      const { reporter } = createReporter();
      reporter.updateConfig({ enabled: false });
      expect(await reporter.captureError(new Error('x'), 'c', 'a')).toBe('');
    });

    it('exportReports serialises reports, analytics and the session id', async () => {
      jest.mocked(getAnalytics).mockReturnValueOnce({
        exportAnalytics: () => ({ marker: 'analytics' }),
      } as never);
      const { reporter } = createReporter();
      const id = await reporter.captureError(new Error('x'), 'c', 'a');

      const exported = JSON.parse(await reporter.exportReports());

      expect(exported.reports.map((r: { id: string }) => r.id)).toEqual([id]);
      expect(exported.analytics).toEqual({ marker: 'analytics' });
      expect(exported.sessionId).toMatch(/^error_session_/);
      expect(new Date(exported.timestamp).toString()).not.toBe('Invalid Date');
    });

    it('reportIssue records a UserReportedIssue with the description and steps', async () => {
      const { reporter } = createReporter();
      const id = await reporter.reportIssue(
        'panel is blank',
        ['open page', 'click translate'],
        'ui'
      );
      const report = reporter.getReport(id)!;
      expect(report.error.name).toBe('UserReportedIssue');
      expect(report.error.message).toBe('User reported issue: panel is blank');
      expect(report.context.component).toBe('user_report');
      expect(report.metadata.additionalInfo).toEqual({
        description: 'panel is blank',
        reproductionSteps: ['open page', 'click translate'],
        category: 'ui',
      });
    });

    test('reportIssue applies the category the user chose to the report', async () => {
      const { reporter } = createReporter();
      const id = await reporter.reportIssue('slow ocr', [], 'ocr');
      expect(reporter.getReport(id)!.category).toBe('ocr');
    });

    test('reportIssue passes the chosen category to analytics too', async () => {
      const { reporter } = createReporter();
      const id = await reporter.reportIssue('slow ocr', [], 'ocr');
      expect(trackError).toHaveBeenCalledWith(
        expect.any(Error),
        'user_report:manual_report',
        expect.objectContaining({ reportId: id, category: 'ocr' })
      );
    });
  });
});

describe('module-level helpers', () => {
  it('return empty ids before initialisation and delegate afterwards', async () => {
    let mod!: typeof import('@core/error-reporting/error-reporter');
    jest.isolateModules(() => {
      mod = require('@core/error-reporting/error-reporter');
    });
    expect(mod.getErrorReporter()).toBeNull();
    expect(await mod.reportError(new Error('x'), 'c', 'a')).toBe('');
    expect(await mod.reportIssue('d', [])).toBe('');

    const reporter = mod.initializeErrorReporter({ maxReportsPerSession: 5 });
    expect(mod.initializeErrorReporter()).toBe(reporter);
    expect(mod.getErrorReporter()).toBe(reporter);
    expect(await mod.reportError(new Error('x'), 'c', 'a')).toMatch(/^error_/);
    expect(await mod.reportIssue('d', ['s'])).toMatch(/^error_/);
    expect(reporter.getReports()).toHaveLength(2);

    // initialising again changes the settings of the reporter that is there
    mod.initializeErrorReporter({ enabled: false });
    expect(await mod.reportError(new Error('later'), 'elsewhere', 'a')).toBe('');
    expect(reporter.getReports()).toHaveLength(2);
  });
});
