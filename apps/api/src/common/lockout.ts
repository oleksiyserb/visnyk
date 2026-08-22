import { Injectable } from '@nestjs/common';

const BASE_DELAY_MS = 1_000;
const MAX_DELAY_MS = 15 * 60_000;
const FREE_ATTEMPTS = 3;
const FORGET_AFTER_MS = 60 * 60_000;

interface Attempts {
  count: number;
  blockedUntil: number;
  lastSeen: number;
}

/**
 * In-process, which is sufficient because Visnyk runs as a single instance (ADR-0001)
 * and nginx enforces its own per-IP limit in front. A restart clears the counters; an
 * attacker cannot cause one.
 */
@Injectable()
export class LockoutService {
  private readonly attempts = new Map<string, Attempts>();

  /** Milliseconds the caller must wait, or 0 if they may proceed. */
  retryAfter(key: string, now = Date.now()): number {
    this.sweep(now);
    const entry = this.attempts.get(key);
    if (!entry) return 0;
    return entry.blockedUntil > now ? entry.blockedUntil - now : 0;
  }

  recordFailure(key: string, now = Date.now()): void {
    const entry = this.attempts.get(key) ?? { count: 0, blockedUntil: 0, lastSeen: now };
    entry.count += 1;
    entry.lastSeen = now;
    if (entry.count > FREE_ATTEMPTS) {
      const delay = Math.min(BASE_DELAY_MS * 2 ** (entry.count - FREE_ATTEMPTS - 1), MAX_DELAY_MS);
      entry.blockedUntil = now + delay;
    }
    this.attempts.set(key, entry);
  }

  recordSuccess(key: string): void {
    this.attempts.delete(key);
  }

  private sweep(now: number): void {
    for (const [key, entry] of this.attempts) {
      if (now - entry.lastSeen > FORGET_AFTER_MS) this.attempts.delete(key);
    }
  }
}
