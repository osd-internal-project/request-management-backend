import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Prisma } from '@prisma/client';
import { AppError, PrismaService } from '@request-management/share';
import { AccessService } from '../access/access.service';
import { ApprovalsService } from '../approvals/approvals.service';
import { backgroundTick } from '../common/background-tick';
import { NotificationRulesService } from '../notifications/notification-rules.service';
import {
  NotificationsService,
  thaiDay,
} from '../notifications/notifications.service';
import { RequestFlowService } from '../request-flow/request-flow.service';
import type { WorkingCalendar } from '../sla/business-hours';
import { AFTER_WORK } from './approval-stage';
import { holderUserIdOf } from './available-actions';
import { asRecord, isLastStep, stepOf, type Flow } from './request-flow';
import { asksNothing } from './request-flow-v2';
import { followsSlaRules, SLA_RULES } from './request-rules';
import { RequestsService } from './requests.service';
import {
  afterWorkingDays,
  afterWorkingHours,
  openingOfDay,
  workingCalendarOf,
} from './working-wait';

/** The shortest wait below is two hours, so five minutes late is on time. */
const DEFAULT_INTERVAL_MS = 300_000;
/** Requests handled per query; the sweep keeps paging until none are left. */
const SWEEP_BATCH = 200;
/** How far up the chart to look for a head who still works here. */
const MAX_LEVELS = 10;

/** The waits of 28 ธ.ค. 2569 (ข้อ 1, 3, 5, 6, 8), in working hours and working days. */
const RECEIVE_HOURS = 4;
const HANDOVER_HOURS = 2;
const HOLD_GRACE_DAYS = 2;
const RETURNED_DAYS = { first: 2, last: 7 } as const;
const CONFIRM_DAYS = { first: 1, last: 3, close: 5 } as const;

const FOLLOW_UP_SELECT = {
  id: true,
  companyId: true,
  requestNo: true,
  typeCode: true,
  status: true,
  slaRules: true,
  requesterId: true,
  receiverUserId: true,
  assigneeUserId: true,
  receiverOrgUnitId: true,
  stepHolderUserId: true,
  handoverAt: true,
  handoverByUserId: true,
  holdUntil: true,
  completedAt: true,
  flowVersionId: true,
  currentStepCode: true,
  requestType: { select: { name: true } },
  flowVersion: { select: { schemaVersion: true } },
  slaClock: { select: { responseDueAt: true } },
} as const satisfies Prisma.RequestSelect;

type Row = Prisma.RequestGetPayload<{ select: typeof FOLLOW_UP_SELECT }>;

/** The timeline entry that began the wait a request is in. */
interface Entry {
  readonly at: Date;
  readonly type: string;
  readonly data: Record<string, unknown>;
}

interface Notice {
  readonly eventType: string;
  readonly to: readonly (string | null)[];
  readonly values: Record<string, string>;
}

/** One reminder of a wait, sent once per wait (`request_reminders`). */
interface Stage {
  readonly kind: string;
  readonly dueAt: Date;
  readonly notices: () => Promise<Notice[]>;
}

/** What one pass knows for all of a company's requests. */
interface Pass {
  readonly at: Date;
  readonly calendar: WorkingCalendar;
  readonly flowOf: (versionId: string) => Promise<Flow>;
  /** `requestId|kind|since` of every reminder already sent to the batch. */
  readonly sent: ReadonlySet<string>;
  readonly tally: { reminded: number; closed: number };
}

interface Wait {
  readonly rule: string;
  readonly where: Prisma.RequestWhereInput;
  readonly handle: (row: Row, entry: Entry | null, pass: Pass) => Promise<void>;
}

