import { Injectable } from '@nestjs/common';
import {
  BaseRepository,
  PrismaService,
  TQueryClient,
  TxOption,
} from '@request-management/share';
import type {
  OrgUnitKind,
  Prisma,
  Request,
  RequestAttachment,
  RequestStatus,
  RequestType,
} from '@prisma/client';
import { withFileNumbers } from '../files/stored-files';
import { DEFAULT_CALENDAR } from '../sla/business-hours';
import { withMovedPeople, type MovedPeople } from './request-moves';
import { OPEN_SUB_REQUEST_SELECT, type OpenSubRequest } from './sub-requests';

/** Statuses that still sit in somebody's queue — what auto-receive balances on. */
const OPEN_FOR_LOAD: readonly RequestStatus[] = [
  'submitted',
  'returned',
  'in_progress',
  'on_hold',
  'pending_approval',
];

export type RequestWithType = Request & {
  requestType: RequestType;
  attachments: RequestAttachment[];
  flowVersion?: { schemaVersion: number } | null;
};

/**
 * A row of §16 หน้าที่ 2, which needs more than the request itself: the clock
 * drives the `ครบกำหนด` badge and the chain drives `ขั้นปัจจุบัน`. Loaded in
 * the same query so the list is one round trip, not one per row.
 */
/** A name on a list row, with HR's staff number beside it (14 Dec 2026). */
export interface ListPerson {
  id: string;
  displayName: string;
  employeeId: string | null;
}

const LIST_PERSON_SELECT = {
  id: true,
  displayName: true,
  employeeId: true,
} as const;

export type RequestListRow = RequestWithType & {
  /** Who raised it. A list that crosses people is unreadable without a name. */
  requester: ListPerson;
  /*
    The other two names, added 9 ก.ย. 2569. The row already carried the ids, so
    a caller with no directory could print "ผู้รับเรื่อง: e0e90f78-98d3-…" and
    nothing better — the tree endpoint was the only place in the API that ever
    answered who a person was.
  */
  receiver: ListPerson | null;
  assignee: ListPerson | null;
  flowVersion: { schemaVersion: number } | null;
  /*
    `breachedAt` travels with the row because it is the fact the `overdue`
    filter tests. Without it a client renders its badge from `state`/`dueAt` and
    disagrees with the list it is rendering.
  */
  slaClock: {
    state: string;
    dueAt: Date;
    breachedAt: Date | null;
    /** Due on `neededByDate`, paused or not; null on a clock from before 28 ธ.ค. 2569. */
    dueFixed: boolean | null;
    /** Working time used; a late clock's overrun is worked out from it. */
    accumulatedMs: number;
    /** Equal while no one has picked the work up — the `รอรับ` badge. */
    startedAt: Date;
    pausedAt: Date | null;
    /** CD-67 — the response clock; null for a type that is not a case. */
    responseDueAt: Date | null;
    respondedAt: Date | null;
    responseBreachedAt: Date | null;
  } | null;
  approvalCases: {
    /** The decision endpoint addresses the case, so the row has to carry it. */
    id: string;
    status: string;
    currentStep: number;
    steps: {
      stepNo: number;
      status: string;
      approverRole: string;
      approverUserId: string | null;
      /**
       * Everyone allowed to decide the step.
       *
       * Carried on the list, not only the detail screen, since the row buttons
       * arrived (4 ก.ย. 2569): whether the viewer may approve is the same
       * question `authorise` asks, and answering it from a narrower fact would
       * put an อนุมัติ button on a row that answers `APV_NOT_YOUR_TURN`.
       */
      candidateUserIds: string[];
    }[];
  }[];
};

/**
 * A person, as the detail screen introduces them.
 *
 * More than a name because the question the screen is asked is "who is holding
 * this, and how do I reach them" — a display name alone sends the reader to the
 * directory in another tab.
 *
 * `orgUnit.name` is the person's **current** team, deliberately not the
 * request's own `receiverOrgUnitId` / `requesterOrgUnitId`. Those two columns
 * carry no relation on purpose (see their doc comments in schema.prisma): they
 * are a snapshot of where the work sat when it was raised, which is the right
 * answer for reporting and the wrong one for "who do I call".
 *
 * Every field here reaches anyone who can open the request. There is no
 * masking on user columns — `SensitiveFieldInterceptor` only knows about
 * `request:DSC` fields — so adding to this list publishes to that whole
 * audience.
 */
