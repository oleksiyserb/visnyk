import { Inject, Injectable, Logger } from '@nestjs/common';
import { createTransport, type Transporter } from 'nodemailer';
import { CONFIG, type Config } from '../config.js';

export interface Message {
  to: string[];
  subject: string;
  text: string;
}

/**
 * Mail is optional. With no SMTP configured the server runs exactly as before and says
 * so once at startup — a deployment that never wanted email should not be nagged, and one
 * that did should not discover the silence weeks later.
 */
@Injectable()
export class Mailer {
  private readonly logger = new Logger('Mailer');
  private readonly transport: Transporter | null;

  constructor(@Inject(CONFIG) private readonly config: Config) {
    this.transport = config.VISNYK_SMTP_URL
      ? createTransport(config.VISNYK_SMTP_URL, { from: config.VISNYK_MAIL_FROM })
      : null;

    if (!this.transport) {
      this.logger.log('VISNYK_SMTP_URL is unset; access requests will not be emailed');
    }
  }

  get enabled(): boolean {
    return this.transport !== null;
  }

  /** Returns false rather than throwing: a failed notification must not fail its caller. */
  async send(message: Message): Promise<boolean> {
    if (!this.transport || message.to.length === 0) return false;

    try {
      await this.transport.sendMail({
        from: this.config.VISNYK_MAIL_FROM,
        to: message.to.join(', '),
        subject: message.subject,
        text: message.text,
      });
      return true;
    } catch (error) {
      this.logger.error(`could not send "${message.subject}": ${String(error)}`);
      return false;
    }
  }

  /** Proves the settings work without waiting for somebody to request access. */
  async verify(): Promise<{ ok: boolean; detail: string }> {
    if (!this.transport) return { ok: false, detail: 'VISNYK_SMTP_URL is not set' };
    try {
      await this.transport.verify();
      return { ok: true, detail: 'the server accepted the connection' };
    } catch (error) {
      return { ok: false, detail: error instanceof Error ? error.message : String(error) };
    }
  }
}
