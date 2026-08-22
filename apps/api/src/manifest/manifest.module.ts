import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { DownloadController } from '../storage/download.controller.js';
import { ManifestController } from './manifest.controller.js';
import { ManifestService } from './manifest.service.js';

@Module({
  imports: [AuthModule],
  controllers: [ManifestController, DownloadController],
  providers: [ManifestService],
  exports: [ManifestService],
})
export class ManifestModule {}
