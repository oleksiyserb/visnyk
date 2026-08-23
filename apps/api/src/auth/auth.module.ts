import { Module } from '@nestjs/common';
import { LockoutService } from '../common/lockout.js';
import { LockoutScheduler } from '../common/lockout.scheduler.js';
import { ProductAccessService } from '../products/product-access.service.js';
import { AuthController } from './auth.controller.js';
import { AuthGuard } from './auth.guard.js';
import { AuthService } from './auth.service.js';
import { BootstrapService } from './bootstrap.service.js';
import { ProductGuard } from './product.guard.js';
import { SessionService } from './session.service.js';

@Module({
  controllers: [AuthController],
  providers: [
    AuthService,
    SessionService,
    LockoutService,
    LockoutScheduler,
    BootstrapService,
    ProductAccessService,
    AuthGuard,
    ProductGuard,
  ],
  exports: [AuthService, SessionService, ProductAccessService, AuthGuard, ProductGuard],
})
export class AuthModule {}
