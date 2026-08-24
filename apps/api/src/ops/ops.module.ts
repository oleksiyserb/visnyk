import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { storageProvider } from '../storage/storage.provider.js';
import { RotationController } from './rotation.controller.js';
import { RotationService } from './rotation.service.js';
import { StorageCheckService } from './storage-check.service.js';

@Module({
  imports: [AuthModule],
  controllers: [RotationController],
  providers: [RotationService, StorageCheckService, storageProvider],
  exports: [RotationService, StorageCheckService],
})
export class OpsModule {}
