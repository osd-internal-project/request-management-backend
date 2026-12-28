import { randomUUID } from 'node:crypto';
import { PrismaClient, type Prisma } from '@prisma/client';
import { overdueClockWhere } from '../requests/requests.service';
import { SLA_RULES } from '../requests/request-rules';
import { SlaMonitorService } from './sla-monitor.service';
import { SLA_STATUS_SQL, slaStatusOf } from './sla-status';
import { SlaService } from './sla.service';

const DB_URL = process.env.CORE_DB_TEST_URL;
const HOUR = 3_600_000;

/**
 * What mocks cannot show about the rules of 28 ธ.ค. 2569: the DATE and JSON columns
 * read back, null `dueFixed` in SQL, and the three readings of "overdue" agreeing.
 * Run against a throwaway database (`CORE_DB_TEST_URL`); every row it makes it removes.
 */
(DB_URL ? describe : describe.skip)('SLA rules (real Postgres)', () => {
  let prisma: PrismaClient;
  let sla: SlaService;
  let companyId: string;
  let userId: string;
  let typeId: string;
  const tag = randomUUID().slice(0, 6).toUpperCase();
  const typeCode = `SLA${tag}`;
  const requestIds: string[] = [];
  const warned: string[] = [];
  const breached: string[] = [];

  /** A row as `submit` leaves it, just before the clock starts. */
  async function submitted(data: Partial<Prisma.RequestUncheckedCreateInput>) {
    const row = await prisma.request.create({
      data: {
        companyId,
        requestTypeId: typeId,
        typeCode,
        requesterId: userId,
        assigneeUserId: userId,
        status: 'in_progress',
        submittedAt: new Date(),
        slaRules: SLA_RULES,
        formData: {},
        ...data,
      },
      include: { requestType: true },
    });
    requestIds.push(row.id);
    return row;
  }

  function monitor(): SlaMonitorService {
    const told = (list: string[]) =>
      jest.fn((_u: string, _c: string, requestId: string) => {
        list.push(requestId);
        return Promise.resolve();
      });
    // The sweep covers a whole database; here it may touch this file's rows alone.
    const mine = new Proxy(prisma, {
      get(target, key: keyof PrismaClient) {
        if (key === 'approvalStep') return { findMany: () => [] };
        if (key !== 'slaClock') return target[key];
        return {
          findMany: ({ where, ...rest }: Prisma.SlaClockFindManyArgs) =>
            target.slaClock.findMany({
              ...rest,
              where: { AND: [where ?? {}, { requestId: { in: requestIds } }] },
            }),
          update: (args: Prisma.SlaClockUpdateArgs) =>
            target.slaClock.update(args),
        };
      },
    });
    return new SlaMonitorService(
      mine as never,
      {
        slaWarning: told(warned),
        slaBreached: told(breached),
        slaResponseOverdue: told([]),
      } as never,
      { emit: jest.fn(() => Promise.resolve()) } as never,
      { get: jest.fn(() => 0) } as never,
      sla,
      { approverCandidatesOf: jest.fn(() => Promise.resolve([])) } as never,
    );
  }

  const clockOf = (requestId: string) =>
    prisma.slaClock.findUniqueOrThrow({ where: { requestId } });

  beforeAll(async () => {
    prisma = new PrismaClient({ datasources: { db: { url: DB_URL } } });
    sla = new SlaService(prisma as never);
    const company = await prisma.company.create({
      data: { code: `T${tag}`, name: `SLA ${tag}`, docPrefix: `T${tag}` },
    });
    companyId = company.id;
    const user = await prisma.user.create({
      data: {
        keycloakId: `sla-${tag}`,
        username: `sla-${tag}`,
        displayName: `SLA ${tag}`,
        email: `sla-${tag}@example.test`,
      },
    });
    userId = user.id;
    const type = await prisma.requestType.create({
      data: {
        code: typeCode,
        name: typeCode,
        formSchema: {},
        approvalPolicy: {},
        slaHours: 40,
        slaCoverage: 'H8X5',
        slaStartsAt: 'SUBMIT',
      },
    });
    typeId = type.id;
  });

  afterAll(async () => {
    const where = { requestId: { in: requestIds } };
    await prisma.slaClock.deleteMany({ where });
    await prisma.requestEvent.deleteMany({ where });
    await prisma.request.deleteMany({ where: { id: { in: requestIds } } });
    await prisma.requestType.delete({ where: { id: typeId } });
    await prisma.user.delete({ where: { id: userId } });
    await prisma.company.delete({ where: { id: companyId } });
    await prisma.$disconnect();
  });

  it('a wanted date goes in as a DATE and comes out as closing time in Bangkok', async () => {
    const row = await submitted({ neededByDate: new Date('2027-01-15') });
    await sla.start(prisma, row, new Date('2027-01-04T02:00:00Z'));

    expect(await clockOf(row.id)).toMatchObject({
      state: 'running',
      dueFixed: true,
      dueAt: new Date('2027-01-15T10:30:00Z'),
      terms: {
        hours: 40,
        coverage: 'H8X5',
        startsAt: 'SUBMIT',
        targets: null,
        since: '2027-01-04T02:00:00.000Z',
      },
    });
  });

  it('a hand-over clears the warning of a new request only', async () => {
    const [recent, old] = [
      await submitted({}),
      await submitted({ slaRules: null }),
    ];
    for (const row of [recent, old]) {
      await sla.start(prisma, row, new Date());
      await prisma.slaClock.update({
        where: { requestId: row.id },
        data: { warnedAt: new Date() },
      });
      await sla.handedOver(prisma, row.id);
    }

    expect((await clockOf(recent.id)).warnedAt).toBeNull();
    expect((await clockOf(old.id)).warnedAt).not.toBeNull();
  });

  it('the sweep warns of, then breaches, a fixed deadline that is on hold', async () => {
    const from = new Date('2031-01-06T02:00:00Z');
    const held = await submitted({ neededByDate: new Date('2031-01-10') });
    const counted = await submitted({});
    for (const row of [held, counted]) {
      await sla.start(prisma, row, from);
      await sla.pause(prisma, row.id, new Date('2031-01-06T04:00:00Z'));
    }

    await monitor().sweep(new Date('2031-01-10T08:00:00Z'));
    expect(warned).toContain(held.id);
    expect(warned).not.toContain(counted.id);

    await monitor().sweep(new Date('2031-01-13T03:00:00Z'));
    expect(breached).toContain(held.id);
    expect(breached).not.toContain(counted.id);
    expect(await clockOf(held.id)).toMatchObject({ state: 'paused' });
  });

  it('slaStatusOf, the overdue filter and the SQL agree on every clock', async () => {
    const now = Date.now();
    const states = [
      'running',
      'paused',
      'met',
      'breached',
      'cancelled',
    ] as const;
    const made: string[] = [];
    for (const state of states) {
      for (const due of [-HOUR, HOUR]) {
        for (const breachedAt of [null, new Date(now - HOUR)]) {
          for (const dueFixed of [null, false, true]) {
            const { id } = await submitted({});
            made.push(id);
            await prisma.slaClock.create({
              data: {
                requestId: id,
                startedAt: new Date(now - 2 * HOUR),
                state,
                dueAt: new Date(now + due),
                breachedAt,
                dueFixed,
              },
            });
          }
        }
      }
    }

    const clocks = await prisma.slaClock.findMany({
      where: { requestId: { in: made } },
    });
    const expected = clocks
      .filter((clock) => slaStatusOf(clock, new Date()) === 'overdue')
      .map((clock) => clock.requestId)
      .sort();

    const filtered = await prisma.request.findMany({
      where: { id: { in: made }, slaClock: { is: overdueClockWhere() } },
      select: { id: true },
    });
    const bySql = await prisma.$queryRawUnsafe<
      { id: string; status: string }[]
    >(
      `SELECT sc."requestId" AS id, ${SLA_STATUS_SQL} AS status
         FROM sla_clocks sc WHERE sc."requestId" = ANY($1)`,
      made,
    );

    expect(clocks).toHaveLength(60);
    // running: 3 late by date + 2 marked · paused: 1 fixed × 2 + 2 marked × 2
    expect(expected).toHaveLength(14);
    expect(filtered.map((row) => row.id).sort()).toEqual(expected);
    expect(
      bySql
        .filter((row) => row.status === 'overdue')
        .map((row) => row.id)
        .sort(),
    ).toEqual(expected);
    for (const clock of clocks) {
      expect(bySql.find((row) => row.id === clock.requestId)?.status).toBe(
        slaStatusOf(clock, new Date()),
      );
    }
  });
});
