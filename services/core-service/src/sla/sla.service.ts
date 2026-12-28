import { Injectable } from '@nestjs/common';
import { PrismaService } from '@request-management/share';
import { Prisma } from '@prisma/client';
import type {
  Request,
  RequestSeverity,
  RequestStatus,
  RequestType,
  SlaClock,
  SlaCoverage,
} from '@prisma/client';
import { boundKeys } from '../requests/form-binding';
import { followsSlaRules, SLA_RULES } from '../requests/request-rules';
import {
  addWorkingMs,
  DEFAULT_CALENDAR,
  endOfNeededDay,
  workingMsBetween,
  type WorkingCalendar,
} from './business-hours';
import {
  readTerms,
  severityBudget,
  type ClockBudget,
  type ClockTerms,
} from './clock-terms';
import { readSeverityTargets, type SeverityTargets } from './severity';

const HOUR_MS = 60 * 60 * 1000;

/** What the clock needs to know about a request to pick its budget. */
export interface ClockSubject {
  /** The request's id — CD-240 looks up its service work order by it. */
  id?: string;
  companyId: string;
  typeCode: string;
  severity: RequestSeverity | null;
  refType: string | null;
  refId: string | null;
  requestType: { slaHours: number | null; slaCoverage: SlaCoverage };
}

type SubmittedRequest = Request & { requestType: RequestType };
type LoadedClock = SlaClock & { request: SubmittedRequest };

/** Judged: the work is finished and `met`/`breached` is on record. */
const JUDGED: readonly string[] = ['met', 'breached'];

/** A deadline moved further out is warned about, and escalated, afresh. */
const WARNINGS_AFRESH = { warnedAt: null, escalationLevel: 0 } as const;

/**
 * SUP-01 — the SLA clock.
 *
 * Created paused at submit and **starts when the work is accepted, or a head
 * hands it to somebody** (PO, 25 Sep 2026; a holder's own hand-on before that no
 * longer starts it, 25 Dec 2026): time before anyone owns it is not counted — unless
 * the type is set to `SlaStart.SUBMIT` (14 Dec 2026), when it runs from submit. It
 * pauses on return and hold, and resumes when the work is picked up again. That pause is the whole reason this is a clock and
 * not a deadline stamped once: time the requester spends fixing their own
 * paperwork is not time the approver kept them waiting, and counting it makes
 * every bounced request look like an approver failure.
 *
 * Elapsed time is kept in `accumulatedMs` and `dueAt` is recomputed on each
 * resume, so a request returned three times still owes exactly the hours its
 * type allows.
 *
 * D-09: the hours are configuration, per company per type. Never hardcoded —
 * and since 31 Aug 2026 so is *which hours count*: `SlaCoverage` decides
 * whether the clock runs around the clock, only inside the office window, or
 * only inside it on working days. `business-hours.ts` does that arithmetic.
 *
 * **The rules of 28 ธ.ค. 2569** (`followsSlaRules`) — a request submitted before
 * them has `slaRules`, `dueFixed` and `terms` null and takes none of this:
 *
 * - `terms` keeps the type's SLA of the first submit (`ClockTerms`).
 * - A clock with a `วันที่ต้องการ` has `dueFixed = true`: due at closing time of
 *   that day, running from submit, and only the requester changing the date moves
 *   it. It is still **paused** and resumed like any other, because the state and
 *   `accumulatedMs` record who the time was spent by; what a pause does not do is
 *   touch `dueAt`. So everything that asks "is it late?" reads a fixed clock by
 *   `dueAt` alone, `running` or `paused`: the monitor, `slaStatusOf` with its SQL
 *   twin, and `overdueClockWhere`. `breachedAt` on one is history, not a verdict —
 *   its date may have been moved out since.
 * - A fixed clock is judged when the work is finished, not when the result is
 *   accepted; `pausedAt` then holds the moment it was judged. Finished work coming
 *   back is why `pause` and `resume` accept a judged one.
 * - Nothing judges a judged clock again; sending the work back reopens it first.
 */
