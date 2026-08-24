import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { DownloadTally } from '../storage/download-tally.service.js';
import { DownloadController } from '../storage/download.controller.js';
import { storageProvider } from '../storage/storage.provider.js';
import { ManifestController } from './manifest.controller.js';
import { ManifestService } from './manifest.service.js';

@Module({
  imports: [AuthModule],
  controllers: [ManifestController, DownloadController],
  providers: [ManifestService, DownloadTally, storageProvider],
  exports: [ManifestService],
})
export class ManifestModule {}
