import { NotificationsService } from './notifications.service';

/**
 * 17 ธ.ค. 2569 — a request that goes into a team's queue tells the team: every
 * member in the app only, the head in the app and by email/Teams as their
 * settings allow (plan §3.4).
 */

const OSD = 'company-osd';
const TEAM = 'ou-it';

function serviceWith(
  request: Record<string, unknown>,
  members: string[] = ['u-a', 'u-b', 'u-head', 'u-requester'],
) {
  const created: {
    userId: string;
    eventType: string;
    heldForDigest: boolean;
  }[] = [];
  const delivered: { channel: string; target: string }[] = [];
  const emailed: string[] = [];

  const prisma = {
    request: { findUnique: jest.fn(() => Promise.resolve(request)) },
    orgUnit: {
      findFirst: jest.fn(() =>
        Promise.resolve({ name: 'ฝ่ายไอที', managerUserId: 'u-head' }),
      ),
    },
    orgClosure: {
      findMany: jest.fn(() =>
        Promise.resolve([
          { descendantId: TEAM },
          { descendantId: 'ou-it-dev' },
        ]),
      ),
    },
    user: {
      findMany: jest.fn(() => Promise.resolve(members.map((id) => ({ id })))),
      findUnique: jest.fn(() =>
        Promise.resolve({
          displayName: 'สมชาย ใจดี',
          username: 'somchai',
          email: 'x@osd.co.th',
        }),
      ),
    },
    notificationTemplate: { findUnique: jest.fn(() => Promise.resolve(null)) },
    notificationPreference: {
      // Somebody who batches their requests notices into a daily digest.
      findUnique: jest.fn(() =>
        Promise.resolve({
          emailEnabled: true,
          teamsEnabled: true,
          categorySettings: {
            my_requests: { email: true, frequency: 'daily' },
          },
        }),
      ),
    },
    notification: {
      create: jest.fn(({ data }: { data: (typeof created)[number] }) => {
        created.push(data);
        return Promise.resolve({ id: `n-${created.length}`, ...data });
      }),
    },
    notificationDeliveryLog: {
      create: jest.fn(({ data }: { data: (typeof delivered)[number] }) => {
        delivered.push(data);
        return Promise.resolve({});
      }),
    },
    notificationEmailSetting: {
      findMany: jest.fn(
        ({ where }: { where: { eventType: { in: string[] } } }) =>
          Promise.resolve(
            where.eventType.in.map((eventType) => ({ eventType })),
          ),
      ),
    },
  };

  const service = new NotificationsService(prisma as never, {} as never, null);
  jest.spyOn(service, 'deliverEmail').mockImplementation((id: string) => {
    emailed.push(id);
    return Promise.resolve();
  });

  return { service, created, delivered, emailed, prisma };
}

const queued = {
  companyId: OSD,
  requestNo: 'OSD-IT-2612-0001',
  status: 'submitted',
  requesterId: 'u-requester',
  receiverUserId: null,
  assigneeUserId: null,
  stepHolderUserId: null,
  receiverOrgUnitId: TEAM,
  requestType: { name: 'ขอสิทธิ์ระบบ' },
};
const draftBefore = {
  status: 'draft',
  requesterId: 'u-requester',
  receiverUserId: null,
  assigneeUserId: null,
  stepHolderUserId: null,
};
const requester = { userId: 'u-requester', displayName: 'สมชาย ใจดี' };

describe('a request queued for a team tells the team', () => {
  it('tells every member in the app, never the requester', async () => {
    const { service, created } = serviceWith(queued);

    await service.requestHandedOver('req-1', draftBefore, requester, 'submit');

    const members = created.filter(
      (row) => row.eventType === 'request.team_queued',
    );
    expect(members.map((row) => row.userId).sort()).toEqual(['u-a', 'u-b']);
  });

  it('sends members nothing but the in-app notice — not held for a mailed digest', async () => {
    const { service, created, delivered, emailed } = serviceWith(queued);

    await service.requestHandedOver('req-1', draftBefore, requester, 'submit');

    const members = created
      .map((row, index) => ({ ...row, id: `n-${index + 1}` }))
      .filter((row) => row.eventType === 'request.team_queued');
    expect(members).toHaveLength(2);
    // Their own setting batches `my_requests` daily; an in-app-only notice is
    // delivered now instead, because the digest would mail it.
    expect(members.every((row) => !row.heldForDigest)).toBe(true);
    expect(
      emailed.filter((id) => members.some((row) => row.id === id)),
    ).toEqual([]);
    expect(
      delivered.filter((row) => ['u-a', 'u-b'].includes(row.target)),
    ).toEqual([
      expect.objectContaining({ channel: 'in_app' }),
      expect.objectContaining({ channel: 'in_app' }),
    ]);
  });

  it("tells the team's head through their usual channels", async () => {
    const { service, created } = serviceWith(queued);

    await service.requestHandedOver('req-1', draftBefore, requester, 'submit');

    expect(created).toContainEqual(
      expect.objectContaining({
        userId: 'u-head',
        eventType: 'request.team_queued_lead',
      }),
    );
  });

  it('says nothing to the team once somebody is named', async () => {
    const { service, created } = serviceWith({
      ...queued,
      receiverUserId: 'u-a',
    });

    await service.requestHandedOver('req-1', draftBefore, requester, 'submit');

    expect(created.map((row) => row.eventType)).not.toContain(
      'request.team_queued',
    );
  });

  it('does not repeat itself for a request that was already queued', async () => {
    const { service, created } = serviceWith(queued);

    await service.requestHandedOver(
      'req-1',
      { ...draftBefore, status: 'submitted', receiverOrgUnitId: TEAM },
      { userId: 'u-head', displayName: 'หัวหน้า' },
      'return',
    );

    expect(created.map((row) => row.eventType)).not.toContain(
      'request.team_queued',
    );
  });

  it('tells the new team when the requester moves it from another queue', async () => {
    const { service, created } = serviceWith(queued);

    await service.requestHandedOver(
      'req-1',
      { ...draftBefore, status: 'submitted', receiverOrgUnitId: 'ou-other' },
      requester,
      'change_receiver',
    );

    expect(created.map((row) => row.eventType)).toContain(
      'request.team_queued',
    );
  });
});

