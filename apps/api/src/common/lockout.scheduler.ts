import { Injectable, Logger } from '@nestjs/common';
import { Interval } from '@nestjs/schedule';
import { LockoutService } from './lockout.js';

/**
 * Housekeeping only. A stale row blocks nobody — `retryAfter` reads `blockedUntil`, which
 * is long past — so this exists to stop the table growing, not to keep it correct.
 */
const SWEEP_MS = 60 * 60_000;

@Injectable()
export class LockoutScheduler {
  private readonly logger = new Logger('Lockout');

  constructor(private readonly lockout: LockoutService) {}

  @Interval(SWEEP_MS)
  async sweep(): Promise<void> {
    try {
      const removed = await this.lockout.forgetOld();
      if (removed > 0) this.logger.log(`forgot ${removed} stale login attempt counter(s)`);
    } catch (error) {
      this.logger.error(`sweep failed: ${String(error)}`);
    }
  }
}
