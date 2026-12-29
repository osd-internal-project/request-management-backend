import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Prisma } from '@prisma/client';
import { PrismaService } from '@request-management/share';
import { DomainEventsService } from '../events/domain-events.service';
import { DOMAIN_EVENTS } from '../events/event-catalog';
import { NotificationsService } from '../notifications/notifications.service';
import { backgroundTick } from '../common/background-tick';
import { nextRequestEventSeq } from '../requests/request-event-seq';
import { followsSlaRules, SLA_RULES } from '../requests/request-rules';
import type { WorkingCalendar } from './business-hours';
import { SlaService } from './sla.service';
import { AccessService } from '../access/access.service';

/** How often the clock is swept. Short enough to be useful, cheap to run. */
const DEFAULT_INTERVAL_MS = 60_000;
/** Clocks handled per query; the sweep keeps paging until none are left. */
const SWEEP_BATCH = 200;

const DEFAULT_TIERS = [100, 150];
/** Lead time for a type that sets no `slaWarnHours`. */
const DEFAULT_WARN_HOURS = 4;
/** Since 28 ธ.ค. 2569 such a type warns at this share of the budget instead (ข้อ 2). */
const DEFAULT_WARN_PERCENT = 75;

/** Clocks whose deadline is coming: a fixed one comes while it is paused too. */
const COUNTING_DOWN = [
  { state: 'running' },
  { state: 'paused', dueFixed: true },
] satisfies Prisma.SlaClockWhereInput[];

type NearClock = Prisma.SlaClockGetPayload<{ include: { request: true } }>;

type BreachedClock = Prisma.SlaClockGetPayload<{
  include: {
    request: {
      include: {
        requestType: true;
        approvalCases: { include: { steps: true } };
      };
    };
  };
}>;

type OverdueStep = Prisma.ApprovalStepGetPayload<{
  include: {
    case: {
      select: {
        id: true;
        companyId: true;
        subjectType: true;
        requestId: true;
        request: { select: { requestNo: true; slaRules: true } };
      };
    };
  };
}>;

/**
 * SUP-02 — nobody has to notice that a request went past its deadline.
 *
 * A plain interval rather than `@nestjs/schedule`: this needs one timer, and
 * adding a scheduling dependency for it would be a larger change than the
 * feature. `OnModuleDestroy` clears it so tests and shutdowns do not leak.
 *
 * `escalatedAt` is the guard against repeat alerts. Without it every sweep
 * would notify the same people again, and an escalation that arrives every
 * minute is one that gets muted — which is worse than none, because then the
 * genuinely late request is invisible too.
 */
