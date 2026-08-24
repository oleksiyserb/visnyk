import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { OidcProvider } from '../auth/oidc/provider.js';
import { OidcService } from '../auth/oidc/oidc.service.js';
import { EnrollmentPublicController } from './enrollment-public.controller.js';
import { EnrollmentPublicService } from './enrollment-public.service.js';
import { EnrollmentsController } from './enrollments.controller.js';
import { EnrollmentsService } from './enrollments.service.js';

@Module({
  imports: [AuthModule],
  controllers: [EnrollmentsController, EnrollmentPublicController],
  providers: [EnrollmentsService, EnrollmentPublicService, OidcService, OidcProvider],
  exports: [EnrollmentsService, EnrollmentPublicService],
})
export class EnrollmentsModule {}
