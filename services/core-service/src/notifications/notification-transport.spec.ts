import { createTransport } from 'nodemailer';
import { NotificationsService } from './notifications.service';
import {
  DEFAULT_SMTP_HELO,
  DEFAULT_SMTP_TLS_SERVERNAME,
  LoggingEmailTransport,
  SmtpEmailTransport,
} from './notification-transport';

describe('SUP-03 SmtpEmailTransport', () => {
  it('hands the mail server the sender, recipient, subject and plain body', async () => {
    const transporter = createTransport({ jsonTransport: true });
    const sendMail = jest.spyOn(transporter, 'sendMail');
    const transport = new SmtpEmailTransport('ctd@example.com', transporter);

    await transport.send({
      to: 'a@example.com',
      subject: 'คำขอรออนุมัติ',
      body: 'OSD-IT-0012',
    });

    expect(sendMail).toHaveBeenCalledWith({
      from: 'ctd@example.com',
      to: 'a@example.com',
      subject: 'คำขอรออนุมัติ',
      text: 'OSD-IT-0012',
    });
  });

  it('rejects when the mail server refuses, so the caller can record it', async () => {
    const transporter = createTransport({ jsonTransport: true });
    jest
      .spyOn(transporter, 'sendMail')
      .mockRejectedValue(new Error('550 mailbox unavailable'));
    const transport = new SmtpEmailTransport('ctd@example.com', transporter);

    await expect(
      transport.send({ to: 'a@example.com', subject: 's', body: 'b' }),
    ).rejects.toThrow('550 mailbox unavailable');
  });

  /** What `fromSettings` handed nodemailer. */
  function optionsOf(transport: SmtpEmailTransport) {
    const transporter = Reflect.get(transport, 'transporter') as {
      options: Record<string, unknown>;
    };
    return transporter.options;
  }

  it('a host given as an IP: the certificate is checked against SMTP_TLS_SERVERNAME, and EHLO says SMTP_HELO', () => {
    const transport = SmtpEmailTransport.fromSettings({
      host: '203.0.113.10',
      port: 25,
      secure: false,
      from: 'f@x.co',
      tlsServername: 'relay.example.com',
      helo: 'example.com',
    });

    expect(optionsOf(transport)).toMatchObject({
      host: '203.0.113.10',
      tls: { servername: 'relay.example.com' },
      name: 'example.com',
    });
  });

  it('a host given as an IP with neither set (an empty value is unset): OSD’s defaults apply', () => {
    const options = optionsOf(
      SmtpEmailTransport.fromSettings({
        host: '203.0.113.10',
        port: 25,
        secure: false,
        from: 'f@x.co',
        tlsServername: '',
        helo: '',
      }),
    );

    expect(options).toMatchObject({
      tls: { servername: DEFAULT_SMTP_TLS_SERVERNAME },
      name: DEFAULT_SMTP_HELO,
    });
  });

  it('a host given by name is verified as itself: no certificate name is forced on it', () => {
    const options = optionsOf(
      SmtpEmailTransport.fromSettings({
        host: 'smtp.example.com',
        port: 587,
        secure: false,
        from: 'f@x.co',
      }),
    );

    expect(options).not.toHaveProperty('tls');
    expect(options).toMatchObject({ name: DEFAULT_SMTP_HELO });
  });

  it.each([
    [{ host: 'smtp', port: 587, secure: false }, ['SMTP_FROM']],
    [
      { host: 'smtp', port: 587, secure: false, from: 'f@x.co', user: 'u' },
      ['SMTP_PASS'],
    ],
    [
      { host: 'smtp', port: 587, secure: false, from: 'f@x.co', pass: 'p' },
      ['SMTP_USER'],
    ],
    [{ host: 'smtp', port: NaN, secure: false, from: 'f@x.co' }, ['SMTP_PORT']],
    [{ host: 'smtp', port: 25, secure: false, from: 'f@x.co' }, []],
  ])('names what is missing from %j', (settings, missing) => {
    expect(SmtpEmailTransport.missingSettings(settings)).toEqual(missing);
  });
});

describe('SUP-03 NotificationsService.deliverEmail records what really happened', () => {
  function harness(email: {
    isConfigured: boolean;
    send: jest.Mock<Promise<void>, []>;
  }) {
    const logs: Record<string, unknown>[] = [];
    const prisma = {
      user: {
        findUnique: jest.fn(() => Promise.resolve({ email: 'a@example.com' })),
      },
      company: {
        findUnique: jest.fn(() =>
          Promise.resolve({ name: 'OSD', crmConfig: null }),
        ),
      },
      notificationDeliveryLog: {
        create: jest.fn((args: { data: Record<string, unknown> }) => {
          logs.push(args.data);
          return Promise.resolve({});
        }),
      },
    };
    const service = new NotificationsService(prisma as never, email as never);
    const entry = { userId: 'u-1', companyId: 'osd', title: 't', body: 'b' };
    return { deliver: () => service.deliverEmail('n-1', entry), logs };
  }

  it('sent: the server accepted it', async () => {
    const { deliver, logs } = harness({
      isConfigured: true,
      send: jest.fn(() => Promise.resolve()),
    });

    await deliver();

    expect(logs).toEqual([
      expect.objectContaining({
        channel: 'email',
        target: 'a@example.com',
        status: 'sent',
        error: null,
        sentAt: expect.any(Date) as Date,
      }),
    ]);
  });

  it('failed with the server’s own words when it refuses — and the caller is not failed', async () => {
    const { deliver, logs } = harness({
      isConfigured: true,
      send: jest.fn(() => Promise.reject(new Error('535 auth failed'))),
    });

    await expect(deliver()).resolves.toBeUndefined();

    expect(logs).toEqual([
      expect.objectContaining({
        status: 'failed',
        error: '535 auth failed',
        sentAt: null,
      }),
    ]);
  });

  it('failed while no mail server is set: the stand-in never counts as sent', async () => {
    const standIn = new LoggingEmailTransport();
    const { deliver, logs } = harness({
      isConfigured: standIn.isConfigured,
      send: jest.fn(() => standIn.send({ to: 'a', subject: 's', body: 'b' })),
    });

    await deliver();

    expect(logs[0]).toMatchObject({ status: 'failed', sentAt: null });
    expect(logs[0].error).toContain('SMTP_HOST');
  });
});
