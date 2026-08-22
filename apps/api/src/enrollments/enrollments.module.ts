import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { EnrollmentPublicController } from './enrollment-public.controller.js';
import { EnrollmentPublicService } from './enrollment-public.service.js';
import { EnrollmentsController } from './enrollments.controller.js';
import { EnrollmentsService } from './enrollments.service.js';

@Module({
  imports: [AuthModule],
  controllers: [EnrollmentsController, EnrollmentPublicController],
  providers: [EnrollmentsService, EnrollmentPublicService],
  exports: [EnrollmentsService, EnrollmentPublicService],
})
export class EnrollmentsModule {}
