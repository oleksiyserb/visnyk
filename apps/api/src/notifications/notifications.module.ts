import { Module } from '@nestjs/common';
import { ScheduleModule } from '@nestjs/schedule';
import { AuthModule } from '../auth/auth.module.js';
import { AccessRequestsService } from './access-requests.service.js';
import { Mailer } from './mailer.js';
import { NotificationsController } from './notifications.controller.js';
import { NotificationsScheduler } from './notifications.scheduler.js';

@Module({
  imports: [ScheduleModule.forRoot(), AuthModule],
  controllers: [NotificationsController],
  providers: [Mailer, AccessRequestsService, NotificationsScheduler],
  exports: [Mailer, AccessRequestsService],
})
export class NotificationsModule {}