/**
 * The SLA clock as the list and the detail screen both read it — one literal
 * so the two cannot disagree. CD-67 added the response clock.
 */
const SLA_CLOCK_SELECT = {
  state: true,
  dueAt: true,
  breachedAt: true,
  // The deadline is the requester's own date: no pause moves it.
  dueFixed: true,
  // Phase 3: a late clock's overrun is worked out from it on read.
  accumulatedMs: true,
  // A waiting clock is created with pausedAt = startedAt (`SlaService.pausedBudget`).
  startedAt: true,
  pausedAt: true,
  responseDueAt: true,
  respondedAt: true,
  responseBreachedAt: true,
} as const;

const REQUEST_PERSON_SELECT = {
  id: true,
  displayName: true,
  // HR's staff number, printed beside the name (14 Dec 2026).
  employeeId: true,
  position: true,
  email: true,
  extension: true,
  phone: true,
  orgUnit: { select: { name: true } },
} as const;

/**
 * What §16 หน้าที่ 4 needs, derived from the query rather than restated.
 *
 * Writing this shape by hand meant keeping two declarations in step, and they
 * drifted the first time the query changed. `GetPayload` makes the include the
 * single source of truth.
 */
export const REQUEST_DETAIL_INCLUDE = {
  requestType: true,
  attachments: true,
  // The pinned flow and the stays in it — what the stepper draws.
  flowVersion: {
    select: {
      id: true,
      version: true,
      schemaVersion: true,
      steps: {
        orderBy: { sortOrder: 'asc' },
        select: {
          code: true,
          name: true,
          sortOrder: true,
          formSchema: true,
          subRequestTypes: true,
          requiresApproval: true,
          // v2: the request page shows a requester step's form and documents.
          scopeStatus: true,
          requiredDocs: true,
        },
      },
    },
  },
  stepRuns: { orderBy: { enteredAt: 'asc' } },
  /*
    The three people a request is about. Absent until 9 ก.ย. 2569, which left
    the detail endpoint answering with uuids while the timeline beneath it
    printed names — the same person, twice, unrecognisably.

    One shared select rather than three copies: they answer the same question
    and had no reason to differ, which is exactly the condition under which
    three literals drift apart.
  */
  requester: { select: REQUEST_PERSON_SELECT },
  receiver: { select: REQUEST_PERSON_SELECT },
  assignee: { select: REQUEST_PERSON_SELECT },
  /*
    The SLA clock, which the list has carried since the badge was written and
    the detail screen never had — so §16 หน้าที่ 4's `เกินกำหนด 3 ชม.` had
    nothing to render from, while the row that linked to it showed the badge.
    Same three columns as `search()` below, so the two screens cannot disagree.
  */
  slaClock: { select: SLA_CLOCK_SELECT },
  approvalCases: {
    orderBy: { createdAt: 'desc' },
    take: 1,
    select: {
      // The screen decides on this case, so it needs its id.
      id: true,
      // A cancelled or voided case leaves its current step `pending`.
      status: true,
      // Which stage routed it (`:pre`, `:step:<CODE>`), so the screen can say where a send-back goes.
      subjectType: true,
      currentStep: true,
      matrixVersion: true,
      // Above 1: what it judges was edited, and the approvers were asked again.
      snapshotVersion: true,
      amount: true,
      steps: {
        orderBy: { stepNo: 'asc' },
        select: {
          // What an external caller sends back as `approval_step_id`.
          id: true,
          stepNo: true,
          approverRole: true,
          approverUserId: true,
          status: true,
          decision: true,
          decidedAt: true,
          /*
            The decider's own words. Required on approve, reject and send_back,
            and until now selected nowhere — so the one place a reader could
            find "why was this rejected" was a timeline entry in the other
            column, next to a stepper that showed the decision without it.
          */
          note: true,
          // The level's rules and why a step was never asked (B4).
          mode: true,
          noteRequired: true,
          skipReason: true,
          votes: { select: { userId: true, decision: true } },
          approver: { select: { displayName: true, employeeId: true } },
          // A level can name several people, any one of whom may decide. The
          // screen prints them so "waiting on" is not one name out of three.
          candidateUserIds: true,
        },
      },
    },
  },
  events: {
    orderBy: { createdAt: 'asc' },
    // The timeline names people, not ids — a UUID there is unreadable.
    include: { actor: { select: { displayName: true, employeeId: true } } },
  },
  /*
    Comments come with the request rather than from a second call: they are
    drawn on the same timeline as the events, and fetching them separately
    would let the two halves of one list arrive at different times.
  */
  comments: {
    orderBy: { createdAt: 'asc' },
    include: { author: { select: { displayName: true, employeeId: true } } },
  },
} satisfies Prisma.RequestInclude;

