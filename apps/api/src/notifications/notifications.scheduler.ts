import { Injectable, Logger } from '@nestjs/common';
import { Interval } from '@nestjs/schedule';
import { AccessRequestsService } from './access-requests.service.js';

/**
 * A sweep rather than a per-request send. Requests that arrive within the same minute
 * become one message, and a restart mid-burst loses nothing because what has been
 * announced is recorded in the database, not in a timer.
 */
const SWEEP_MS = 60_000;

@Injectable()
export class NotificationsScheduler {
  private readonly logger = new Logger('Notifications');
  private running = false;

  constructor(private readonly accessRequests: AccessRequestsService) {}

  @Interval(SWEEP_MS)
  async sweep(): Promise<void> {
    // A slow mail server must not start a second sweep on top of the first.
    if (this.running) return;
    this.running = true;
    try {
      const result = await this.accessRequests.notify();
      if (result.requests > 0) {
        this.logger.log(`announced ${result.requests} access request(s) across ${result.products} product(s)`);
      }
    } catch (error) {
      this.logger.error(`sweep failed: ${String(error)}`);
    } finally {
      this.running = false;
    }
  }
}