@Injectable()
export class SlaMonitorService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(SlaMonitorService.name);
  private timer: NodeJS.Timeout | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
    private readonly domainEvents: DomainEventsService,
    private readonly config: ConfigService,
    private readonly sla: SlaService,
    private readonly access: AccessService,
  ) {}

  onModuleInit(): void {
    const interval =
      this.config.get<number>('slaSweepIntervalMs') ?? DEFAULT_INTERVAL_MS;

    // `0` disables the sweep — tests and one-off scripts boot the module
    // without wanting a background timer firing under them.
    if (interval <= 0) return;

    this.timer = setInterval(
      backgroundTick(this.logger, 'SUP-02 SLA sweep', () => this.sweep()),
      interval,
    );
    // Does not hold the process open on its own.
    this.timer.unref?.();
  }

  onModuleDestroy(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  /**
   * One pass over the clocks. Public so a test — or an operator — can run it
   * on demand instead of waiting for the interval.
   */
  async sweep(at = new Date()): Promise<{
    breached: number;
    warned: number;
    approvals: number;
    responseOverdue: number;
  }> {
    return {
      breached: await this.escalateBreached(at),
      warned: await this.warnNearDue(at),
      approvals: await this.escalateOverdueSteps(at),
      responseOverdue: await this.flagResponseOverdue(at),
    };
  }

  /**
   * CD-67 — a case past its response time with nobody on the receiving side
   * having acted. Flagged once (`responseBreachedAt`), and the people who
   * should have picked it up are told: the named receiver, whoever holds it,
   * and the head of the receiving team.
   */
  private async flagResponseOverdue(at: Date): Promise<number> {
    const clocks = await this.prisma.slaClock.findMany({
      where: {
        respondedAt: null,
        responseBreachedAt: null,
        responseDueAt: { lt: at },
        state: { in: ['running', 'paused'] },
      },
      include: {
        request: {
          select: {
            id: true,
            companyId: true,
            requestNo: true,
            severity: true,
            receiverUserId: true,
            assigneeUserId: true,
            receiverOrgUnitId: true,
          },
        },
      },
      take: 200,
    });

    // Heads of the receiving teams, in one query for the whole batch.
    const unitIds = [
      ...new Set(
        clocks
          .map((clock) => clock.request.receiverOrgUnitId)
          .filter((id): id is string => Boolean(id)),
      ),
    ];
    const heads = new Map(
      (unitIds.length
        ? await this.prisma.orgUnit.findMany({
            where: { id: { in: unitIds } },
            select: { id: true, managerUserId: true },
          })
        : []
      ).map((unit) => [unit.id, unit.managerUserId]),
    );

    for (const clock of clocks) {
      const request = clock.request;
      const recipients = [
        ...new Set(
          [
            request.receiverUserId,
            request.assigneeUserId,
            request.receiverOrgUnitId
              ? heads.get(request.receiverOrgUnitId)
              : null,
          ].filter((id): id is string => Boolean(id)),
        ),
      ];

      const flagged = await this.prisma.slaClock.updateMany({
        where: { requestId: clock.requestId, responseBreachedAt: null },
        data: { responseBreachedAt: at },
      });
      if (flagged.count !== 1) continue;

      for (const userId of recipients) {
        await this.notifications.slaResponseOverdue(
          userId,
          request.companyId,
          request.id,
          request.requestNo,
          request.severity,
        );
      }
      await this.recordEvent(request.id, 'sla.response_overdue', {
        recipients,
        at: at.toISOString(),
      });
    }

    if (clocks.length) {
      this.logger.warn(
        `CD-67: ${clocks.length} case(s) past their response time`,
      );
    }
    return clocks.length;
  }

  /**
   * Overdue clocks, tier by tier (`SlaConfig.escalatePercents`, default 100/150).
   * The clock keeps running — met or breached is decided when it stops.
   */
  private async escalateBreached(at: Date): Promise<number> {
    let total = 0;
    let after: string | undefined;

    for (;;) {
      const clocks = await this.prisma.slaClock.findMany({
        where: {
          OR: COUNTING_DOWN,
          dueAt: { lt: at },
          ...(after ? { id: { gt: after } } : {}),
        },
        include: {
          request: {
            include: {
              requestType: true,
              approvalCases: {
                where: { status: 'pending' },
                orderBy: { createdAt: 'desc' },
                take: 1,
                include: { steps: { orderBy: { stepNo: 'asc' } } },
              },
            },
          },
        },
        orderBy: { id: 'asc' },
        take: SWEEP_BATCH,
      });

      for (const clock of clocks) {
        const reached = await this.tiersReached(clock, at);
        if (reached > clock.escalationLevel) {
          await this.escalateOne(clock, reached, at);
          total += 1;
        }
      }

      if (clocks.length < SWEEP_BATCH) break;
      after = clocks[clocks.length - 1].id;
    }

    if (total)
      this.logger.warn(`SUP-02: escalated ${total} overdue request(s)`);
    return total;
  }

  /** How many configured tiers the clock has crossed; past due is always at least one. */
  private async tiersReached(clock: BreachedClock, at: Date): Promise<number> {
    const config = await this.prisma.slaConfig.findFirst({
      where: {
        companyId: clock.request.companyId,
        requestTypeCode: clock.request.typeCode,
      },
      select: { escalatePercents: true },
    });
    const tiers = [...(config?.escalatePercents ?? DEFAULT_TIERS)].sort(
      (a, b) => a - b,
    );
    const used = await this.sla.percentUsed(this.prisma, clock, at);
    if (used === null) return 1;
    return Math.max(tiers.filter((tier) => used >= tier).length, 1);
  }

  /** Holder, the approver it waits on, the requester, and one head per tier crossed. */
  private async escalateOne(
    clock: BreachedClock,
    reached: number,
    at: Date,
  ): Promise<void> {
    const request = clock.request;
    const holder = request.assigneeUserId ?? request.receiverUserId;
    const pending = request.approvalCases[0];
    const blocking =
      pending?.steps.find((step) => step.stepNo === pending.currentStep) ??
      null;

    // Tier k reaches the head k levels above the holder: 100% their team head, 150% the next.
    const heads: string[] = [];
    for (let tier = clock.escalationLevel + 1; tier <= reached; tier += 1) {
      if (holder)
        heads.push(...(await this.headAbove(holder, tier, request.companyId)));
      else heads.push(...(await this.headOfQueue(request, tier)));
    }

    const recipients = [
      ...new Set(
        [
          holder,
          ...(blocking?.candidateUserIds.length
            ? blocking.candidateUserIds
            : [blocking?.approverUserId]),
          request.requesterId,
          ...heads,
        ].filter((id): id is string => Boolean(id)),
      ),
    ];

    await this.prisma.slaClock.update({
      where: { requestId: clock.requestId },
      data: {
        escalationLevel: reached,
        breachedAt: clock.breachedAt ?? at,
        escalatedAt: at,
      },
    });

    for (const userId of recipients) {
      await this.notifications.slaBreached(
        userId,
        request.companyId,
        request.id,
        request.requestNo,
      );
    }

    await this.recordEscalation(request.id, recipients, at, reached);

    if (clock.escalationLevel === 0) {
      await this.domainEvents.emit({
        name: DOMAIN_EVENTS.slaBreached,
        payload: {
          company_id: request.companyId,
          request_id: request.id,
          request_no: request.requestNo,
          due_at: clock.dueAt.toISOString(),
        },
      });
    }
  }

  /**
   * Approval steps past their own deadline: tier 1 reminds the candidates,
   * tier 2 (half a budget later) also tells each candidate's head.
   */
  private async escalateOverdueSteps(at: Date): Promise<number> {
    let total = 0;
    let after: string | undefined;

    for (;;) {
      const steps = await this.prisma.approvalStep.findMany({
        where: {
          status: 'pending',
          dueAt: { lt: at },
          escalationLevel: { lt: 2 },
          case: { status: 'pending' },
          ...(after ? { id: { gt: after } } : {}),
        },
        include: {
          case: {
            select: {
              id: true,
              companyId: true,
              subjectType: true,
              requestId: true,
              request: { select: { requestNo: true, slaRules: true } },
            },
          },
        },
        orderBy: { id: 'asc' },
        take: SWEEP_BATCH,
      });

      for (const step of steps) {
        const reached = await this.stepTierReached(step, at);
        if (reached > step.escalationLevel) {
          await this.escalateStep(step, reached);
          total += 1;
        }
      }

      if (steps.length < SWEEP_BATCH) break;
      after = steps[steps.length - 1].id;
    }

    return total;
  }

  private async stepTierReached(step: OverdueStep, at: Date): Promise<number> {
    if (!step.dueAt || !step.slaHours) return 1;
    const typeCode =
      /^request:([^:]+)/.exec(step.case.subjectType)?.[1] ?? null;
    const secondTier = await this.sla.dueAfter(
      this.prisma,
      step.case.companyId,
      typeCode,
      step.slaHours / 2,
      step.dueAt,
      followsSlaRules(step.case.request ?? {}),
    );
    return secondTier && at >= secondTier ? 2 : 1;
  }

  private async escalateStep(
    step: OverdueStep,
    reached: number,
  ): Promise<void> {
    const candidates = step.candidateUserIds.length
      ? step.candidateUserIds
      : step.approverUserId
        ? [step.approverUserId]
        : [];
    const heads: string[] = [];
    if (reached >= 2) {
      for (const candidate of candidates)
        heads.push(
          ...(await this.headAbove(candidate, 1, step.case.companyId)),
        );
    }

    await this.prisma.approvalStep.update({
      where: { id: step.id },
      data: { escalationLevel: reached },
    });

    const link = {
      requestId: step.case.requestId,
      caseId: step.case.id,
      label: step.case.request?.requestNo ?? step.case.subjectType,
    };
    for (const userId of new Set(candidates)) {
      await this.notifications.approvalOverdue(
        userId,
        step.case.companyId,
        link,
        false,
      );
    }
    for (const userId of new Set(
      heads.filter((id) => !candidates.includes(id)),
    )) {
      await this.notifications.approvalOverdue(
        userId,
        step.case.companyId,
        link,
        true,
      );
    }
  }

  /** The head `up` levels above where this person sits; empty when the chart runs out. */
  private async headAbove(
    userId: string,
    up: number,
    companyId: string,
  ): Promise<string[]> {
    const membership = await this.prisma.userCompany.findFirst({
      where: { userId, companyId },
      select: { orgUnitId: true },
    });
    if (!membership?.orgUnitId) return [];
    return this.access.approverCandidatesOf(
      { type: 'supervisor', up },
      { requesterId: userId, orgUnitId: membership.orgUnitId },
    );
  }

  /**
   * Work waiting in a team's queue has no holder: the head `up` levels above it,
   * the team's own first (ข้อ 2, 28 ธ.ค. 2569). Nobody for a request from before,
   * or one sent to no team.
   */
  private async headOfQueue(
    request: { slaRules: number | null; receiverOrgUnitId: string | null },
    up: number,
  ): Promise<string[]> {
    if (!followsSlaRules(request) || !request.receiverOrgUnitId) return [];
    return this.access.approverCandidatesOf(
      { type: 'supervisor', up },
      // Nobody is ruled out: a head who raised it still runs the queue it is in.
      { requesterId: '', orgUnitId: request.receiverOrgUnitId },
    );
  }

  /** Approaching the deadline — a nudge to whoever holds the work, before it is a breach. */
  private async warnNearDue(at: Date): Promise<number> {
    const custom = await this.prisma.requestType.findMany({
      where: { slaWarnHours: { not: null } },
      distinct: ['slaWarnHours'],
      select: { slaWarnHours: true },
    });

    // One pass per distinct lead time; null is every type left on the default,
    // which counts hours for a request from before 28 ธ.ค. 2569 only.
    let total = await this.warnWithin(at, null);
    for (const { slaWarnHours } of custom) {
      total += await this.warnWithin(at, slaWarnHours);
    }
    return total + (await this.warnPastShare(at));
  }

  private async warnWithin(
    at: Date,
    warnHours: number | null,
  ): Promise<number> {
    const hours = warnHours ?? DEFAULT_WARN_HOURS;
    const horizon = new Date(at.getTime() + hours * 3_600_000);
    let total = 0;

    for (;;) {
      const clocks = await this.prisma.slaClock.findMany({
        where: {
          OR: COUNTING_DOWN,
          dueAt: { gte: at, lt: horizon },
          warnedAt: null,
          request: {
            requestType: { slaWarnHours: warnHours },
            ...(warnHours === null ? { slaRules: null } : {}),
          },
        },
        include: { request: true },
        take: SWEEP_BATCH,
      });

      for (const clock of clocks) await this.warnOne(clock, at);

      total += clocks.length;
      if (clocks.length < SWEEP_BATCH) break;
    }

    return total;
  }

  /**
   * Types with no lead time of their own: once `DEFAULT_WARN_PERCENT` of the budget
   * — or of the time to a fixed date — is used. Judged clock by clock, so it pages
   * by id: the ones not due a warning stay in the query.
   */
  private async warnPastShare(at: Date): Promise<number> {
    const calendars = new Map<string, WorkingCalendar>();
    let total = 0;
    let after: string | undefined;

    for (;;) {
      const clocks = await this.prisma.slaClock.findMany({
        where: {
          OR: COUNTING_DOWN,
          dueAt: { gte: at },
          warnedAt: null,
          request: {
            requestType: { slaWarnHours: null },
            slaRules: { gte: SLA_RULES },
          },
          ...(after ? { id: { gt: after } } : {}),
        },
        include: { request: { include: { requestType: true } } },
        orderBy: { id: 'asc' },
        take: SWEEP_BATCH,
      });

      for (const clock of clocks) {
        const { companyId } = clock.request;
        const calendar =
          calendars.get(companyId) ??
          (await this.sla.calendarOf(this.prisma, companyId));
        calendars.set(companyId, calendar);

        const used = await this.sla.percentUsed(
          this.prisma,
          clock,
          at,
          calendar,
        );
        if (used === null || used < DEFAULT_WARN_PERCENT) continue;
        await this.warnOne(clock, at);
        total += 1;
      }

      if (clocks.length < SWEEP_BATCH) break;
      after = clocks[clocks.length - 1].id;
    }

    return total;
  }

  /** Marks the clock warned, then tells the holder, or the head of the queue it is in. */
  private async warnOne(clock: NearClock, at: Date): Promise<void> {
    const { request, dueAt } = clock;
    await this.prisma.slaClock.update({
      where: { requestId: clock.requestId },
      data: { warnedAt: at },
    });

    const holder = request.assigneeUserId ?? request.receiverUserId;
    const recipients = holder ? [holder] : await this.headOfQueue(request, 1);
    for (const userId of recipients) {
      await this.notifications.slaWarning(
        userId,
        request.companyId,
        request.id,
        request.requestNo,
        { dueAt, at },
      );
    }

    await this.domainEvents.emit({
      name: DOMAIN_EVENTS.slaWarning,
      payload: {
        company_id: request.companyId,
        request_id: request.id,
        request_no: request.requestNo,
        due_at: dueAt.toISOString(),
      },
    });
  }

  /** The timeline must show that the system acted, not just the people. */
  private async recordEscalation(
    requestId: string,
    recipients: string[],
    at: Date,
    level: number,
  ): Promise<void> {
    await this.recordEvent(requestId, 'sla.escalated', {
      recipients,
      level,
      at: at.toISOString(),
    });
  }

  /** The timeline entry as the system; locks the row so `seq` cannot collide. */
  private async recordEvent(
    requestId: string,
    type: string,
    data: Record<string, unknown>,
  ): Promise<void> {
    await this.prisma.$transaction(async (prisma) => {
      await prisma.requestEvent.create({
        data: {
          requestId,
          seq: await nextRequestEventSeq(prisma, requestId),
          type,
          // No `actorId`: this was the system, and attributing it to a person
          // would put a name on the timeline who did nothing.
          actorLabel: 'system',
          data: data as Prisma.InputJsonValue,
        },
      });
    });
  }
}
