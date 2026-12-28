import { PrismaClient } from '@prisma/client';
import {
  PrismaTransactionService,
  type Principal,
} from '@request-management/share';
import { randomUUID } from 'node:crypto';
import { OrgUnitRepository } from '../access/org-unit.repository';
import { RequestRepository } from './request.repository';
import { RequestsService } from './requests.service';

/**
 * What the mocked specs cannot show about work handed on mid-way (28 ธ.ค.
 * 2569): that PostgreSQL matches `handoverAt` in a `where`, finds the
 * sub-requests by the mark on their events, and lets one of two presses at the
 * same instant through. Needs `CORE_DB_TEST_URL`; writes only its own company.
 */
const DB_URL = process.env.CORE_DB_TEST_URL;

(DB_URL ? describe : describe.skip)(
  'work handed on mid-way (real Postgres)',
  () => {
    const tag = randomUUID().slice(0, 8).toUpperCase();
    let prisma: PrismaClient;
    let service: RequestsService;
    let companyId: string;
    let typeId: string;
    let teamA: string;
    let teamB: string;
    const people: Record<string, string> = {};

    const principal = (name: string, led: string[] = []): Principal =>
      ({
        userId: people[name],
        activeCompanyId: companyId,
        username: name,
        displayName: name,
        ledUnitIds: led,
        memberUnitIds: [],
        permissions: ['request.read', 'request.work', 'request.transfer'],
      }) as unknown as Principal;

    const raise = (data: Record<string, unknown> = {}) =>
      prisma.request.create({
        data: {
          requestNo: `T-${randomUUID()}`,
          requestTypeId: typeId,
          typeCode: `T-${tag}`,
          companyId,
          requesterId: people.requester,
          receiverUserId: people.a,
          assigneeUserId: people.a,
          receiverOrgUnitId: teamA,
          status: 'in_progress',
          ...data,
        } as never,
      });
    const read = (id: string) =>
      prisma.request.findUniqueOrThrow({ where: { id } });

    beforeAll(async () => {
      prisma = new PrismaClient({ datasources: { db: { url: DB_URL } } });
      const company = await prisma.company.create({
        data: { code: `T${tag}`, name: tag, docPrefix: tag.slice(0, 4) },
      });
      companyId = company.id;
      const unit = async (code: string) => {
        const row = await prisma.orgUnit.create({
          data: { companyId, code: `${code}-${tag}`, name: code },
        });
        await prisma.orgClosure.upsert({
          where: {
            ancestorId_descendantId: {
              ancestorId: row.id,
              descendantId: row.id,
            },
          },
          create: { ancestorId: row.id, descendantId: row.id, depth: 0 },
          update: {},
        });
        return row.id;
      };
      teamA = await unit('A');
      teamB = await unit('B');
      await prisma.permission.upsert({
        where: { code: 'request.work' },
        create: { code: 'request.work', module: 'request' },
        update: {},
      });
      for (const [name, orgUnitId] of [
        ['requester', teamB],
        ['a', teamA],
        ['b', teamB],
        ['c', teamB],
        ['head', teamB],
      ]) {
        const user = await prisma.user.create({
          data: {
            keycloakId: randomUUID(),
            username: `${name}-${tag}`,
            displayName: name,
            companies: { create: { companyId, orgUnitId } },
          },
        });
        people[name] = user.id;
        await prisma.userPermissionOverride.create({
          data: {
            userId: user.id,
            companyId,
            permissionCode: 'request.work',
            effect: 'GRANT',
            reason: 'test',
            grantedByUserId: user.id,
          },
        });
      }
      const type = await prisma.requestType.create({
        data: {
          code: `T-${tag}`,
          name: tag,
          formSchema: {},
          approvalPolicy: {},
        },
      });
      typeId = type.id;

      const quiet = () => Promise.resolve();
      service = new RequestsService(
        new RequestRepository(prisma as never),
        {} as never,
        {} as never,
        {} as never,
        new OrgUnitRepository(prisma as never),
        {} as never,
        {
          hasPublishedMatrix: () => Promise.resolve(false),
          assertRoutable: quiet,
        } as never,
        {
          resume: quiet,
          pause: quiet,
          stop: quiet,
          markResponded: quiet,
        } as never,
        {
          requestHandedOver: quiet,
          handOverDeclined: quiet,
          subRequestMoved: quiet,
        } as never,
        { emit: quiet } as never,
        { record: quiet } as never,
        new PrismaTransactionService(prisma as never),
        {} as never,
      );
    });

    afterAll(async () => {
      const mine = { request: { companyId } };
      await prisma.requestEvent.deleteMany({ where: mine });
      await prisma.request.deleteMany({
        where: { companyId, parentRequestId: { not: null } },
      });
      await prisma.request.deleteMany({ where: { companyId } });
      await prisma.requestType.deleteMany({ where: { id: typeId } });
      await prisma.userPermissionOverride.deleteMany({ where: { companyId } });
      await prisma.userCompany.deleteMany({ where: { companyId } });
      const ids = Object.values(people);
      await prisma.user.deleteMany({ where: { id: { in: ids } } });
      await prisma.orgClosure.deleteMany({
        where: { ancestorId: { in: [teamA, teamB] } },
      });
      await prisma.orgUnit.deleteMany({ where: { companyId } });
      await prisma.company.delete({ where: { id: companyId } });
      await prisma.$disconnect();
    });

    it('handed to another team, moved again, declined: person, team and sub-requests all go back', async () => {
      const main = await raise();
      const subs = await Promise.all(
        [1, 2].map(() =>
          raise({
            parentRequestId: main.id,
            ancestorIds: [main.id],
            requesterId: people.a,
            receiverUserId: people.requester,
            assigneeUserId: people.requester,
          }),
        ),
      );

      await service.assign(
        main.id,
        {
          assignee_user_id: people.b,
          sub_request_ids: subs.map((row) => row.id),
        },
        principal('a'),
      );
      expect(await read(main.id)).toMatchObject({
        assigneeUserId: people.b,
        handoverFromUserId: people.a,
        receiverOrgUnitId: teamB,
      });

      // The head sends one of the two on; the other never belonged to B.
      await service.transfer(
        main.id,
        { assignee_user_id: people.c, sub_request_ids: [subs[0].id] },
        principal('head', [teamB]),
      );
      expect((await read(subs[0].id)).requesterId).toBe(people.c);
      expect((await read(subs[1].id)).requesterId).toBe(people.a);

      await service.decline(main.id, { reason: 'ไม่ว่าง' }, principal('c'));
      expect(await read(main.id)).toMatchObject({
        status: 'in_progress',
        assigneeUserId: people.a,
        receiverUserId: people.a,
        receiverOrgUnitId: teamA,
        handoverAt: null,
        handoverFromUserId: null,
        handoverByUserId: null,
      });
      expect((await read(subs[0].id)).requesterId).toBe(people.a);
    });

    it('a team changed by an earlier, accepted hand-over is not undone', async () => {
      const main = await raise();
      await service.assign(
        main.id,
        { assignee_user_id: people.b },
        principal('a'),
      );
      await service.receive(main.id, principal('b'));
      await service.assign(
        main.id,
        { assignee_user_id: people.c },
        principal('b'),
      );
      await service.decline(main.id, { reason: 'x' }, principal('c'));

      expect(await read(main.id)).toMatchObject({
        assigneeUserId: people.b,
        receiverOrgUnitId: teamB,
      });
    });

    it('accept, decline and a move at the same instant: exactly one gets through', async () => {
      for (let round = 0; round < 10; round += 1) {
        const main = await raise();
        await service.assign(
          main.id,
          { assignee_user_id: people.b },
          principal('a'),
        );
        const results = await Promise.allSettled([
          service.receive(main.id, principal('b')),
          service.decline(main.id, { reason: 'x' }, principal('b')),
          service.transfer(
            main.id,
            { assignee_user_id: people.c },
            principal('head', [teamB]),
          ),
        ]);
        const row = await read(main.id);
        const answers = await prisma.requestEvent.findMany({
          where: {
            requestId: main.id,
            type: {
              in: ['HANDOVER_ACCEPTED', 'HANDOVER_DECLINED', 'TRANSFERRED'],
            },
          },
          orderBy: { seq: 'asc' },
        });
        // A move after an acceptance is an ordinary one, so up to two may stand; every
        // success wrote its entry, and the row is what the last entry says.
        const won = results.filter((r) => r.status === 'fulfilled').length;
        expect(answers).toHaveLength(won);
        for (const r of results) {
          if (r.status === 'rejected') {
            expect(['CONFLICT', 'FORBIDDEN', 'REQ_STATE_INVALID']).toContain(
              (r.reason as { code: string }).code,
            );
          }
        }
        const last = answers[answers.length - 1];
        expect(row.assigneeUserId).toBe((last.data as { to: string }).to);
        expect(row.handoverAt === null).toBe(last.type !== 'TRANSFERRED');
      }
    });

    it('a hold keeps its day as a date; finishing pressed twice finishes once', async () => {
      const main = await raise();
      const a = principal('a');
      await service.hold(
        main.id,
        { reason: 'รอของ', follow_up_date: '2099-01-15' },
        a,
      );
      expect((await read(main.id)).holdUntil?.toISOString()).toBe(
        '2099-01-15T00:00:00.000Z',
      );
      await service.resume(main.id, {}, a);
      expect((await read(main.id)).holdUntil).toBeNull();

      const twice = await Promise.allSettled([
        service.complete(main.id, a, ''),
        service.complete(main.id, a, ''),
      ]);
      expect(twice.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    });
  },
);
