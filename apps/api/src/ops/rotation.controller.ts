import { Controller, Get, UseGuards } from '@nestjs/common';
import { AuthGuard } from '../auth/auth.guard.js';
import { AllowPrincipals, RequireServerAdmin } from '../auth/decorators.js';
import { RotationService } from './rotation.service.js';

/** Server-wide: the manifest key belongs to the instance, not to any one Product. */
@Controller('admin/rotation')
@UseGuards(AuthGuard)
@AllowPrincipals('user')
@RequireServerAdmin()
export class RotationController {
  constructor(private readonly service: RotationService) {}

  @Get()
  readiness() {
    return this.service.readiness();
  }

  @Get('key-sets')
  keySets() {
    return this.service.reportedKeySets();
  }
}