/** A clock as it leaves the database layer: JSON has no bigint. */
type PlainClock<T extends { accumulatedMs: bigint }> = Omit<
  T,
  'accumulatedMs'
> & { accumulatedMs: number };

function plainClock<T extends { accumulatedMs: bigint }>(
  clock: T | null,
): PlainClock<T> | null {
  return clock && { ...clock, accumulatedMs: Number(clock.accumulatedMs) };
}

type RequestDetailRow = Prisma.RequestGetPayload<{
  include: typeof REQUEST_DETAIL_INCLUDE;
}>;

export type RequestDetail = Omit<
  RequestDetailRow,
  'attachments' | 'events' | 'slaClock'
> & {
  slaClock: PlainClock<NonNullable<RequestDetailRow['slaClock']>> | null;
  attachments: (RequestAttachment & { fileNo: string | null })[];
  /** `moved` names who a hand-over event took the work from and gave it to. */
  events: (RequestDetailRow['events'][number] & MovedPeople)[];
};

@Injectable()
export class RequestRepository extends BaseRepository<
  PrismaService['request']
> {
  constructor(prisma: PrismaService) {
    super(prisma);
  }

  protected delegate(client: TQueryClient) {
    return client.request;
  }

  findWithType(id: string, option?: TxOption): Promise<RequestWithType | null> {
    const client = option?.prisma ?? this.prisma;

    return client.request.findUnique({
      where: { id },
      include: {
        requestType: true,
        attachments: true,
        flowVersion: { select: { schemaVersion: true } },
      },
    });
  }

  /** REQ-07: the request plus everything §16 หน้าที่ 4 draws. */
  /**
   * The id behind a document number, within one company.
   *
   * The external API takes either: a chatbot is handed
   * `REQ-OSD-PS01-26090001` by a person reading it off an email, never a uuid.
   * Pinned to the company because `requestNo` is unique across the database
   * and a number from another company must read as "not found", not as a
   * request the caller then fails to open (SCOPE-03).
   */
  /**
   * เลขที่นี้ถูกใช้ไปแล้วหรือยัง — ไม่ปักบริษัท ต่างจาก `findIdByNumber`.
   * ตอบว่าดัชนี unique จะยอมรับเลขนี้ไหม ไม่ใช่ว่าผู้เรียกเห็นคำขอไหม.
   */
  async requestNoTaken(requestNo: string, option?: TxOption): Promise<boolean> {
    const row = (await this.findFirst(
      { where: { requestNo }, select: { id: true } },
      option,
    )) as { id: string } | null;

    return row !== null;
  }

  async findIdByNumber(
    requestNo: string,
    companyId: string,
    option?: TxOption,
  ): Promise<string | null> {
    const row = (await this.findFirst(
      { where: { requestNo, companyId }, select: { id: true } },
      option,
    )) as { id: string } | null;

    return row?.id ?? null;
  }

  async findDetail(
    id: string,
    option?: TxOption,
  ): Promise<RequestDetail | null> {
    const client = option?.prisma ?? this.prisma;

    const found = await client.request.findUnique({
      where: { id },
      include: REQUEST_DETAIL_INCLUDE,
    });
    return (
      found && {
        ...found,
        attachments: await withFileNumbers(
          client,
          found.companyId,
          found.attachments,
        ),
        events: await withMovedPeople(client, found.events),
        slaClock: plainClock(found.slaClock),
      }
    );
  }

  /**
   * A person who may be handed a ticket in this company.
   *
   * Membership, not just existence: SCOPE-03 makes the company boundary
   * absolute, and naming somebody from another company as your receiver would
   * cross it at the moment a request is raised.
   */
  findReceiver(
    userId: string,
    companyId: string,
    option?: TxOption,
  ): Promise<{ id: string } | null> {
    const client = option?.prisma ?? this.prisma;

    return client.user.findFirst({
      // A4 (17 ธ.ค. 2569): a suspended account is nobody to hand work to.
      where: {
        id: userId,
        status: 'ACTIVE',
        companies: { some: { companyId } },
      },
      select: { id: true },
    });
  }

  /**
   * Whether this person's roles here let them do the work: accept, finish, hand
   * on. The same answer their own session gets — an active role's permissions,
   * with a live per-person override on top.
   */
  async maySeeWorkThrough(
    userId: string,
    companyId: string,
    at = new Date(),
  ): Promise<boolean> {
    return (await this.whoMayWork([userId], companyId, at)).length > 0;
  }

  /** {@link maySeeWorkThrough} for a whole team at once: the ones who may, in the order given. */
  async whoMayWork(
    userIds: readonly string[],
    companyId: string,
    at = new Date(),
  ): Promise<string[]> {
    if (!userIds.length) return [];
    const permissionCode = 'request.work';
    const [byRole, overrides] = await Promise.all([
      this.prisma.userRole.findMany({
        where: {
          userId: { in: [...userIds] },
          companyId,
          role: {
            active: true,
            permissions: { some: { permissionCode } },
          },
        },
        select: { userId: true },
      }),
      this.prisma.userPermissionOverride.findMany({
        where: {
          userId: { in: [...userIds] },
          companyId,
          permissionCode,
          revokedAt: null,
          OR: [{ expiresAt: null }, { expiresAt: { gt: at } }],
        },
        select: { userId: true, effect: true },
      }),
    ]);
    const withEffect = (effect: string) =>
      new Set(
        overrides.filter((row) => row.effect === effect).map((r) => r.userId),
      );
    const revoked = withEffect('REVOKE');
    const granted = withEffect('GRANT');
    const holding = new Set(byRole.map((row) => row.userId));
    return userIds.filter(
      (userId) =>
        !revoked.has(userId) && (holding.has(userId) || granted.has(userId)),
    );
  }

  /**
   * Active people of the company who sit in this unit **or anywhere under it**.
   *
   * A6 (17 ธ.ค. 2569): this used to read the unit alone, while the screen's
   * receiver list read the subtree. A receiving team is usually a แผนก and its
   * people sit at ตำแหน่ง beneath it, so the auto-pick found nobody and handed
   * nearly every team's work to its manager.
   */
  async teamMemberIds(companyId: string, orgUnitId: string): Promise<string[]> {
    const units = await this.teamUnitIds(orgUnitId);
    const rows = await this.prisma.user.findMany({
      where: {
        status: 'ACTIVE',
        companies: { some: { companyId, orgUnitId: { in: units } } },
      },
      select: { id: true },
    });
    return rows.map((row) => row.id);
  }

  /** Whether this person is an active member of the team (the unit's subtree). */
  async isTeamMember(
    companyId: string,
    orgUnitId: string,
    userId: string,
  ): Promise<boolean> {
    const units = await this.teamUnitIds(orgUnitId);
    const found = await this.prisma.user.findFirst({
      where: {
        id: userId,
        status: 'ACTIVE',
        companies: { some: { companyId, orgUnitId: { in: units } } },
      },
      select: { id: true },
    });
    return Boolean(found);
  }

  /** The unit's kind, for the rule that only a แผนก or ทีม is a queue (D8). */
  async unitKindOf(
    companyId: string,
    orgUnitId: string,
  ): Promise<OrgUnitKind | null> {
    const unit = await this.prisma.orgUnit.findFirst({
      where: { id: orgUnitId, companyId },
      select: { kind: true },
    });
    return unit?.kind ?? null;
  }

  /** The unit and everything beneath it, from the closure (it includes depth 0). */
  private async teamUnitIds(orgUnitId: string): Promise<string[]> {
    const rows = await this.prisma.orgClosure.findMany({
      where: { ancestorId: orgUnitId },
      select: { descendantId: true },
    });
    // A unit missing from the closure is still its own team.
    return [...new Set([orgUnitId, ...rows.map((row) => row.descendantId)])];
  }

  /** The unit's manager, when still active in the company — who takes an empty team's work. */
  async activeManagerOf(
    companyId: string,
    orgUnitId: string,
  ): Promise<string | null> {
    const unit = await this.prisma.orgUnit.findFirst({
      where: { id: orgUnitId, companyId },
      select: {
        manager: {
          select: {
            id: true,
            status: true,
            companies: { where: { companyId }, select: { id: true } },
          },
        },
      },
    });
    const manager = unit?.manager;
    return manager?.status === 'ACTIVE' && manager.companies.length
      ? manager.id
      : null;
  }

  /** The minute the company's workday ends, on the default calendar when it set none. */
  async workdayEndMinuteOf(companyId: string): Promise<number> {
    const stored = await this.prisma.holidayCalendar.findUnique({
      where: { companyId },
      select: { workdayEndMinute: true },
    });
    return stored?.workdayEndMinute ?? DEFAULT_CALENDAR.workdayEndMinute;
  }

  /** What was edited since the request was last submitted, oldest first. */
  async editsSinceSubmit(requestId: string): Promise<unknown[]> {
    const rows = await this.prisma.requestEvent.findMany({
      where: {
        requestId,
        type: { in: ['request.submitted', 'request.edited'] },
      },
      orderBy: { seq: 'desc' },
      select: { type: true, data: true },
    });
    const submitted = rows.findIndex((row) => row.type === 'request.submitted');
    return rows
      .slice(0, submitted < 0 ? undefined : submitted)
      .map((row) => row.data)
      .reverse();
  }

  /**
   * Whoever had this request before its requester last sent it elsewhere, or
   * null when they never did. A change made while it waited in a queue moved it
   * from nobody, so the last one that names somebody answers.
   */
  async lastSentAwayFrom(requestId: string): Promise<string | null> {
    const changes = await this.prisma.requestEvent.findMany({
      where: { requestId, type: 'RECEIVER_CHANGED' },
      orderBy: { seq: 'desc' },
      select: { data: true },
    });
    for (const { data } of changes) {
      const from = (data as { from?: unknown } | null)?.from;
      if (typeof from === 'string') return from;
    }
    return null;
  }

  /**
   * The receiving team a hand-over still waiting for its answer replaced; null
   * when it left the team alone. Read off the entry that opened it: a head
   * moving it again meanwhile stays inside the team, and anything accepted
   * since means the newer hand-over did not touch it.
   */
  async teamBeforeHandOver(request: {
    readonly id: string;
    readonly receiverOrgUnitId: string | null;
    readonly handoverFromUserId: string | null;
  }): Promise<{ orgUnitId: string | null } | null> {
    const last = await this.prisma.requestEvent.findFirst({
      where: {
        requestId: request.id,
        type: {
          in: [
            'ASSIGNED',
            'HANDOVER',
            'RECEIVED',
            'HANDOVER_ACCEPTED',
            'HANDOVER_DECLINED',
          ],
        },
      },
      orderBy: { seq: 'desc' },
      select: { type: true, data: true },
    });
    if (last?.type !== 'ASSIGNED' && last?.type !== 'HANDOVER') return null;

    const data = last.data as {
      from?: string | null;
      org_unit_from?: string | null;
      org_unit_to?: string;
    } | null;
    return data?.org_unit_to &&
      data.org_unit_to === request.receiverOrgUnitId &&
      (data.from ?? null) === request.handoverFromUserId
      ? { orgUnitId: data.org_unit_from ?? null }
      : null;
  }

  /** The sub-requests that went to a new requester with this very hand-over of their main request. */
  async subRequestIdsMovedWith(
    main: { readonly id: string; readonly companyId: string },
    handoverAt: Date,
  ): Promise<string[]> {
    const rows = await this.prisma.requestEvent.findMany({
      where: {
        type: 'request.requester_changed',
        request: { companyId: main.companyId, parentRequestId: main.id },
        data: { path: ['handover_at'], equals: handoverAt.toISOString() },
      },
      select: { requestId: true },
    });
    return rows.map((row) => row.requestId);
  }

  /**
   * Requests still open per person, counting each once whether they receive
   * it, hold it, or both — every type in the company.
   */
  async openLoad(
    companyId: string,
    userIds: string[],
  ): Promise<Map<string, number>> {
    if (!userIds.length) return new Map();
    const rows = await this.prisma.request.findMany({
      where: {
        companyId,
        status: { in: [...OPEN_FOR_LOAD] },
        OR: [
          { receiverUserId: { in: userIds } },
          { assigneeUserId: { in: userIds } },
        ],
      },
      select: { receiverUserId: true, assigneeUserId: true },
    });
    const load = new Map<string, number>();
    for (const row of rows) {
      for (const userId of new Set([row.receiverUserId, row.assigneeUserId])) {
        if (userId && userIds.includes(userId)) {
          load.set(userId, (load.get(userId) ?? 0) + 1);
        }
      }
    }
    return load;
  }

  /** Everything still open under a request, at every level, oldest first. */
  findOpenDescendants(
    request: { readonly id: string; readonly companyId: string },
    openStatuses: readonly RequestStatus[],
    option?: TxOption,
  ): Promise<OpenSubRequest[]> {
    const client = option?.prisma ?? this.prisma;

    return client.request.findMany({
      where: {
        companyId: request.companyId,
        ancestorIds: { has: request.id },
        status: { in: [...openStatuses] },
      },
      select: OPEN_SUB_REQUEST_SELECT,
      orderBy: { createdAt: 'asc' },
    });
  }

  findChildTypes(
    parent: { readonly id: string; readonly companyId: string },
    option?: TxOption,
  ): Promise<
    {
      typeCode: string;
      status: RequestStatus;
      parentStepCode: string | null;
    }[]
  > {
    const client = option?.prisma ?? this.prisma;

    return client.request.findMany({
      where: { companyId: parent.companyId, parentRequestId: parent.id },
      select: {
        typeCode: true,
        status: true,
        parentStepCode: true,
      },
    });
  }

  async search(
    where: Prisma.RequestWhereInput,
    args: { skip: number; take: number },
    option?: TxOption,
  ): Promise<RequestListRow[]> {
    const client = option?.prisma ?? this.prisma;

    const rows = await client.request.findMany({
      where,
      include: {
        requestType: true,
        attachments: true,
        requester: { select: LIST_PERSON_SELECT },
        receiver: { select: LIST_PERSON_SELECT },
        assignee: { select: LIST_PERSON_SELECT },
        // Which verbs a row offers depends on the flow's schema (`availableActions`).
        flowVersion: { select: { schemaVersion: true } },
        slaClock: { select: SLA_CLOCK_SELECT },
        approvalCases: {
          orderBy: { createdAt: 'desc' },
          take: 1,
          select: {
            id: true,
            status: true,
            currentStep: true,
            steps: {
              orderBy: { stepNo: 'asc' },
              select: {
                stepNo: true,
                status: true,
                approverRole: true,
                approverUserId: true,
                candidateUserIds: true,
              },
            },
          },
        },
      },
      orderBy: { createdAt: 'desc' },
      skip: args.skip,
      take: args.take,
    });
    return rows.map((row) => ({ ...row, slaClock: plainClock(row.slaClock) }));
  }

  countWhere(
    where: Prisma.RequestWhereInput,
    option?: TxOption,
  ): Promise<number> {
    return this.count({ where }, option);
  }

  /**
   * How many requests sit at each status, under the caller's own filter.
   *
   * One query rather than one per status. The chatbot's "งานค้างกี่ใบ แยกตาม
   * สถานะ" was eight round trips against a moving table, so the eight answers
   * could disagree with each other — somebody receiving a request between the
   * third call and the fourth was counted twice, or not at all.
   *
   * `groupBy` is reached through the raw client because `BaseRepository` does
   * not expose it. The `where` still arrives from the same place every list and
   * single read gets theirs (SCOPE-02); this method must never build one.
   */
  async countByStatus(
    where: Prisma.RequestWhereInput,
    option?: TxOption,
  ): Promise<Record<string, number>> {
    const client = option?.prisma ?? this.prisma;

    const rows = await client.request.groupBy({
      by: ['status'],
      where,
      _count: { _all: true },
    });

    return Object.fromEntries(rows.map((row) => [row.status, row._count._all]));
  }
}
