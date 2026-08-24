import type { Provider } from '@nestjs/common';
import { CONFIG, type Config } from '../config.js';
import { S3Storage } from './s3.driver.js';
import { StagedStorage } from './staged.driver.js';
import { FilesystemStorage, STORAGE, type StorageDriver } from './storage.driver.js';

/**
 * One place decides which driver is in use, so no module has to know. Without an S3
 * endpoint configured the server behaves exactly as it always has. See ADR-0014.
 */
export const storageProvider: Provider = {
  provide: STORAGE,
  inject: [CONFIG],
  useFactory: (config: Config): StorageDriver => {
    const filesystem = new FilesystemStorage(config);
    if (!config.VISNYK_S3_ENDPOINT) return filesystem;

    const s3 = new S3Storage({
      endpoint: config.VISNYK_S3_ENDPOINT,
      // Config refuses an endpoint without these, so they are set by the time we are here.
      bucket: config.VISNYK_S3_BUCKET!,
      region: config.VISNYK_S3_REGION,
      accessKeyId: config.VISNYK_S3_ACCESS_KEY_ID!,
      secretAccessKey: config.VISNYK_S3_SECRET_ACCESS_KEY!,
    });

    return new StagedStorage(filesystem, s3, config.VISNYK_STORAGE_DIR);
  },
};

/** Whether downloads should be redirected to object storage rather than served here. */
export const isRemote = (storage: StorageDriver): storage is StagedStorage =>
  storage instanceof StagedStorage;
