import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { storageProvider } from '../storage/storage.provider.js';
import { ArtifactDownloadController } from './artifact-download.controller.js';
import { PublishController } from './publish.controller.js';
import { PublishService } from './publish.service.js';
import { ReleasesController } from './releases.controller.js';
import { ReleasesService } from './releases.service.js';

@Module({
  imports: [AuthModule],
  controllers: [ReleasesController, PublishController, ArtifactDownloadController],
  providers: [ReleasesService, PublishService, storageProvider],
  exports: [ReleasesService, PublishService],
})
export class ReleasesModule {}
