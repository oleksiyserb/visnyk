import { Inject, Injectable } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import { DATABASE, type Database } from '../db/client.js';
import { artifacts, products, releases } from '../db/schema/index.js';
import { STORAGE, type StorageDriver } from '../storage/storage.driver.js';

/** Half-finished uploads live here and are expected to come and go. */
const INCOMING_PREFIX = 'incoming/';

export interface DanglingArtifact {
  artifactId: string;
  storageKey: string;
  product: string;
  version: string;
  target: string;
  expectedBytes: number;
  actualBytes: number | null;
  reason: 'missing' | 'wrong-size' | 'wrong-hash';
}

export interface StorageReport {
  checkedArtifacts: number;
  /** Rows pointing at bytes that are not there. A restore with any of these is broken. */
  dangling: DanglingArtifact[];
  /** Files nothing references. Harmless, but they are what a mid-backup publish leaves. */
  orphaned: { key: string; bytes: number }[];
  incomingFiles: number;
  referencedBytes: number;
  orphanedBytes: number;
  deep: boolean;
}

@Injectable()
export class StorageCheckService {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    @Inject(STORAGE) private readonly storage: StorageDriver,
  ) {}

  /**
   * Compares what the database claims against what is on disk, in both directions.
   * `deep` also re-hashes every artifact, which is the only way to catch silent
   * corruption but reads the whole store.
   */
  async run(deep = false): Promise<StorageReport> {
    const rows = await this.db
      .select({
        artifactId: artifacts.id,
        storageKey: artifacts.storageKey,
        expectedBytes: artifacts.sizeBytes,
        sha256: artifacts.sha256,
        version: releases.version,
        target: artifacts.target,
        product: products.name,
      })
      .from(artifacts)
      .innerJoin(releases, eq(releases.id, artifacts.releaseId))
      .innerJoin(products, eq(products.id, releases.productId));

    const dangling: DanglingArtifact[] = [];
    const referenced = new Set<string>();
    let referencedBytes = 0;

    for (const row of rows) {
      referenced.add(row.storageKey);
      const actualBytes = await this.storage.size(row.storageKey);

      if (actualBytes === 0 && row.expectedBytes > 0) {
        dangling.push({ ...row, actualBytes: null, reason: 'missing' });
        continue;
      }
      if (actualBytes !== row.expectedBytes) {
        dangling.push({ ...row, actualBytes, reason: 'wrong-size' });
        continue;
      }
      if (deep && (await this.storage.digest(row.storageKey)) !== row.sha256) {
        dangling.push({ ...row, actualBytes, reason: 'wrong-hash' });
        continue;
      }
      referencedBytes += actualBytes;
    }

    const orphaned: StorageReport['orphaned'] = [];
    let orphanedBytes = 0;
    let incomingFiles = 0;

    for await (const key of this.storage.list()) {
      if (key.startsWith(INCOMING_PREFIX)) {
        incomingFiles += 1;
        continue;
      }
      if (referenced.has(key)) continue;
      const bytes = await this.storage.size(key);
      orphaned.push({ key, bytes });
      orphanedBytes += bytes;
    }

    return {
      checkedArtifacts: rows.length,
      dangling,
      orphaned,
      incomingFiles,
      referencedBytes,
      orphanedBytes,
      deep,
    };
  }
}

export const isRestorable = (report: StorageReport): boolean => report.dangling.length === 0;
