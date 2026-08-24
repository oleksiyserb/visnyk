import { Module } from '@nestjs/common';
import { AuditModule } from './audit/audit.module.js';
import { AuthModule } from './auth/auth.module.js';
import { DatabaseModule } from './db/client.js';
import { DevicesModule } from './devices/devices.module.js';
import { EnrollmentsModule } from './enrollments/enrollments.module.js';
import { HealthController } from './health/health.controller.js';
import { ManifestModule } from './manifest/manifest.module.js';
import { NotificationsModule } from './notifications/notifications.module.js';
import { OpsModule } from './ops/ops.module.js';
import { ProductsModule } from './products/products.module.js';
import { ReleasesModule } from './releases/releases.module.js';
import { StatsModule } from './stats/stats.module.js';
import { UsersModule } from './users/users.module.js';

@Module({
  imports: [
    DatabaseModule,
    AuditModule,
    AuthModule,
    ProductsModule,
    ReleasesModule,
    EnrollmentsModule,
    DevicesModule,
    UsersModule,
    OpsModule,
    StatsModule,
    NotificationsModule,
    ManifestModule,
  ],
  controllers: [HealthController],
})
export class AppModule {}
