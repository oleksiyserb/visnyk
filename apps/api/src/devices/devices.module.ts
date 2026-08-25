import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { LockoutService } from '../common/lockout.js';
import { DevicePublicController } from './device-public.controller.js';
import { DevicesController } from './devices.controller.js';
import { DevicesService } from './devices.service.js';

@Module({
  imports: [AuthModule],
  controllers: [DevicesController, DevicePublicController],
  providers: [DevicesService, LockoutService],
  exports: [DevicesService],
})
export class DevicesModule {}
