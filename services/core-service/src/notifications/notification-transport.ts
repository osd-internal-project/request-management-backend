import { Injectable, Logger } from '@nestjs/common';
import { createTransport, type Transporter } from 'nodemailer';

export interface OutboundMessage {
  readonly to: string;
  readonly subject: string;
  readonly body: string;
}

/**
 * How a notification leaves this system (D-34).
 *
 * An interface rather than a direct SMTP call, because the full notification
 * service is a later sprint and must be able to replace this without Request
 * or Approval noticing.
 */
export abstract class NotificationTransport {
  abstract readonly channel: 'email';
  /** False for the stand-in: the delivery log then records `failed`, not `sent`. */
  abstract readonly isConfigured: boolean;
  abstract send(message: OutboundMessage): Promise<void>;
}

export interface SmtpSettings {
  readonly host?: string;
  readonly port: number;
  readonly secure: boolean;
  readonly user?: string;
  readonly pass?: string;
  readonly from?: string;
}

/** Real delivery through the company mail server (SMTP_* env). Rejects when the server does. */
export class SmtpEmailTransport extends NotificationTransport {
  readonly channel = 'email' as const;
  readonly isConfigured = true;

  constructor(
    private readonly from: string,
    private readonly transporter: Transporter,
  ) {
    super();
  }

  /** Names of the env values still needed once SMTP_HOST is set. */
  static missingSettings(settings: SmtpSettings | undefined): string[] {
    const missing: string[] = [];
    if (!settings?.from) missing.push('SMTP_FROM');
    if (!Number.isInteger(settings?.port)) missing.push('SMTP_PORT');
    if (Boolean(settings?.user) !== Boolean(settings?.pass)) {
      missing.push(settings?.user ? 'SMTP_PASS' : 'SMTP_USER');
    }
    return missing;
  }

  static fromSettings(settings: SmtpSettings): SmtpEmailTransport {
    return new SmtpEmailTransport(
      settings.from ?? '',
      createTransport({
        host: settings.host,
        port: settings.port,
        secure: settings.secure,
        ...(settings.user
          ? { auth: { user: settings.user, pass: settings.pass } }
          : {}),
        // A send runs inside the action that raised it: a dead server must not hang it.
        connectionTimeout: 10_000,
        greetingTimeout: 10_000,
        socketTimeout: 20_000,
      }),
    );
  }

  async send(message: OutboundMessage): Promise<void> {
    await this.transporter.sendMail({
      from: this.from,
      to: message.to,
      subject: message.subject,
      text: message.body,
    });
  }
}

/**
 * The stand-in used while SMTP_HOST is unset (local, tests).
 *
 * It logs and reports success, so the delivery log records an attempt and the
 * rest of SUP-03 is testable. **Nothing is actually delivered.** This is
 * deliberately visible in the logs rather than silent: a notification system
 * that quietly drops mail is worse than one that obviously does not have a
 * mail server yet.
 */
@Injectable()
export class LoggingEmailTransport extends NotificationTransport {
  readonly channel = 'email' as const;
  private readonly logger = new Logger(LoggingEmailTransport.name);

  readonly isConfigured = false;

  send(message: OutboundMessage): Promise<void> {
    this.logger.warn(
      `email NOT SENT (SMTP_HOST is not set): ` +
        `to=${message.to} subject="${message.subject}"`,
    );
    return Promise.resolve();
  }
}
