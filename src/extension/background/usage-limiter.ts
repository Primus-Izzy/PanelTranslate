import { RateLimitSettings, LIMIT_REACHED_CODE } from '@core/types';

const MINUTE_MS = 60_000;

export type LimitKind = 'daily' | 'minute';

export interface LimitCheck {
  allowed: boolean;
  kind?: LimitKind;
  limit?: number;
  /** Message for the error notice when not allowed. */
  message?: string;
  /** How long until the limit can pass again, when that is knowable. */
  retryAfterMs?: number;
}

/** Thrown before a provider call when the daily or per-minute limit is reached. Never retried. */
export class LimitReachedError extends Error {
  readonly code = LIMIT_REACHED_CODE;

  constructor(
    message: string,
    readonly kind: LimitKind,
    readonly limit: number,
    readonly retryAfterMs: number
  ) {
    super(message);
    this.name = 'LimitReachedError';
  }
}

/**
 * A limit of 0, empty, or anything that is not a positive number means "no limit".
 * The defaults (100 a day, 10 a minute) are applied when settings are created,
 * not here.
 */
export function normalizeLimit(value: unknown): number {
  const n = Math.floor(Number(value));
  return Number.isFinite(n) && n > 0 ? n : 0;
}

/** Milliseconds from now until the usage_<yyyy-mm-dd> counter (UTC date) rolls over. */
function msUntilNextUtcDay(now: number): number {
  const d = new Date(now);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1) - now;
}

/**
 * Enforces Settings > Usage Limits before each provider call.
 *
 * Daily: compares the persisted daily counter (the one the popup bar shows)
 * plus calls still in flight, since the counter only moves once a translation
 * finishes. Per minute: sliding window of the last 60 seconds of provider
 * calls, kept in memory (a restarted worker starts with an empty window).
 */
export class UsageLimiter {
  private callTimes: number[] = [];
  private inFlight = 0;

  constructor(private readonly now: () => number = Date.now) {}

  /** Look without consuming anything. */
  check(limits: Partial<RateLimitSettings> | undefined, dailyUsed: number): LimitCheck {
    const now = this.now();
    const daily = normalizeLimit(limits?.dailyLimit);
    const perMinute = normalizeLimit(limits?.requestsPerMinute);

    if (daily > 0 && dailyUsed + this.inFlight >= daily) {
      return {
        allowed: false,
        kind: 'daily',
        limit: daily,
        message: `Daily limit of ${daily} images reached. Change it in Settings > Usage Limits.`,
        retryAfterMs: msUntilNextUtcDay(now),
      };
    }

    if (perMinute > 0) {
      this.callTimes = this.callTimes.filter((t) => now - t < MINUTE_MS);
      if (this.callTimes.length >= perMinute) {
        const retryAfterMs = Math.max(0, this.callTimes[0] + MINUTE_MS - now);
        const seconds = Math.ceil(retryAfterMs / 1000);
        return {
          allowed: false,
          kind: 'minute',
          limit: perMinute,
          message: `Limit of ${perMinute} requests per minute reached. Try again in ${seconds} second${seconds === 1 ? '' : 's'}, or change it in Settings > Usage Limits.`,
          retryAfterMs,
        };
      }
    }

    return { allowed: true };
  }

  /**
   * Claim one provider call, or throw LimitReachedError. Call release() once the
   * translation has finished and the daily counter has been updated.
   */
  acquire(
    limits: Partial<RateLimitSettings> | undefined,
    dailyUsed: number
  ): { release: () => void } {
    const result = this.check(limits, dailyUsed);
    if (!result.allowed) {
      throw new LimitReachedError(
        result.message ?? 'Usage limit reached.',
        result.kind ?? 'daily',
        result.limit ?? 0,
        result.retryAfterMs ?? 0
      );
    }

    this.callTimes.push(this.now());
    this.inFlight += 1;
    let released = false;
    return {
      release: () => {
        if (!released) {
          released = true;
          this.inFlight -= 1;
        }
      },
    };
  }
}