@Injectable()
export class SlaService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Creates the clock at submit. Paused for a `RECEIVE` type — the SLA counts from
   * its acceptance (D1), when `resume` starts it. A `SUBMIT` type and a case
   * type (CD-67) run from submit; every type with a response target gets that clock now.
   */
  async start(
    prisma: Prisma.TransactionClient,
    request: SubmittedRequest,
    at: Date,
  ): Promise<void> {
    if (followsSlaRules(request)) {
      await this.startUnderTerms(prisma, request, at);
      return;
    }

    const { hours, responseHours } = await this.budgetFor(prisma, request);

    if (hours === null) return;

    const { calendar, coverage } = await this.rulesFor(prisma, request);

    // CD-67 — the response clock is set once, at the first submit, and is
    // not paused by a return: "has anyone picked this up?" does not wait on
    // the requester.
    const responseDueAt =
      responseHours === null
        ? null
        : addWorkingMs(at, responseHours * HOUR_MS, calendar, coverage);
    // A case type counts its resolution time from submit, and so does a type set
    // to SUBMIT (14 Dec 2026); the rest wait for D1.
    const runsFromSubmit =
      responseHours !== null || request.requestType.slaStartsAt === 'SUBMIT';
    const dueAt = runsFromSubmit
      ? addWorkingMs(at, hours * HOUR_MS, calendar, coverage)
      : null;

    await prisma.slaClock.upsert({
      where: { requestId: request.id },
      update: {},
      create: {
        requestId: request.id,
        startedAt: at,
        responseDueAt,
        ...(dueAt
          ? { dueAt, state: 'running' }
          : // `dueAt` is a placeholder until `resume` computes it from the budget.
            { pausedAt: at, dueAt: at, state: 'paused' }),
      },
    });

    await prisma.request.update({
      where: { id: request.id },
      data: { dueAt },
    });
  }

  /** `start` under the rules of 28 ธ.ค. 2569: terms frozen, a wanted date first. */
  private async startUnderTerms(
    prisma: Prisma.TransactionClient,
    request: SubmittedRequest,
    at: Date,
  ): Promise<void> {
    const terms = await this.typeTerms(prisma, request, at);
    const budget = await this.budgetFor(prisma, request, terms);
    const neededBy = await this.neededByDue(prisma, request, terms, budget);
    if (neededBy) {
      await this.openClock(prisma, request.id, at, terms, {
        dueAt: neededBy,
        dueFixed: true,
      });
      return;
    }
    if (budget.hours === null) return;

    const { calendar, coverage } = await this.rulesFor(prisma, request, terms);
    const after = (hours: number) =>
      addWorkingMs(at, hours * HOUR_MS, calendar, coverage);
    await this.openClock(prisma, request.id, at, terms, {
      dueAt: runsFromSubmit(terms, budget) ? after(budget.hours) : null,
      dueFixed: false,
      responseDueAt:
        budget.responseHours === null ? null : after(budget.responseHours),
    });
  }

  /** Writes a new clock: running to `dueAt`, or paused until the work is accepted. */
  private async openClock(
    prisma: Prisma.TransactionClient,
    requestId: string,
    at: Date,
    terms: ClockTerms,
    due: { dueAt: Date | null; dueFixed: boolean; responseDueAt?: Date | null },
  ): Promise<void> {
    const { dueAt } = due;
    await prisma.slaClock.upsert({
      where: { requestId },
      update: {},
      create: {
        requestId,
        startedAt: at,
        responseDueAt: due.responseDueAt ?? null,
        dueFixed: due.dueFixed,
        terms: terms as unknown as Prisma.InputJsonObject,
        ...(dueAt
          ? { dueAt, state: 'running' }
          : { pausedAt: at, dueAt: at, state: 'paused' }),
      },
    });
    await prisma.request.update({ where: { id: requestId }, data: { dueAt } });
  }

  /**
   * The requester sent it again after a return (28 ธ.ค. 2569). The date they want
   * may have changed meanwhile, and that is the only time it can (plan §3.1):
   *
   * - with a date: due then, running at once. Moved further out, warnings start over.
   * - the date taken away: back to the type's hours less what is used; a type with
   *   no SLA has no clock again (`cancelled`).
   * - no date: a clock that counts from submit runs on at once; a `RECEIVE` type
   *   still waits for its acceptance.
   */
  async resubmitted(
    prisma: Prisma.TransactionClient,
    request: SubmittedRequest,
    at = new Date(),
  ): Promise<void> {
    if (!followsSlaRules(request)) return;

    const found = await prisma.slaClock.findUnique({
      where: { requestId: request.id },
    });
    if (!found) {
      await this.startByDateOnly(prisma, request, at);
      return;
    }

    const clock: LoadedClock = { ...found, request };
    const terms = readTerms(clock.terms);
    if (!terms) return;
    const budget = await this.budgetFor(prisma, request, terms);
    const neededBy = await this.neededByDue(prisma, request, terms, budget);
    const usedMs = await this.usedAt(prisma, clock, at);

    if (neededBy) {
      await this.setDue(prisma, request.id, neededBy, {
        state: 'running',
        dueFixed: true,
        startedAt: at,
        pausedAt: null,
        accumulatedMs: usedMs,
        ...(neededBy > clock.dueAt ? WARNINGS_AFRESH : {}),
      });
      return;
    }

    if (!clock.dueFixed) {
      if (clock.state === 'paused' && runsFromSubmit(terms, budget)) {
        await this.runOn(prisma, clock, at);
      }
      return;
    }

    if (budget.hours === null) {
      await this.setDue(prisma, request.id, null, {
        state: 'cancelled',
        dueFixed: false,
        pausedAt: null,
        accumulatedMs: usedMs,
      });
      return;
    }
    if (!runsFromSubmit(terms, budget)) {
      await this.setDue(prisma, request.id, null, {
        state: 'paused',
        dueFixed: false,
        pausedAt: at,
        dueAt: at,
        accumulatedMs: usedMs,
        // On a clock without a date it means late now; missing the old date is on the timeline.
        breachedAt: null,
        ...WARNINGS_AFRESH,
      });
      return;
    }
    const { calendar, coverage } = await this.rulesFor(prisma, request, terms);
    const dueAt = addWorkingMs(
      at,
      Math.max(budget.hours * HOUR_MS - usedMs, 0),
      calendar,
      coverage,
    );
    await this.setDue(prisma, request.id, dueAt, {
      state: 'running',
      dueFixed: false,
      startedAt: at,
      pausedAt: null,
      accumulatedMs: usedMs,
      ...(dueAt > at ? { breachedAt: null } : {}),
      ...(dueAt > clock.dueAt ? WARNINGS_AFRESH : {}),
    });
  }

  /**
   * No clock because the type had no SLA at the first submit. Whatever the type
   * says since then, only a date gives this request one.
   */
  private async startByDateOnly(
    prisma: Prisma.TransactionClient,
    request: SubmittedRequest,
    at: Date,
  ): Promise<void> {
    if (!request.neededByDate) return;
    const terms: ClockTerms = {
      ...(await this.typeTerms(prisma, request, at)),
      hours: null,
      targets: null,
    };
    const budget = await this.budgetFor(prisma, request, terms);
    const dueAt = await this.neededByDue(prisma, request, terms, budget);
    if (dueAt) {
      await this.openClock(prisma, request.id, at, terms, {
        dueAt,
        dueFixed: true,
      });
    }
  }

  /** The clock and `Request.dueAt`, which the lists sort by, say the same date. */
  private async setDue(
    prisma: Prisma.TransactionClient,
    requestId: string,
    dueAt: Date | null,
    data: Prisma.SlaClockUpdateInput,
  ): Promise<void> {
    await prisma.slaClock.update({
      where: { requestId },
      data: { ...data, ...(dueAt ? { dueAt } : {}) },
    });
    await prisma.request.update({ where: { id: requestId }, data: { dueAt } });
  }

  /**
   * What the clock does when the request lands on `status` (ข้อ 9, 28 ธ.ค. 2569):
   * it runs through the work and every approval, and stops while the requester
   * holds the next move. Finishing the work judges a fixed deadline. For the moves
   * that left the clock alone before; does nothing for an older request.
   */
  async landedOn(
    prisma: Prisma.TransactionClient,
    requestId: string,
    status: RequestStatus,
    at = new Date(),
  ): Promise<void> {
    const clock = await prisma.slaClock.findUnique({
      where: { requestId },
      include: { request: { select: { slaRules: true } } },
    });
    if (!clock || !followsSlaRules(clock.request)) return;

    switch (status) {
      case 'draft':
      case 'returned':
        return this.pause(prisma, requestId, at);
      case 'in_progress':
        return this.resume(prisma, requestId, at);
      case 'completed':
      case 'approved':
        return clock.dueFixed
          ? this.stop(prisma, requestId, 'met', at)
          : this.pause(prisma, requestId, at);
      default:
        return undefined;
    }
  }

  /**
   * An advance (FI05) paid in full: what accounting promised is done, so its clock
   * is judged now and the requester's clearing is not counted (ข้อ 11, 28 ธ.ค. 2569).
   */
  async paid(
    prisma: Prisma.TransactionClient,
    requestId: string,
    at = new Date(),
  ): Promise<void> {
    const request = await prisma.request.findUnique({
      where: { id: requestId },
      select: { slaRules: true },
    });
    if (request && followsSlaRules(request)) {
      await this.stop(prisma, requestId, 'met', at);
    }
  }

  /**
   * A full payment of an advance was voided: it is owed again, so the clock `paid`
   * judged runs on from the time already used.
   */
  async paymentVoided(
    prisma: Prisma.TransactionClient,
    requestId: string,
    at = new Date(),
  ): Promise<void> {
    const request = await prisma.request.findUnique({
      where: { id: requestId },
      select: { slaRules: true },
    });
    if (request && followsSlaRules(request)) {
      await this.reopen(prisma, requestId, at);
    }
  }

  /**
   * The work went to somebody else: they get a near-due warning of their own (ข้อ 2,
   * 28 ธ.ค. 2569). For every hand-over, before or after acceptance; not for a
   * decline, which returns it to somebody already told.
   */
  async handedOver(
    prisma: Prisma.TransactionClient,
    requestId: string,
  ): Promise<void> {
    await prisma.slaClock.updateMany({
      where: {
        requestId,
        warnedAt: { not: null },
        request: { slaRules: { gte: SLA_RULES } },
      },
      data: { warnedAt: null },
    });
  }

  /** Stops the clock while the request is back with its requester. */
  async pause(
    prisma: Prisma.TransactionClient,
    requestId: string,
    at = new Date(),
  ): Promise<void> {
    const clock = await prisma.slaClock.findUnique({
      where: { requestId },
      include: { request: { include: { requestType: true } } },
    });
    if (!clock) return;
    if (clock.dueFixed && JUDGED.includes(clock.state)) {
      // Finished work the requester has to fix: open again, its date still coming.
      await prisma.slaClock.update({
        where: { requestId },
        data: { state: 'paused', pausedAt: at },
      });
      return;
    }
    if (clock.state !== 'running') return;

    const { calendar, coverage } = await this.rulesFor(
      prisma,
      clock.request,
      readTerms(clock.terms),
    );

    // Working time, not wall time: a request that ran over a weekend under
    // `H8X5` has spent none of its budget, and charging it would make every
    // Friday ticket look slower than the same ticket raised on a Tuesday.
    const ran = workingMsBetween(clock.startedAt, at, calendar, coverage);

    await prisma.slaClock.update({
      where: { requestId },
      data: {
        state: 'paused',
        pausedAt: at,
        accumulatedMs: Number(clock.accumulatedMs) + Math.max(ran, 0),
      },
    });
  }

  /**
   * Resumes after a resubmit, with the budget it had left.
   *
   * Recomputed from `accumulatedMs` rather than shifted by the length of the
   * pause: under a working-hours coverage the two are different numbers, and
   * shifting by wall time would hand back the weekend as extra budget.
   */
  async resume(
    prisma: Prisma.TransactionClient,
    requestId: string,
    at = new Date(),
  ): Promise<void> {
    const clock = await prisma.slaClock.findUnique({
      where: { requestId },
      include: { request: { include: { requestType: true } } },
    });
    if (!clock?.pausedAt) return;
    if (
      clock.state !== 'paused' &&
      !(clock.dueFixed && JUDGED.includes(clock.state))
    ) {
      return;
    }

    await this.runOn(prisma, clock, at);
  }

  /**
   * Finished work sent back by its requester: the judged clock runs again from
   * the time already used, and the wait for the requester is not charged (user
   * decision 23 ธ.ค. 2569). The next `stop` judges it afresh; a deadline missed
   * before stays on record in `breachedAt`.
   */
  async reopen(
    prisma: Prisma.TransactionClient,
    requestId: string,
    at = new Date(),
  ): Promise<void> {
    const clock = await prisma.slaClock.findUnique({
      where: { requestId },
      include: { request: { include: { requestType: true } } },
    });
    if (!clock || !['met', 'breached', 'paused'].includes(clock.state)) return;

    await this.runOn(prisma, clock, at);
  }

  /** Runs a stopped clock from `at` with the budget `accumulatedMs` has left. */
  private async runOn(
    prisma: Prisma.TransactionClient,
    clock: LoadedClock,
    at: Date,
  ): Promise<void> {
    const { requestId } = clock;
    if (clock.dueFixed) {
      await prisma.slaClock.update({
        where: { requestId },
        data: { state: 'running', pausedAt: null, startedAt: at },
      });
      return;
    }

    const terms = readTerms(clock.terms);
    const { hours } = await this.budgetFor(prisma, clock.request, terms);

    if (hours === null) return;

    const { calendar, coverage } = await this.rulesFor(
      prisma,
      clock.request,
      terms,
    );

    const remaining = Math.max(
      hours * HOUR_MS - Number(clock.accumulatedMs),
      0,
    );
    const dueAt = addWorkingMs(at, remaining, calendar, coverage);

    await prisma.slaClock.update({
      where: { requestId },
      data: { state: 'running', pausedAt: null, startedAt: at, dueAt },
    });

    await prisma.request.update({ where: { id: requestId }, data: { dueAt } });
  }

  /** Working time used by `at`: the stretches already closed plus the one running. */
  private async usedAt(
    prisma: Prisma.TransactionClient,
    clock: LoadedClock,
    at: Date,
  ): Promise<number> {
    const before = Number(clock.accumulatedMs);
    if (clock.state !== 'running') return before;
    const { calendar, coverage } = await this.rulesFor(
      prisma,
      clock.request,
      readTerms(clock.terms),
    );
    return (
      before +
      Math.max(workingMsBetween(clock.startedAt, at, calendar, coverage), 0)
    );
  }

  /**
   * Ends the clock for good. `met`/`breached` is judged from the working time
   * actually used against the budget, so paused approval time never counts — or,
   * for a fixed deadline, from the date alone. Since 28 ธ.ค. 2569 only a clock
   * still open is judged: closing after a verdict leaves the verdict.
   */
  async stop(
    prisma: Prisma.TransactionClient,
    requestId: string,
    outcome: 'met' | 'cancelled' = 'met',
    at = new Date(),
  ): Promise<void> {
    const clock = await prisma.slaClock.findUnique({
      where: { requestId },
      include: { request: { include: { requestType: true } } },
    });
    if (!clock) return;

    if (outcome === 'cancelled') {
      await prisma.slaClock.update({
        where: { requestId },
        data: { state: 'cancelled', pausedAt: null },
      });
      return;
    }

    if (
      followsSlaRules(clock.request) &&
      !['running', 'paused'].includes(clock.state)
    ) {
      return;
    }

    const used = await this.usedAt(prisma, clock, at);
    const { hours } = clock.dueFixed
      ? { hours: null }
      : await this.budgetFor(prisma, clock.request, readTerms(clock.terms));
    const breached = hours === null ? at > clock.dueAt : used > hours * HOUR_MS;

    await prisma.slaClock.update({
      where: { requestId },
      data: {
        state: breached ? 'breached' : 'met',
        // `overrunMs` of a fixed deadline is measured to here.
        pausedAt: clock.dueFixed ? at : null,
        accumulatedMs: used,
        ...(breached && !clock.breachedAt ? { breachedAt: at } : {}),
      },
    });
  }

  /**
   * How much working time a clock judged late ran past its budget — the figure
   * `stop()` judged by, so the badge stays fixed after the work ends. Null when
   * the clock is not `breached` or the type has no hour budget. Past a fixed
   * deadline it is the working time from that date to the finish.
   */
  async overrunMs(
    subject: ClockSubject,
    clock: {
      state: string;
      accumulatedMs: number | bigint;
      dueFixed?: boolean | null;
      dueAt?: Date;
      pausedAt?: Date | null;
    },
    prisma: Prisma.TransactionClient = this.prisma,
  ): Promise<number | null> {
    if (clock.state !== 'breached') return null;
    const terms = await this.termsOf(prisma, subject, clock);
    if (clock.dueFixed) {
      if (!clock.dueAt || !clock.pausedAt) return null;
      const { calendar, coverage } = await this.rulesFor(
        prisma,
        subject,
        terms,
      );
      return workingMsBetween(clock.dueAt, clock.pausedAt, calendar, coverage);
    }
    const { hours } = await this.budgetFor(prisma, subject, terms);
    if (hours === null) return null;
    return Math.max(Number(clock.accumulatedMs) - hours * HOUR_MS, 0);
  }

  /**
   * What a stopped clock still owes, for the `หยุด / เหลือ` badge (Jira shows a
   * paused SLA's remaining time the same way). Negative once past the budget.
   * `started` is false for a clock created paused that no one has picked up yet.
   * Null for a fixed deadline, which a stop does not put off.
   */
  async pausedBudget(
    subject: ClockSubject,
    clock: {
      state: string;
      accumulatedMs: number | bigint;
      startedAt: Date;
      pausedAt: Date | null;
      dueFixed?: boolean | null;
    },
    prisma: Prisma.TransactionClient = this.prisma,
  ): Promise<{
    budgetMs: number;
    remainingMs: number;
    started: boolean;
  } | null> {
    if (clock.state !== 'paused' || clock.dueFixed) return null;
    const terms = await this.termsOf(prisma, subject, clock);
    const { hours } = await this.budgetFor(prisma, subject, terms);
    if (hours === null) return null;
    const budgetMs = hours * HOUR_MS;
    // start() creates a waiting clock with pausedAt = startedAt; resume() moves startedAt on.
    const started =
      clock.accumulatedMs > 0 ||
      clock.pausedAt?.getTime() !== clock.startedAt.getTime();
    return {
      budgetMs,
      remainingMs: budgetMs - Number(clock.accumulatedMs),
      started,
    };
  }

  /** The terms of a clock the caller selected without them; no lookup for an older one. */
  private async termsOf(
    prisma: Prisma.TransactionClient,
    subject: ClockSubject,
    clock: { dueFixed?: boolean | null },
  ): Promise<ClockTerms | null> {
    if (clock.dueFixed == null || !subject.id) return null;
    const row = await prisma.slaClock.findUnique({
      where: { requestId: subject.id },
      select: { terms: true },
    });
    return readTerms(row?.terms);
  }

  /**
   * Working time used as a % of the budget; null for a type with no SLA. For a
   * fixed deadline, the share of the working time from submit to that date gone by,
   * paused or not.
   */
  async percentUsed(
    prisma: Prisma.TransactionClient,
    clock: LoadedClock,
    at = new Date(),
    /** Already read by a sweep going over many clocks of one company. */
    calendar?: WorkingCalendar,
  ): Promise<number | null> {
    const terms = readTerms(clock.terms);
    if (clock.dueFixed) {
      const rules = await this.rulesFor(prisma, clock.request, terms, calendar);
      const from = terms ? new Date(terms.since) : clock.startedAt;
      return shareGone(from, clock.dueAt, at, rules);
    }

    const { hours } = await this.budgetFor(prisma, clock.request, terms);
    if (!hours) return null;

    const rules = await this.rulesFor(prisma, clock.request, terms, calendar);
    const ran =
      clock.state === 'running'
        ? Math.max(
            workingMsBetween(
              clock.startedAt,
              at,
              rules.calendar,
              rules.coverage,
            ),
            0,
          )
        : 0;
    return ((Number(clock.accumulatedMs) + ran) / (hours * HOUR_MS)) * 100;
  }

  /**
   * When an approval level with `hours` runs out, on the company's working calendar
   * and the hours the type is covered in (G7, 28 ธ.ค. 2569: a type with no
   * `SlaConfig` row counted around the clock). `followsType` false keeps that older
   * reading, for the second reminder of a request from before.
   */
  async dueAfter(
    prisma: Prisma.TransactionClient,
    companyId: string,
    typeCode: string | null,
    hours: number | null,
    at = new Date(),
    followsType = true,
  ): Promise<Date | null> {
    if (!hours) return null;
    const type =
      followsType && typeCode
        ? await prisma.requestType.findUnique({
            where: { code: typeCode },
            select: { slaCoverage: true },
          })
        : null;
    const { calendar, coverage } = await this.rulesFor(prisma, {
      companyId,
      typeCode: typeCode ?? '',
      severity: null,
      refType: null,
      refId: null,
      requestType: {
        slaHours: null,
        slaCoverage: type?.slaCoverage ?? 'H24X7',
      },
    });
    return addWorkingMs(at, hours * HOUR_MS, calendar, coverage);
  }

  /**
   * CD-67 — the first sign of life from the receiving side: accepted,
   * assigned, or a comment by anyone but the requester. Only the first counts;
   * late is recorded as a breach even if the sweep has not run yet.
   */
  async markResponded(
    requestId: string,
    at = new Date(),
    prisma: Prisma.TransactionClient = this.prisma,
  ): Promise<void> {
    const clock = await prisma.slaClock.findUnique({ where: { requestId } });
    if (!clock?.responseDueAt || clock.respondedAt) return;

    await prisma.slaClock.update({
      where: { requestId },
      data: {
        respondedAt: at,
        ...(at > clock.responseDueAt && !clock.responseBreachedAt
          ? { responseBreachedAt: at }
          : {}),
      },
    });
  }

  /**
   * D-09: hours from `SlaConfig` for this company and type, falling back to
   * the type's own default. `null` means this type has no SLA at all, which is
   * different from "zero hours".
   *
   * CD-67: a type whose config carries severity targets is a case type — its
   * resolution budget and its response budget come from the request's
   * severity. A case submitted without one (only possible for rows older than
   * the rule) falls back to `hours` and gets no response clock.
   */
  private async budgetFor(
    prisma: Prisma.TransactionClient,
    subject: ClockSubject,
    /** The type's levels as frozen on the clock; null reads them live. */
    terms: ClockTerms | null = null,
  ): Promise<ClockBudget> {
    // CD-240 — a service work order is held to its entitlement's levels;
    // CD-151 — a case raised against a contract with service levels to the
    // contract's targets; either before the type's.
    const contracted = await this.committedLevels(prisma, subject);
    if (contracted && subject.severity) {
      return severityBudget(contracted.targets, subject.severity);
    }
    if (terms) {
      return terms.targets && subject.severity
        ? severityBudget(terms.targets, subject.severity)
        : { hours: terms.hours, responseHours: null, bySeverity: false };
    }
    const config = await prisma.slaConfig.findFirst({
      where: {
        companyId: subject.companyId,
        requestTypeCode: subject.typeCode,
      },
    });

    const targets = readSeverityTargets(config?.severityTargets);
    if (targets && subject.severity) {
      return severityBudget(targets, subject.severity);
    }
    return {
      hours: config?.hours ?? subject.requestType.slaHours,
      responseHours: null,
      bySeverity: false,
    };
  }

  /**
   * The type's SLA now, to freeze on a new clock. A case type is set up in
   * `SlaConfig`; any other type is what its own screen shows — a config row left
   * from when it was a case type no longer decides (G6, 28 ธ.ค. 2569).
   */
  private async typeTerms(
    prisma: Prisma.TransactionClient,
    request: SubmittedRequest,
    at: Date,
  ): Promise<ClockTerms> {
    const type = request.requestType;
    const config = await prisma.slaConfig.findFirst({
      where: {
        companyId: request.companyId,
        requestTypeCode: request.typeCode,
      },
    });
    const targets = readSeverityTargets(config?.severityTargets);
    return {
      hours: (targets ? config?.hours : null) ?? type.slaHours,
      coverage: (targets ? config?.coverage : null) ?? type.slaCoverage,
      startsAt: type.slaStartsAt,
      targets,
      since: at.toISOString(),
    };
  }

  /**
   * The deadline `วันที่ต้องการ` sets, or null when the SLA is counted: no date, a
   * case (its severity decides), or a disbursement form, which keeps the date for
   * the money and not for the clock.
   */
  private async neededByDue(
    prisma: Prisma.TransactionClient,
    request: SubmittedRequest,
    terms: ClockTerms,
    budget: ClockBudget,
  ): Promise<Date | null> {
    if (!request.neededByDate || budget.bySeverity) return null;
    if (await this.asksForMoney(prisma, request)) return null;
    const calendar = await this.calendarOf(prisma, request.companyId);
    return endOfNeededDay(request.neededByDate, calendar, terms.coverage);
  }

  /** FI05, FI06: a field of the form — the request's own or a v2 step's — feeds การเบิก. */
  private async asksForMoney(
    prisma: Prisma.TransactionClient,
    request: SubmittedRequest,
  ): Promise<boolean> {
    const steps = request.flowVersionId
      ? await prisma.requestFlowStep.findMany({
          where: { flowVersionId: request.flowVersionId },
          select: { formSchema: true },
        })
      : [];
    const snapshot = request.typeSnapshot as { formSchema?: unknown } | null;
    return [
      snapshot?.formSchema ?? request.requestType.formSchema,
      ...steps.map((step) => step.formSchema),
    ].some((schema) => boundKeys(schema, 'disbursement').size > 0);
  }

  /** The levels this request is held to by an entitlement or a contract. */
  private async committedLevels(
    prisma: Prisma.TransactionClient,
    subject: ClockSubject,
  ): Promise<{
    targets: SeverityTargets;
    coverage: SlaCoverage | null;
  } | null> {
    return (
      (await this.entitlementLevels(prisma, subject)) ??
      (await this.contractLevels(prisma, subject))
    );
  }

  /**
   * CD-240 — a service work order's entitlement (CD-237): the one confirmed,
   * or the one suggested until then; none once it is confirmed as billed.
   * Null for any other request, or when the entitlement records no
   * per-severity times.
   */
  private async entitlementLevels(
    prisma: Prisma.TransactionClient,
    subject: ClockSubject,
  ): Promise<{
    targets: SeverityTargets;
    coverage: SlaCoverage | null;
  } | null> {
    if (!subject.id || !subject.severity) return null;
    const order = await prisma.serviceWorkOrder.findUnique({
      where: { requestId: subject.id },
      select: {
        billing: true,
        entitlementId: true,
        suggestedEntitlementId: true,
      },
    });
    // a job confirmed as billed is not under the cover: the type's levels
    if (!order || order.billing === 'billable') return null;
    const entitlementId = order.entitlementId ?? order.suggestedEntitlementId;
    if (!entitlementId) return null;
    const entitlement = await prisma.serviceEntitlement.findUnique({
      where: { id: entitlementId },
      select: { severityTargets: true, coverage: true },
    });
    const targets = readSeverityTargets(entitlement?.severityTargets);
    if (!targets) return null;
    return { targets, coverage: entitlement?.coverage ?? null };
  }

  /**
   * CD-240 — the levels a request is held to changed after its clock began
   * (a service work order opened on it, or its entitlement confirmed): the
   * deadlines are worked out again under them. The working time already used
   * stays used; a response already given stays given. A fixed deadline stays too.
   */
  async retarget(
    prisma: Prisma.TransactionClient,
    requestId: string,
    at = new Date(),
  ): Promise<void> {
    const clock = await prisma.slaClock.findUnique({
      where: { requestId },
      include: { request: { include: { requestType: true } } },
    });
    if (!clock || !['running', 'paused'].includes(clock.state)) return;
    const terms = readTerms(clock.terms);
    const { hours, responseHours } = await this.budgetFor(
      prisma,
      clock.request,
      terms,
    );
    if (hours === null) return;
    const { calendar, coverage } = await this.rulesFor(
      prisma,
      clock.request,
      terms,
    );
    const data: Prisma.SlaClockUpdateInput = {};
    if (responseHours !== null && !clock.respondedAt) {
      const from = clock.request.submittedAt ?? clock.startedAt;
      data.responseDueAt = addWorkingMs(
        from,
        responseHours * HOUR_MS,
        calendar,
        coverage,
      );
    }
    let dueAt: Date | null = null;
    if (clock.state === 'running' && !clock.dueFixed) {
      const ran = Math.max(
        workingMsBetween(clock.startedAt, at, calendar, coverage),
        0,
      );
      const used = Number(clock.accumulatedMs) + ran;
      dueAt = addWorkingMs(
        at,
        Math.max(hours * HOUR_MS - used, 0),
        calendar,
        coverage,
      );
      Object.assign(data, { startedAt: at, accumulatedMs: used, dueAt });
    }
    if (!Object.keys(data).length) return;
    await prisma.slaClock.update({ where: { requestId }, data });
    if (dueAt) {
      await prisma.request.update({
        where: { id: requestId },
        data: { dueAt },
      });
    }
  }

  /**
   * CD-151 — the service levels a contract commits us to, when this request
   * is a case with a severity raised against that contract (by its number or
   * id, as CD-67 cases are). Null otherwise, or when the contract records no
   * levels.
   */
  private async contractLevels(
    prisma: Prisma.TransactionClient,
    subject: ClockSubject,
  ): Promise<{
    targets: SeverityTargets;
    coverage: SlaCoverage | null;
  } | null> {
    if (!subject.severity || subject.refType !== 'contract' || !subject.refId) {
      return null;
    }
    const contract = await prisma.customerContract.findFirst({
      where: {
        companyId: subject.companyId,
        OR: [{ contractNo: subject.refId }, { id: subject.refId }],
      },
      select: {
        terms: { select: { serviceLevels: true, serviceCoverage: true } },
      },
    });
    const targets = readSeverityTargets(contract?.terms?.serviceLevels);
    if (!targets) return null;
    return { targets, coverage: contract?.terms?.serviceCoverage ?? null };
  }

  /** CD-67 — every case type of a company with its targets, for the submit screen. */
  async caseTargetsOf(
    companyId: string,
  ): Promise<Map<string, SeverityTargets>> {
    const configs = await this.prisma.slaConfig.findMany({
      where: { companyId, NOT: { severityTargets: { equals: Prisma.DbNull } } },
      select: { requestTypeCode: true, severityTargets: true },
    });
    const result = new Map<string, SeverityTargets>();
    for (const config of configs) {
      const targets = readSeverityTargets(config.severityTargets);
      if (targets) result.set(config.requestTypeCode, targets);
    }
    return result;
  }

  /**
   * CD-67 — makes a type a case type in one company (targets), or stops it
   * being one (null). Written from A2 alongside the type, in its transaction.
   *
   * A company with no config row gets one: `hours` and `coverage` are copied
   * from the type so its flat clock — used only by a request with no severity,
   * i.e. none once this is a case type — reads the same as before. An existing
   * row takes the type's coverage too: the clock reads coverage from this row,
   * and the screen editing the targets is the one showing the type's coverage.
   *
   * Returns the targets it replaced, for the caller's audit entry.
   */
  async setSeverityTargets(
    prisma: Prisma.TransactionClient,
    companyId: string,
    type: { code: string; slaHours: number | null; slaCoverage: SlaCoverage },
    targets: SeverityTargets | null,
    actorId: string,
  ): Promise<SeverityTargets | null> {
    const before = await prisma.slaConfig.findFirst({
      where: { companyId, requestTypeCode: type.code },
      select: { severityTargets: true },
    });
    const previous = readSeverityTargets(before?.severityTargets);

    if (!targets) {
      if (previous) {
        await prisma.slaConfig.updateMany({
          where: { companyId, requestTypeCode: type.code },
          data: { severityTargets: Prisma.DbNull, updatedBy: actorId },
        });
      }
      return previous;
    }
    const json = targets as unknown as Prisma.InputJsonValue;
    await prisma.slaConfig.upsert({
      where: {
        companyId_requestTypeCode: { companyId, requestTypeCode: type.code },
      },
      create: {
        companyId,
        requestTypeCode: type.code,
        hours: type.slaHours ?? targets.low.resolutionHours,
        coverage: type.slaCoverage,
        severityTargets: json,
        updatedBy: actorId,
      },
      update: {
        coverage: type.slaCoverage,
        severityTargets: json,
        updatedBy: actorId,
      },
    });
    return previous;
  }

  /** CD-67 — whether this company treats the type as a case (severity required). */
  async isCaseType(
    companyId: string,
    typeCode: string,
    prisma: Prisma.TransactionClient = this.prisma,
  ): Promise<boolean> {
    const config = await prisma.slaConfig.findFirst({
      where: { companyId, requestTypeCode: typeCode },
      select: { severityTargets: true },
    });
    return readSeverityTargets(config?.severityTargets) !== null;
  }

  /**
   * The two things that decide *which* time counts: the company's working
   * window and the coverage this type is configured for.
   */
  private async rulesFor(
    prisma: Prisma.TransactionClient,
    subject: ClockSubject,
    terms: ClockTerms | null = null,
    known?: WorkingCalendar,
  ): Promise<{ calendar: WorkingCalendar; coverage: SlaCoverage }> {
    const { companyId, typeCode } = subject;
    const [config, calendar, contracted] = await Promise.all([
      terms
        ? null
        : prisma.slaConfig.findFirst({
            where: { companyId, requestTypeCode: typeCode },
          }),
      known ?? this.calendarOf(prisma, companyId),
      this.committedLevels(prisma, subject),
    ]);

    return {
      calendar,
      // CD-151 — the contract's coverage (24×7 support, office hours) first
      coverage:
        contracted?.coverage ??
        terms?.coverage ??
        config?.coverage ??
        subject.requestType.slaCoverage,
    };
  }

  /**
   * The company's working hours and holidays, always as they are now. A company
   * with no calendar row falls back to 08:30–17:30 Mon–Fri rather than to "no
   * window", because a missing calendar means nobody has set one yet, not that the
   * office never closes.
   */
  async calendarOf(
    prisma: Prisma.TransactionClient,
    companyId: string,
  ): Promise<WorkingCalendar> {
    const stored = await prisma.holidayCalendar.findUnique({
      where: { companyId },
    });
    if (!stored) return DEFAULT_CALENDAR;
    return {
      workdayStartMinute: stored.workdayStartMinute,
      workdayEndMinute: stored.workdayEndMinute,
      breakStartMinute: stored.breakStartMinute,
      breakEndMinute: stored.breakEndMinute,
      workingWeekdays: stored.workingWeekdays,
      holidays: Array.isArray(stored.holidays)
        ? (stored.holidays as unknown[]).filter(
            (day): day is string => typeof day === 'string',
          )
        : [],
      timeZone: DEFAULT_CALENDAR.timeZone,
    };
  }
}

/** A case and a `SUBMIT` type count from submit; the rest wait for acceptance (D1). */
function runsFromSubmit(terms: ClockTerms, budget: ClockBudget): boolean {
  return budget.responseHours !== null || terms.startsAt === 'SUBMIT';
}

/**
 * How much of the working time between `from` and `due` is gone, in %. A date
 * whose whole span holds no working time (sent Friday night for Saturday) is
 * measured by plain time instead.
 */
function shareGone(
  from: Date,
  due: Date,
  at: Date,
  { calendar, coverage }: { calendar: WorkingCalendar; coverage: SlaCoverage },
): number {
  const whole = workingMsBetween(from, due, calendar, coverage);
  if (whole > 0) {
    return (workingMsBetween(from, at, calendar, coverage) / whole) * 100;
  }
  const plain = due.getTime() - from.getTime();
  return plain > 0 ? ((at.getTime() - from.getTime()) / plain) * 100 : 100;
}
