import { Inject, Injectable, Logger } from '@nestjs/common';
import { eq, sql } from 'drizzle-orm';
import { DATABASE, type Database } from '../db/client.js';
import { artifactDownloadsDaily, artifacts } from '../db/schema/index.js';

@Injectable()
export class DownloadTally {
  private readonly logger = new Logger('Downloads');

  constructor(@Inject(DATABASE) private readonly db: Database) {}

  /**
   * Counts the request, not the bytes: with X-Accel-Redirect the application hands the
   * transfer to nginx and never learns whether it finished, so a completed download is
   * not knowable here. Both tallies move together or neither does.
   */
  async record(artifactId: string): Promise<void> {
    try {
      await this.db.transaction(async (tx) => {
        await tx
          .update(artifacts)
          .set({ downloadCount: sql`${artifacts.downloadCount} + 1` })
          .where(eq(artifacts.id, artifactId));
        await tx
          .insert(artifactDownloadsDaily)
          .values({ artifactId, day: sql`current_date`, count: 1 })
          .onConflictDoUpdate({
            target: [artifactDownloadsDaily.artifactId, artifactDownloadsDaily.day],
            set: { count: sql`${artifactDownloadsDaily.count} + 1` },
          });
      });
    } catch (error) {
      // A tally that fails must never fail the download it was only observing.
      this.logger.warn(`could not count a download of ${artifactId}: ${String(error)}`);
    }
  }
}
