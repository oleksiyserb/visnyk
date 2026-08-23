import { Controller, Get, HttpCode, Inject, Post, UseGuards } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import { AuthGuard } from '../auth/auth.guard.js';
import { AllowPrincipals, CurrentPrincipal, RequireServerAdmin } from '../auth/decorators.js';
import type { UserPrincipal } from '../auth/principal.js';
import { DATABASE, type Database } from '../db/client.js';
import { users } from '../db/schema/index.js';
import { AccessRequestsService } from './access-requests.service.js';
import { Mailer } from './mailer.js';

@Controller('admin/notifications')
@UseGuards(AuthGuard)
@AllowPrincipals('user')
@RequireServerAdmin()
export class NotificationsController {
  constructor(
    private readonly mailer: Mailer,
    private readonly accessRequests: AccessRequestsService,
    @Inject(DATABASE) private readonly db: Database,
  ) {}

  @Get()
  async status() {
    const pending = await this.accessRequests.pending();
    return {
      enabled: this.mailer.enabled,
      productsWaiting: pending.length,
      requestsWaiting: pending.reduce((total, batch) => total + batch.requests.length, 0),
      productsWithNobodyToTell: pending.filter((b) => b.recipients.length === 0).length,
    };
  }

  /** Proves the SMTP settings work without waiting for somebody to ask for access. */
  @Post('test')
  @HttpCode(200)
  async test(@CurrentPrincipal() principal: UserPrincipal) {
    const connection = await this.mailer.verify();
    if (!connection.ok) return { ...connection, sent: false, to: null };

    // The login is not an address. Send to the address the account actually carries.
    const [row] = await this.db
      .select({ email: users.email })
      .from(users)
      .where(eq(users.id, principal.userId))
      .limit(1);

    if (!row?.email) {
      return {
        ok: false,
        detail: 'your account has no email address, so there is nowhere to send it',
        sent: false,
        to: null,
      };
    }

    const sent = await this.mailer.send({
      to: [row.email],
      subject: 'Visnyk test message',
      text: 'If this arrived, access requests will reach you too.',
    });
    return { ...connection, sent, to: row.email };
  }
}