describe('after permission before the work is granted (v1 / no flow)', () => {
  it('tells the team when the request now waits in its queue', async () => {
    const { service, created } = serviceWith(queued);

    await service.requestQueuedIfWaiting('req-1', { userId: 'u-approver' });

    expect(created.map((row) => row.eventType)).toContain(
      'request.team_queued',
    );
  });

  it('does nothing when it went to a named receiver', async () => {
    const { service, created } = serviceWith({
      ...queued,
      receiverUserId: 'u-a',
    });

    await service.requestQueuedIfWaiting('req-1', { userId: 'u-approver' });

    expect(created).toEqual([]);
  });

  it('does nothing for an approval after the work', async () => {
    const { service, created } = serviceWith({ ...queued, status: 'approved' });

    await service.requestQueuedIfWaiting('req-1', { userId: 'u-approver' });

    expect(created).toEqual([]);
  });
});

describe('the requester sent it to somebody else (25 ธ.ค. 2569)', () => {
  const sent = {
    id: 'req-1',
    companyId: OSD,
    requestNo: 'OSD-IT-2612-0001',
    typeName: 'ขอสิทธิ์ระบบ',
  };
  const requester = { userId: 'u-requester', displayName: 'สมชาย ใจดี' };

  it('tells whoever had it, with the reason', async () => {
    const { service, created } = serviceWith(queued);

    await service.requestSentAway(sent, 'u-a', requester, 'ส่งผิดคน');

    expect(created).toHaveLength(1);
    expect(created[0]).toMatchObject({
      userId: 'u-a',
      eventType: 'request.receiver_changed_notice',
      title: 'คำขอ OSD-IT-2612-0001 · ขอสิทธิ์ระบบ เปลี่ยนผู้รับแล้ว',
      body: 'สมชาย ใจดี ส่งคำขอนี้ให้ผู้รับอื่น คุณไม่ต้องดำเนินการต่อ (เหตุผล: ส่งผิดคน)',
    });
  });

  it('never the requester themselves', async () => {
    const { service, created } = serviceWith(queued);

    await service.requestSentAway(sent, 'u-requester', requester, null);

    expect(created).toHaveLength(0);
  });
});

describe('work handed on mid-way (28 ธ.ค. 2569)', () => {
  const working = {
    ...queued,
    status: 'in_progress',
    receiverUserId: 'u-a',
    assigneeUserId: 'u-b',
  };
  const before = {
    ...draftBefore,
    status: 'in_progress',
    receiverUserId: 'u-a',
    assigneeUserId: 'u-a',
  };
  const giver = { userId: 'u-a', displayName: 'สมชาย ใจดี' };

  it.each([
    [new Date(), 'กำลังดำเนินการ · ต้องกดรับเรื่องก่อนทำต่อ'],
    [null, 'กำลังดำเนินการ'],
  ])('tells the new person to accept it first: %s', async (at, status) => {
    const { service, created } = serviceWith({ ...working, handoverAt: at });

    await service.requestHandedOver('req-1', before, giver, 'assign');

    expect(created).toEqual([
      expect.objectContaining({
        userId: 'u-b',
        eventType: 'request.handed_over',
        body: `สมชาย ใจดี โอนงาน — สถานะ: ${status}`,
      }),
    ]);
  });

  it('a decline reaches whoever has it again and whoever handed it on, not the decliner', async () => {
    const { service, created } = serviceWith(working);

    await service.handOverDeclined(
      {
        id: 'req-1',
        companyId: OSD,
        requestNo: 'OSD-IT-2612-0001',
        typeName: 'ขอสิทธิ์ระบบ',
      },
      { holderUserId: 'u-a', handedOnByUserId: 'u-head' },
      { userId: 'u-b', displayName: 'สมหญิง' },
      'ลาถึงสิ้นเดือน',
    );

    expect(created.map((row) => row.userId)).toEqual(['u-a', 'u-head']);
    expect(created[0]).toMatchObject({
      eventType: 'request.handover_declined',
      title: 'คำขอ OSD-IT-2612-0001 · ขอสิทธิ์ระบบ — สมหญิง ไม่รับงาน',
      body: 'งานกลับไปอยู่กับ สมชาย ใจดี ทำต่อได้โดยไม่ต้องกดรับเรื่องอีก (เหตุผล: ลาถึงสิ้นเดือน)',
    });
  });

  it('one notice when the same person handed it on and has it again', async () => {
    const { service, created } = serviceWith(working);

    await service.handOverDeclined(
      { id: 'req-1', companyId: OSD, requestNo: null, typeName: 'x' },
      { holderUserId: 'u-a', handedOnByUserId: 'u-a' },
      { userId: 'u-b', displayName: 'สมหญิง' },
      'x',
    );

    expect(created).toHaveLength(1);
  });
});