/**
 * Requests that stand still get noticed: nobody pressed รับเรื่อง, a hand-over
 * nobody accepted, a hold past its วันติดตาม, a returned request nobody fixed,
 * finished work nobody closed — the last is closed by the system in the end.
 *
 * Same shape as `SlaMonitorService`: one interval, off at 0, and it runs in
 * core-service only — external-service imports this module with the interval
 * at 0 (`configs/index.ts` there).
 *
 * `request_reminders` is what stops a repeat. The row is written before the
 * notification goes out, so a crash loses one reminder rather than sending it
 * again, and of two pods sweeping together the one whose insert lands sends.
 * `since` — when this wait began — is part of the key: the next return or hold
 * starts over.
 *
 * Waits on the requester or on a first acceptance are only for requests under
 * the rules of 28 ธ.ค. 2569 (`followsSlaRules`): hundreds of older ones sit in
 * those statuses and must stay as they are.
 */
@Injectable()
export class RequestFollowUpService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(RequestFollowUpService.name);
  private timer: NodeJS.Timeout | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly requests: RequestsService,
    private readonly flows: RequestFlowService,
    private readonly approvals: ApprovalsService,
    private readonly notifications: NotificationsService,
    private readonly rules: NotificationRulesService,
    private readonly access: AccessService,
    private readonly config: ConfigService,
  ) {}

  onModuleInit(): void {
    const interval =
      this.config.get<number>('requestFollowUpIntervalMs') ??
      DEFAULT_INTERVAL_MS;
    if (interval <= 0) return;

    this.timer = setInterval(
      backgroundTick(this.logger, 'request follow-up sweep', () =>
        this.sweep(),
      ),
      interval,
    );
    this.timer.unref?.();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  /** One pass over every company and kind of wait. Public so a test or an operator can run it. */
  async sweep(at = new Date()): Promise<{ reminded: number; closed: number }> {
    const tally = { reminded: 0, closed: 0 };
    const flows = new Map<string, Flow>();
    // A published flow version never changes, so one read serves the pass.
    const flowOf = async (versionId: string) => {
      const flow = flows.get(versionId) ?? (await this.flows.load(versionId));
      flows.set(versionId, flow);
      return flow;
    };

    // A rule the company switched off is not even looked for.
    const waits = await Promise.all(
      this.waits(at).map(async (wait) => ({
        ...wait,
        rule: await this.rules.across(wait.rule),
      })),
    );
    const companies = await this.prisma.company.findMany({
      select: { id: true },
    });

    for (const { id: companyId } of companies) {
      const pass = {
        at,
        tally,
        flowOf,
        calendar: workingCalendarOf(
          await this.prisma.holidayCalendar.findUnique({
            where: { companyId },
          }),
        ),
      };
      for (const { rule, where, handle } of waits) {
        if (!rule.of(companyId).enabled) continue;
        await this.each({ ...where, companyId }, pass, handle);
      }
    }

    if (tally.reminded || tally.closed) {
      this.logger.log(
        `request follow-up: ${tally.reminded} reminder(s), ${tally.closed} closed`,
      );
    }
    return tally;
  }

  /** Each wait: the rule that switches it, the requests in it, and what is sent. */
  private waits(at: Date): Wait[] {
    const newRules = { slaRules: { gte: SLA_RULES } };
    return [
      {
        rule: 'request.unreceived',
        where: { status: 'submitted', ...newRules },
        handle: async (row, entry, pass) => {
          // A case has its own response time, chased by `SlaMonitorService`.
          if (!followsSlaRules(row) || row.slaClock?.responseDueAt) return;
          if (entry)
            await this.remind(row, entry.at, pass, [
              this.unreceived(row, entry, pass.calendar),
            ]);
        },
      },
      {
        rule: 'request.handover',
        where: {
          status: { in: ['in_progress', 'on_hold'] },
          // Working hours never pass faster than the clock on the wall.
          handoverAt: {
            lte: new Date(at.getTime() - HANDOVER_HOURS * 3_600_000),
          },
        },
        handle: async (row, _entry, pass) => {
          if (row.handoverAt)
            await this.remind(row, row.handoverAt, pass, [
              this.notAccepted(row, row.handoverAt, pass.calendar),
            ]);
        },
      },
      {
        rule: 'request.hold',
        where: {
          status: 'on_hold',
          // A day early at most, never late: `openingOfDay` decides the hour.
          holdUntil: { lte: new Date(at.getTime() + 24 * 3_600_000) },
        },
        handle: async (row, entry, pass) => {
          if (row.holdUntil && entry)
            await this.remind(
              row,
              entry.at,
              pass,
              this.held(row, row.holdUntil, entry, pass.calendar),
            );
        },
      },
      {
        rule: 'request.returned',
        where: { status: 'returned', ...newRules },
        handle: async (row, entry, pass) => {
          if (followsSlaRules(row) && entry)
            await this.remind(
              row,
              entry.at,
              pass,
              this.returned(row, entry, pass.calendar),
            );
        },
      },
      {
        rule: 'request.confirm',
        where: { status: { in: ['completed', 'approved'] }, ...newRules },
        handle: async (row, entry, pass) => {
          if (!followsSlaRules(row) || !entry) return;
          const end = await this.endOf(row, entry, pass.flowOf);
          if (end) await this.finished(row, entry, end.closable, pass);
        },
      },
    ];
  }

  /** Pages through one wait in one company. A request that fails is logged and the rest go on. */
  private async each(
    where: Prisma.RequestWhereInput & { companyId: string },
    base: Omit<Pass, 'sent'>,
    handle: Wait['handle'],
  ): Promise<void> {
    let after: string | undefined;

    for (;;) {
      const rows = await this.prisma.request.findMany({
        where: { ...where, ...(after ? { id: { gt: after } } : {}) },
        select: FOLLOW_UP_SELECT,
        orderBy: { id: 'asc' },
        take: SWEEP_BATCH,
      });
      if (!rows.length) return;

      const [entries, sent] = await Promise.all([
        this.entriesOf(rows),
        this.sentTo(where.companyId, rows),
      ]);
      for (const row of rows) {
        try {
          await handle(row, entries.get(row.id) ?? null, { ...base, sent });
        } catch (error) {
          this.logger.warn(
            `follow-up of ${row.status} request ${row.id} failed, next round retries: ${messageOf(error)}`,
          );
        }
      }

      if (rows.length < SWEEP_BATCH) return;
      after = rows[rows.length - 1].id;
    }
  }

  /** When each request entered the wait it is in, read off its timeline. */
  private async entriesOf(rows: readonly Row[]): Promise<Map<string, Entry>> {
    const statuses = [...new Set(rows.map((row) => row.status))];
    const events = await this.prisma.requestEvent.findMany({
      where: {
        requestId: { in: rows.map((row) => row.id) },
        OR: [
          { toStatus: { in: statuses } },
          { type: { in: ['request.step.entered', ...RECEIVER_MOVES] } },
        ],
      },
      select: {
        requestId: true,
        type: true,
        toStatus: true,
        data: true,
        createdAt: true,
      },
      orderBy: [{ requestId: 'asc' }, { seq: 'asc' }],
    });

    const statusOf = new Map(rows.map((row) => [row.id, row.status]));
    const entries = new Map<string, Entry>();
    for (const event of events) {
      const status = statusOf.get(event.requestId);
      const data = asRecord(event.data);
      // The last one standing is the entry into the wait it is in now.
      if (
        event.toStatus === status ||
        (status === 'submitted' && RECEIVER_MOVES.includes(event.type)) ||
        (event.type === 'request.step.entered' && entersAs(data.scope, status))
      ) {
        entries.set(event.requestId, {
          at: event.createdAt,
          type: event.type,
          data,
        });
      }
    }
    return entries;
  }

  private async sentTo(
    companyId: string,
    rows: readonly Row[],
  ): Promise<Set<string>> {
    const reminders = await this.prisma.requestReminder.findMany({
      where: { companyId, requestId: { in: rows.map((row) => row.id) } },
      select: { requestId: true, kind: true, since: true },
    });
    return new Set(
      reminders.map(({ requestId, kind, since }) =>
        sentKey(requestId, kind, since),
      ),
    );
  }

  // --- the waits ----------------------------------------------------------

  /** ข้อ 1 — sent, and nobody pressed รับเรื่อง. */
  private unreceived(row: Row, entry: Entry, calendar: WorkingCalendar): Stage {
    return {
      kind: 'unreceived_4h',
      dueAt: afterWorkingHours(entry.at, RECEIVE_HOURS, calendar),
      notices: async () => [
        {
          eventType: 'request.receive_overdue',
          to: [
            (await this.headOver(row.receiverOrgUnitId, row.receiverUserId)) ??
              (await this.headOfPerson(row.receiverUserId, row.companyId)),
          ],
          values: {
            hours: String(RECEIVE_HOURS),
            waiting_for:
              (await this.nameOf(row.receiverUserId)) ||
              (await this.teamNameOf(row.receiverOrgUnitId)),
          },
        },
      ],
    };
  }

  /** ข้อ 5 — handed on mid-work, and the new person has not accepted. */
  private notAccepted(row: Row, since: Date, calendar: WorkingCalendar): Stage {
    return {
      kind: 'handover_2h',
      dueAt: afterWorkingHours(since, HANDOVER_HOURS, calendar),
      notices: async () => [
        {
          eventType: 'request.handover_overdue',
          to: [
            await this.headOfPerson(row.assigneeUserId, row.companyId),
            row.handoverByUserId,
          ],
          values: {
            hours: String(HANDOVER_HOURS),
            waiting_for: await this.nameOf(row.assigneeUserId),
          },
        },
      ],
    };
  }

  /** ข้อ 6 — the วันติดตาม of a hold came, then passed. */
  private held(
    row: Row,
    until: Date,
    entry: Entry,
    calendar: WorkingCalendar,
  ): Stage[] {
    const holder = holderUserIdOf(row);
    const opening = openingOfDay(until, calendar);
    const values = {
      follow_up_date: thaiDay(until.toISOString().slice(0, 10)),
      reason: reasonOf(entry.data.reason),
    };
    return [
      {
        kind: 'hold_due',
        dueAt: opening,
        notices: async () => [
          {
            eventType: 'request.hold_due',
            // Somebody who left cannot follow it up: their head hears at once.
            to: [
              (await this.firstActive([holder])) ??
                (await this.headOfPerson(holder, row.companyId)),
            ],
            values,
          },
        ],
      },
      {
        kind: 'hold_overdue_2d',
        dueAt: afterWorkingDays(opening, HOLD_GRACE_DAYS, calendar),
        notices: async () => [
          {
            eventType: 'request.hold_overdue',
            to: [await this.headOfPerson(holder, row.companyId)],
            values: {
              ...values,
              days: String(HOLD_GRACE_DAYS),
              holder_name: await this.nameOf(holder),
            },
          },
        ],
      },
    ];
  }

  /** ข้อ 8 — sent back, and its requester has not fixed it. */
  private returned(row: Row, entry: Entry, calendar: WorkingCalendar): Stage[] {
    const toRequester = async (days: number): Promise<Notice> => ({
      eventType: 'request.returned_reminder',
      to: [await this.requesterSideOf(row)],
      values: { days: String(days), reason: reasonOf(entry.data.note) },
    });
    return [
      {
        kind: 'returned_2d',
        dueAt: afterWorkingDays(entry.at, RETURNED_DAYS.first, calendar),
        notices: async () => [await toRequester(RETURNED_DAYS.first)],
      },
      {
        kind: 'returned_7d',
        dueAt: afterWorkingDays(entry.at, RETURNED_DAYS.last, calendar),
        notices: async () => [
          await toRequester(RETURNED_DAYS.last),
          {
            eventType: 'request.returned_stale',
            // The team's head too: cancelling is theirs, not the receiver's.
            to: [
              holderUserIdOf(row),
              await this.headOver(row.receiverOrgUnitId, null),
            ].filter((userId) => userId !== row.requesterId),
            values: {
              days: String(RETURNED_DAYS.last),
              requester_name: await this.nameOf(row.requesterId),
            },
          },
        ],
      },
    ];
  }

  /**
   * Whether this finished request waits on its requester to end it, and whether
   * the system may do that for them. Null while it waits on anybody else.
   */
  private async endOf(
    row: Row,
    entry: Entry,
    flowOf: (versionId: string) => Promise<Flow>,
  ): Promise<{ closable: boolean } | null> {
    if (row.flowVersionId && row.flowVersion?.schemaVersion === 2) {
      const flow = await flowOf(row.flowVersionId);
      const step = stepOf(flow, row.currentStepCode);
      return isLastStep(flow, step.code)
        ? { closable: asksNothing(step) }
        : null;
    }
    // Finished but its check never opened: an administrator's to fix, and the
    // requester could not close it either (`acceptBeforeClose`).
    if (
      row.status === 'completed' &&
      entry.type !== 'request.accepted' &&
      (await this.approvals.hasPublishedMatrix(
        AFTER_WORK.subjectOf(row.typeCode),
        row.companyId,
        '',
      ))
    ) {
      return null;
    }
    return { closable: true };
  }

  /** ข้อ 3 — finished, and its requester neither closed it nor sent it back. */
  private async finished(
    row: Row,
    entry: Entry,
    closable: boolean,
    pass: Pass,
  ): Promise<void> {
    const { calendar } = pass;
    const closeAt = afterWorkingDays(entry.at, CONFIRM_DAYS.close, calendar);
    if (closable && closeAt <= pass.at) {
      const outcome = await this.close(row, entry.at);
      if (outcome === 'closed') pass.tally.closed += 1;
      // Moved since it was read: the next round sees it where it is now.
      if (outcome !== 'refused') return;
    }

    const stage = (kind: string, days: number): Stage => ({
      kind,
      dueAt: afterWorkingDays(entry.at, days, calendar),
      notices: async () => [
        {
          eventType: 'request.confirm_reminder',
          to: [await this.requesterSideOf(row)],
          values: {
            days: String(days),
            auto_close:
              closable && closeAt > pass.at
                ? ` (ครบ ${CONFIRM_DAYS.close} วันทำการแล้วไม่ปิด ระบบจะปิดให้)`
                : '',
          },
        },
      ],
    });
    await this.remind(row, entry.at, pass, [
      stage('confirm_1d', CONFIRM_DAYS.first),
      stage('confirm_3d', CONFIRM_DAYS.last),
    ]);
  }

  /**
   * Closes it as the system. A refusal — a module still holding the request —
   * is tried again every sweep and logged once.
   */
  private async close(
    row: Row,
    since: Date,
  ): Promise<'closed' | 'moved' | 'refused'> {
    try {
      const closed = await this.requests.closeUnanswered(
        row.id,
        row,
        CONFIRM_DAYS.close,
      );
      return closed ? 'closed' : 'moved';
    } catch (error) {
      if (!(error instanceof AppError)) throw error;
      if (await this.claim(row, 'auto_close_refused', since)) {
        this.logger.warn(
          `request ${row.id} not closed by the system: ${error.message}`,
        );
      }
      return 'refused';
    }
  }

  // --- sending ------------------------------------------------------------

  /**
   * Sends the latest reminder this wait has reached, unless it or a later one
   * went out already: a sweep that was off for a week says one thing, not three.
   */
  private async remind(
    row: Row,
    since: Date,
    pass: Pass,
    stages: readonly Stage[],
  ): Promise<void> {
    const reached = stages.findLastIndex((stage) => stage.dueAt <= pass.at);
    if (reached < 0) return;
    const sent = stages
      .slice(reached)
      .some(({ kind }) => pass.sent.has(sentKey(row.id, kind, since)));
    if (sent) return;

    // Worked out before the claim, so a failure here is retried next round.
    const { kind, notices } = stages[reached];
    const ready: { notice: Notice; to: string[] }[] = [];
    for (const notice of await notices()) {
      const to = await this.activeOf(notice.to);
      if (to.length) ready.push({ notice, to });
    }

    if (!(await this.claim(row, kind, since))) return;
    if (!ready.length) {
      this.logger.warn(`request ${row.id}: nobody to send ${kind} to`);
      return;
    }
    const subject = [row.requestNo, row.requestType.name]
      .filter(Boolean)
      .join(' · ');
    for (const { notice, to } of ready) {
      await this.notifications.requestReminder(
        notice.eventType,
        { id: row.id, companyId: row.companyId, subject },
        to,
        notice.values,
      );
    }
    pass.tally.reminded += 1;
  }

  /** True for the one sweep that gets to act on this wait; the unique key decides. */
  private async claim(row: Row, kind: string, since: Date): Promise<boolean> {
    const { count } = await this.prisma.requestReminder.createMany({
      data: [{ companyId: row.companyId, requestId: row.id, kind, since }],
      skipDuplicates: true,
    });
    return count === 1;
  }

  // --- people -------------------------------------------------------------

  private async activeOf(
    userIds: readonly (string | null)[],
  ): Promise<string[]> {
    const wanted = [
      ...new Set(userIds.filter((id): id is string => Boolean(id))),
    ];
    if (!wanted.length) return [];
    const active = await this.prisma.user.findMany({
      where: { id: { in: wanted }, status: 'ACTIVE' },
      select: { id: true },
    });
    const ids = new Set(active.map((user) => user.id));
    return wanted.filter((id) => ids.has(id));
  }

  private async firstActive(
    userIds: readonly (string | null)[],
  ): Promise<string | null> {
    return (await this.activeOf(userIds))[0] ?? null;
  }

  /** Whoever ends or fixes it: the requester, or the stand-in their v2 step was handed to. */
  private requesterSideOf(row: Row): Promise<string | null> {
    return this.firstActive([row.stepHolderUserId, row.requesterId]);
  }

  /** The nearest head from this unit up who still works here and is not `person`. */
  private async headOver(
    orgUnitId: string | null,
    person: string | null,
  ): Promise<string | null> {
    if (!orgUnitId) return null;
    for (let up = 1; up <= MAX_LEVELS; up += 1) {
      const heads = await this.access.approverCandidatesOf(
        { type: 'supervisor', up },
        { requesterId: person ?? '', orgUnitId },
      );
      if (!heads.length) return null;
      const head = await this.firstActive(heads);
      if (head) return head;
    }
    return null;
  }

  private async headOfPerson(
    userId: string | null,
    companyId: string,
  ): Promise<string | null> {
    if (!userId) return null;
    const membership = await this.prisma.userCompany.findFirst({
      where: { userId, companyId },
      select: { orgUnitId: true },
    });
    return this.headOver(membership?.orgUnitId ?? null, userId);
  }

  private async nameOf(userId: string | null): Promise<string> {
    if (!userId) return '';
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { displayName: true, username: true },
    });
    return user?.displayName || user?.username || '';
  }

  private async teamNameOf(orgUnitId: string | null): Promise<string> {
    if (!orgUnitId) return '';
    const team = await this.prisma.orgUnit.findUnique({
      where: { id: orgUnitId },
      select: { name: true },
    });
    return team?.name ?? '';
  }
}

/** Before acceptance each of these puts the request in front of somebody new. */
const RECEIVER_MOVES: readonly string[] = [
  'RECEIVER_CHANGED',
  'TRANSFERRED',
  'ASSIGNED',
  'HANDOVER',
];

/** Whether a v2 step of this scope is what put the request in `status`. */
function entersAs(scope: unknown, status: string | undefined): boolean {
  // A draft step reached again after submit reads as `returned` (`statusOnEntry`).
  return scope === status || (scope === 'draft' && status === 'returned');
}

function sentKey(requestId: string, kind: string, since: Date): string {
  return `${requestId}|${kind}|${since.getTime()}`;
}

function reasonOf(value: unknown): string {
  return typeof value === 'string' && value.trim()
    ? ` (เหตุผล: ${value.trim()})`
    : '';
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
