import type { Principal } from '@request-management/share';
import { NotificationEmailSwitchService } from './notification-email-switch.service';
import { NOTIFICATION_TEMPLATES } from './notification-templates';

const OSD = 'company-osd';
const admin = {
  userId: 'admin',
  activeCompanyId: OSD,
  companies: [{ id: OSD, name: 'OSD', docPrefix: 'OSD', isPrimary: true }],
  permissions: ['admin.notification.manage'],
} as unknown as Principal;

/** An in-memory `notification_email_settings` for one company. */
function harness(initiallyOn: string[] = [], smtpConfigured = true) {
  const rows = new Map(initiallyOn.map((eventType) => [eventType, true]));
  const audits: Record<string, unknown>[] = [];
  const prisma = {
    notificationEmailSetting: {
      findMany: jest.fn(() =>
        Promise.resolve(
          [...rows]
            .filter(([, enabled]) => enabled)
            .map(([eventType]) => ({ eventType })),
        ),
      ),
      findUnique: jest.fn(
        (args: { where: { companyId_eventType: { eventType: string } } }) => {
          const { eventType } = args.where.companyId_eventType;
          return Promise.resolve(
            rows.has(eventType) ? { enabled: rows.get(eventType) } : null,
          );
        },
      ),
      upsert: jest.fn(
        (args: { create: { eventType: string; enabled: boolean } }) => {
          rows.set(args.create.eventType, args.create.enabled);
          return Promise.resolve({});
        },
      ),
      count: jest.fn(() =>
        Promise.resolve([...rows.values()].filter(Boolean).length),
      ),
      deleteMany: jest.fn(() => {
        rows.clear();
        return Promise.resolve({});
      }),
      createMany: jest.fn((args: { data: { eventType: string }[] }) => {
        for (const row of args.data) rows.set(row.eventType, true);
        return Promise.resolve({});
      }),
    },
  };
  const service = new NotificationEmailSwitchService(
    { execute: (fn: (client: unknown) => unknown) => fn(prisma) } as never,
    {
      record: (entry: Record<string, unknown>) => {
        audits.push(entry);
        return Promise.resolve();
      },
    } as never,
    { isConfigured: smtpConfigured } as never,
  );
  return { service, audits };
}

describe('admin email switch per notification event', () => {
  it('a company that never touched it has every event off, and the digest carries no switch', async () => {
    const view = await harness().service.view(admin);

    expect(view.enabled_event_types).toEqual([]);
    expect(view.switchable_event_types).toHaveLength(
      NOTIFICATION_TEMPLATES.length - 1,
    );
    expect(view.switchable_event_types).not.toContain('notification.digest');
  });

  it('reports that the server has no mail settings', async () => {
    const view = await harness([], false).service.view(admin);
    expect(view.delivery_available).toBe(false);
  });

  it('switching one event on turns on that event only, and audits off → on', async () => {
    const { service, audits } = harness();

    const view = await service.set('sla.warning', { enabled: true }, admin);

    expect(view.enabled_event_types).toEqual(['sla.warning']);
    expect(audits).toEqual([
      expect.objectContaining({
        eventType: 'notification.email.switched',
        companyId: OSD,
        resourceId: 'sla.warning',
        before: { enabled: false },
        after: { enabled: true },
      }),
    ]);
  });

  it('switching an event off again leaves it off', async () => {
    const { service } = harness(['sla.warning', 'sla.breached']);

    const view = await service.set('sla.warning', { enabled: false }, admin);

    expect(view.enabled_event_types).toEqual(['sla.breached']);
  });

  it('refuses an unknown event and the digest', async () => {
    const { service } = harness();
    for (const eventType of ['no.such.event', 'notification.digest']) {
      await expect(
        service.set(eventType, { enabled: true }, admin),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    }
  });

  it('all on switches every switchable event on; all off clears them', async () => {
    const { service, audits } = harness(['sla.warning']);

    const on = await service.setAll({ enabled: true }, admin);
    expect(on.enabled_event_types).toEqual(on.switchable_event_types);

    const off = await service.setAll({ enabled: false }, admin);
    expect(off.enabled_event_types).toEqual([]);
    expect(audits.map((entry) => [entry.before, entry.after])).toEqual([
      [
        { enabled_count: 1 },
        { enabled_count: on.switchable_event_types.length },
      ],
      [
        { enabled_count: on.switchable_event_types.length },
        { enabled_count: 0 },
      ],
    ]);
  });

  it('a company the admin does not belong to is refused', async () => {
    const { service } = harness();
    await expect(
      service.set('sla.warning', { enabled: true, company_id: 'other' }, admin),
    ).rejects.toBeDefined();
  });
});
