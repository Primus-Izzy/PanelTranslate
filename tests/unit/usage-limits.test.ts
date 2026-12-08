import {
  UsageLimiter,
  LimitReachedError,
  normalizeLimit,
} from '@extension/background/usage-limiter';
import { SettingsManager } from '@extension/background/settings-manager';
import { AutoTranslateManager, UsageLimitError } from '@extension/content/auto-translate-manager';

const limits = (dailyLimit: number | undefined, requestsPerMinute: number | undefined) => ({
  dailyLimit,
  requestsPerMinute,
});

describe('UsageLimiter', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date('2026-03-10T12:00:00Z'));
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('passes while under both limits', () => {
    const limiter = new UsageLimiter();
    expect(limiter.check(limits(100, 10), 99).allowed).toBe(true);
    expect(() => limiter.acquire(limits(100, 10), 99)).not.toThrow();
  });

  it('blocks once the daily counter reaches the daily limit, with a clear message', () => {
    const limiter = new UsageLimiter();
    const result = limiter.check(limits(100, 10), 100);
    expect(result.allowed).toBe(false);
    expect(result.kind).toBe('daily');
    expect(result.message).toBe(
      'Daily limit of 100 images reached. Change it in Settings > Usage Limits.'
    );
    expect(() => limiter.acquire(limits(100, 10), 100)).toThrow(LimitReachedError);
  });

  it('counts calls still in flight toward the daily limit', () => {
    const limiter = new UsageLimiter();
    const first = limiter.acquire(limits(2, 0), 1);
    expect(limiter.check(limits(2, 0), 1).allowed).toBe(false);
    first.release();
    expect(limiter.check(limits(2, 0), 1).allowed).toBe(true);
  });

  it('blocks the per-minute window and recovers after a minute', () => {
    const limiter = new UsageLimiter();
    limiter.acquire(limits(0, 3), 0).release();
    jest.advanceTimersByTime(10_000);
    limiter.acquire(limits(0, 3), 0).release();
    limiter.acquire(limits(0, 3), 0).release();

    const blocked = limiter.check(limits(0, 3), 0);
    expect(blocked.allowed).toBe(false);
    expect(blocked.kind).toBe('minute');
    expect(blocked.retryAfterMs).toBe(50_000);
    expect(() => limiter.acquire(limits(0, 3), 0)).toThrow(/3 requests per minute/);

    // The oldest call leaves the window after 60s, freeing exactly one slot.
    jest.advanceTimersByTime(50_000);
    expect(limiter.check(limits(0, 3), 0).allowed).toBe(true);
    limiter.acquire(limits(0, 3), 0).release();
    expect(limiter.check(limits(0, 3), 0).allowed).toBe(false);

    jest.advanceTimersByTime(60_000);
    expect(limiter.check(limits(0, 3), 0).allowed).toBe(true);
  });

  it.each([0, undefined, NaN, -5])('treats %p as no limit', (value) => {
    const limiter = new UsageLimiter();
    expect(normalizeLimit(value)).toBe(0);
    for (let i = 0; i < 50; i++) {
      limiter.acquire(limits(value as number | undefined, value as number | undefined), 10_000);
    }
    expect(
      limiter.check(limits(value as number | undefined, value as number | undefined), 10_000)
        .allowed
    ).toBe(true);
  });

  it('treats an empty string like no limit', () => {
    expect(normalizeLimit('')).toBe(0);
    expect(normalizeLimit('25')).toBe(25);
  });

  it('LimitReachedError carries a code that is not a generic failure', () => {
    const limiter = new UsageLimiter();
    try {
      limiter.acquire(limits(1, 0), 1);
      throw new Error('expected a limit error');
    } catch (error) {
      expect(error).toBeInstanceOf(LimitReachedError);
      expect((error as LimitReachedError).code).toBe('LIMIT_REACHED');
    }
  });
});

describe('SettingsManager limit validation', () => {
  it('keeps 0 (no limit) on import and defaults only missing values', async () => {
    const manager = new SettingsManager();
    const validate = (
      manager as unknown as { validateSettings(s: object): { rateLimits?: Record<string, number> } }
    ).validateSettings.bind(manager);

    expect(
      validate({ rateLimits: { dailyLimit: 0, requestsPerMinute: 0 } }).rateLimits
    ).toMatchObject({ dailyLimit: 0, requestsPerMinute: 0 });
    expect(validate({ rateLimits: {} }).rateLimits).toMatchObject({
      dailyLimit: 100,
      requestsPerMinute: 10,
    });
  });

  it('keeps every provider the settings offer on import, and drops unknown ones', () => {
    const manager = new SettingsManager();
    const validate = (
      manager as unknown as { validateSettings(s: object): { preferredProvider?: string } }
    ).validateSettings.bind(manager);
    for (const provider of ['google', 'deepl', 'gemini', 'openai', 'anthropic']) {
      expect(validate({ preferredProvider: provider }).preferredProvider).toBe(provider);
    }
    expect(validate({ preferredProvider: 'test' }).preferredProvider).toBeUndefined();
    expect(validate({ preferredProvider: 'evil' }).preferredProvider).toBeUndefined();
  });
});

describe('AutoTranslateManager usage limit', () => {
  const sendMessage = chrome.runtime.sendMessage as jest.Mock;
  let img: HTMLImageElement;

  beforeEach(() => {
    jest.spyOn(console, 'log').mockImplementation(() => undefined);
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
    img = document.createElement('img');
    sendMessage.mockReset();
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('does not retry a limit error, clears the queue and stops queueing', async () => {
    sendMessage.mockImplementation((_message, callback) =>
      callback({
        canProcess: false,
        reason: 'Daily limit of 1 images reached.',
        retryAfterMs: 60_000,
      })
    );
    const manager = new AutoTranslateManager();
    const events: Event[] = [];
    document.addEventListener('paneltranslate:processing-error', (e) => events.push(e));

    const internals = manager as unknown as {
      isEnabled: boolean;
      processImage(i: HTMLImageElement): Promise<void>;
      handleProcessingError(i: HTMLImageElement, e: unknown): void;
      retryAttempts: Map<HTMLImageElement, number>;
    };
    internals.isEnabled = true;

    const error = await internals.processImage(img).catch((e) => e);
    expect(error).toBeInstanceOf(UsageLimitError);

    const other = document.createElement('img');
    manager.addImageToQueue(other);
    internals.handleProcessingError(img, error);

    expect(internals.retryAttempts.size).toBe(0);
    expect(manager.getQueueStatus().queueLength).toBe(0);
    expect(events).toHaveLength(1);

    // While the limit is in force nothing new is queued.
    manager.addImageToQueue(document.createElement('img'));
    expect(manager.getQueueStatus().queueLength).toBe(0);
  });

  it('still retries ordinary failures', () => {
    const manager = new AutoTranslateManager();
    const internals = manager as unknown as {
      isEnabled: boolean;
      handleProcessingError(i: HTMLImageElement, e: unknown): void;
      retryAttempts: Map<HTMLImageElement, number>;
    };
    internals.isEnabled = true;
    internals.handleProcessingError(img, new Error('boom'));
    expect(internals.retryAttempts.get(img)).toBe(1);
    manager.clearQueue();
  });

  it('lets work through when the background gives no answer', async () => {
    sendMessage.mockImplementation((_message, callback) => callback(undefined));
    const manager = new AutoTranslateManager();
    const internals = manager as unknown as { processImage(i: HTMLImageElement): Promise<void> };
    await expect(internals.processImage(img)).resolves.toBeUndefined();
  });
});
