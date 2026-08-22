import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { STORAGE, FilesystemStorage } from '../storage/storage.driver.js';
import { ArtifactDownloadController } from './artifact-download.controller.js';
import { PublishController } from './publish.controller.js';
import { PublishService } from './publish.service.js';
import { ReleasesController } from './releases.controller.js';
import { ReleasesService } from './releases.service.js';

@Module({
  imports: [AuthModule],
  controllers: [ReleasesController, PublishController, ArtifactDownloadController],
  providers: [ReleasesService, PublishService, { provide: STORAGE, useClass: FilesystemStorage }],
  exports: [ReleasesService, PublishService],
})
export class ReleasesModule {}
