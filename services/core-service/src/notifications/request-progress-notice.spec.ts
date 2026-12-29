import { categoryOf } from './notification-categories';
import { NOTIFICATION_RULES } from './notification-rules';
import { templateOf } from './notification-templates';
import {
  NotificationsService,
  type RequestProgress,
} from './notifications.service';

const REQUESTER = 'user-requester';
const RECEIVER = 'user-receiver';
const WORKER = 'user-worker';

function harness(overrides: Record<string, unknown> = {}) {
  const created: { userId: string; eventType: string; body: string }[] = [];
  const emailLookups: string[] = [];
  const service = new NotificationsService(
    {
      request: {
        findUnique: jest.fn(() =>
          Promise.resolve({
            companyId: 'company-osd',
            requestNo: 'OSD-IT-0001',
            status: 'in_progress',
            requesterId: REQUESTER,
            receiverUserId: RECEIVER,
            assigneeUserId: WORKER,
            receiverOrgUnitId: 'team-it',
            holdUntil: null,
            requestType: { name: 'ขอใช้ระบบ' },
            ...overrides,
          }),
        ),
      },
      orgUnit: {
        findUnique: jest.fn(() => Promise.resolve({ managerUserId: 'head' })),
      },
      notificationTemplate: {
        findUnique: jest.fn(() => Promise.resolve(null)),
      },
      notificationPreference: {
        findUnique: jest.fn(() => Promise.resolve(null)),
      },
      notificationEmailSetting: {
        findMany: jest.fn(
          (args: { where: { eventType: { in: string[] } } }) => {
            emailLookups.push(...args.where.eventType.in);
            return Promise.resolve([]);
          },
        ),
      },
      notification: {
        create: jest.fn(({ data }: { data: (typeof created)[number] }) => {
          created.push(data);
          return Promise.resolve({ id: 'n-1' });
        }),
      },
      notificationDeliveryLog: { create: jest.fn(() => Promise.resolve({})) },
    } as never,
    { isConfigured: true, send: jest.fn() } as never,
  );
  const tell = async (
    progress: RequestProgress,
    actorId: string | null,
    text?: string,
  ) => {
    await service.requestProgress(
      'req-1',
      progress,
      actorId === null ? null : { userId: actorId, displayName: 'สมชาย' },
      text,
    );
    return created.map(({ userId }) => userId);
  };
  return { tell, created, emailLookups };
}

describe('ข้อ 14: the other side hears what happened to a request', () => {
  it.each<[RequestProgress, string | null, string[]]>([
    ['received', WORKER, [REQUESTER]],
    ['held', WORKER, [REQUESTER]],
    ['resumed', WORKER, [REQUESTER]],
    ['commented', REQUESTER, [WORKER]],
    ['commented', WORKER, [REQUESTER]],
    // Somebody on neither side (an approver, a head): both hear.
    ['commented', 'user-approver', [REQUESTER, WORKER]],
    ['closed', REQUESTER, [WORKER]],
    ['auto_closed', null, [REQUESTER, WORKER]],
  ])('%s by %s goes to %j', async (progress, actor, to) => {
    await expect(harness().tell(progress, actor)).resolves.toEqual(to);
  });

  it('never tells the person who acted, holder and requester alike', async () => {
    const self = { assigneeUserId: REQUESTER };
    for (const progress of ['held', 'commented', 'closed'] as const) {
      await expect(harness(self).tell(progress, REQUESTER)).resolves.toEqual(
        [],
      );
    }
  });

  it('a comment on a request in a team’s queue reaches the team’s head', async () => {
    const queued = harness({ assigneeUserId: null, receiverUserId: null });
    await expect(queued.tell('commented', REQUESTER)).resolves.toEqual([
      'head',
    ]);
  });

  it('a comment on a draft tells nobody', async () => {
    await expect(
      harness({ status: 'draft' }).tell('commented', REQUESTER),
    ).resolves.toEqual([]);
  });

  it('says why it is parked and until when', async () => {
    const run = harness({ holdUntil: new Date('2027-01-05T00:00:00Z') });
    await run.tell('held', WORKER, 'รอ vendor');

    expect(run.created[0].body).toBe(
      'สมชาย พักงานนี้ไว้ (เหตุผล: รอ vendor) · วันติดตาม 5/1/2570',
    );
  });

  it('says nothing of a date a hold does not have', async () => {
    const run = harness();
    await run.tell('held', WORKER, 'รอ vendor');

    expect(run.created[0].body).toBe('สมชาย พักงานนี้ไว้ (เหตุผล: รอ vendor)');
  });

  it('quotes a long comment short', async () => {
    const run = harness();
    await run.tell('commented', WORKER, 'ก'.repeat(500));

    expect(run.created[0].body).toBe(`สมชาย: ${'ก'.repeat(200)}…`);
  });

  it('is in the app, and by email only once an admin switches it on', async () => {
    const run = harness();
    await run.tell('received', WORKER);

    expect(run.created).toHaveLength(1);
    expect(run.emailLookups).toEqual(['request.received_notice']);
  });
});

describe('the reminder rules of 28 ธ.ค. 2569', () => {
  const rules = NOTIFICATION_RULES.filter((rule) => rule.module === 'request');

  it('are on the rules screen, each with its wording on the templates screen', () => {
    expect(rules.map((rule) => rule.code)).toEqual([
      'request.unreceived',
      'request.handover',
      'request.hold',
      'request.returned',
      'request.confirm',
    ]);
    for (const eventType of rules.flatMap((rule) => rule.eventTypes))
      expect(templateOf(eventType)).toBeDefined();
  });

  it('work standing still is never held for the daily digest', () => {
    expect(categoryOf('request.receive_overdue')).toBe('sla');
    expect(categoryOf('request.handover_overdue')).toBe('sla');
    expect(categoryOf('request.hold_due')).toBe('sla');
    expect(categoryOf('request.hold_overdue')).toBe('sla');
    expect(categoryOf('request.returned_reminder')).toBe('my_requests');
    expect(categoryOf('request.commented_notice')).toBe('my_requests');
  });
});
