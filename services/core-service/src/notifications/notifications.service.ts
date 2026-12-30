import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import {
  AppError,
  PrismaService,
  paginated,
  toSkipTake,
} from '@request-management/share';
import type { PageQueryDto, Principal } from '@request-management/share';
import type { ApprovalCase, ApprovalStep, Prisma } from '@prisma/client';
import { bangkokDateTime, timeLeft } from './deadline-text';
import { NotificationTransport } from './notification-transport';
import {
  handOverRecipients,
  type HandOverAction,
  type HandOverFacts,
} from '../requests/request-hand-over';
import { awaitsAcceptance } from '../requests/request-rules';
import { TEAMS_CLIENT, type TeamsClient } from './teams/teams-client';
import {
  emailSignature,
  renderTemplate,
  templateOf,
} from './notification-templates';
import {
  ticketEventType,
  type TicketNotice,
  type TicketReminderEvent,
} from './coordination-notification-rules';
import {
  DEFAULT_DIGEST_HOUR,
  DIGESTIBLE,
  NOTIFICATION_CATEGORIES,
  categoryOf,
  settingOf,
  type CategorySetting,
  type NotificationCategory,
} from './notification-categories';

type CaseWithSteps = ApprovalCase & { steps: ApprovalStep[] };

/** CD-67 levels as the message reads them. */
const HAND_OVER_ACTION_LABELS: Record<HandOverAction, string> = {
  submit: 'ส่งคำขอ',
  receive: 'รับเรื่อง',
  assign: 'โอนงาน',
  transfer: 'มอบหมายงาน',
  change_receiver: 'เปลี่ยนผู้รับ',
  advance: 'เลื่อนขั้นงาน',
  complete: 'ดำเนินการเสร็จ',
  return: 'ส่งกลับให้แก้ไข',
  reopen: 'ส่งกลับให้แก้งาน',
  approval: 'อนุมัติ',
};

const REQUEST_STATUS_LABELS: Record<string, string> = {
  draft: 'ร่าง',
  returned: 'ส่งกลับให้แก้ไข',
  submitted: 'ส่งแล้ว รอรับเรื่อง',
  in_progress: 'กำลังดำเนินการ',
  on_hold: 'พักงาน',
  completed: 'ดำเนินการเสร็จ รอปิดคำขอ',
  approved: 'อนุมัติแล้ว',
};

const SEVERITY_LABELS: Record<string, string> = {
  critical: 'วิกฤต',
  high: 'สูง',
  medium: 'ปานกลาง',
  low: 'ต่ำ',
};

/** What happened on a request that the other side hears about (28 ธ.ค. 2569, G11). */
export type RequestProgress =
  'received' | 'held' | 'resumed' | 'commented' | 'closed' | 'auto_closed';

/** A comment quoted in a notice; the whole of it is on the request. */
const COMMENT_QUOTE = 200;

export interface NotificationPreferencesView {
  in_app: true;
  in_app_locked: true;
  email: boolean;
  email_delivery_available: boolean;
  /** CD-51 — the Teams switch; `teams_available` false = TEAMS_MODE off. */
  teams: boolean;
  teams_available: boolean;
  /**
   * 18 ธ.ค. 2569 — approval cards in LINE (on by default). Counts only while
   * `line_linked`: the card goes to the LINE linked to this company.
   */
  line_approval: boolean;
  line_linked: boolean;
  /** CD-52 — Bangkok hour, working days. */
  digest_hour: number;
  categories: ({
    key: NotificationCategory;
    /** false = urgent; only `immediate` is accepted. */
    digestible: boolean;
  } & CategorySetting)[];
}

/**
 * SUP-03 — the minimum notification service.
 *
 * In-app is the reliable channel and works today. Email goes through a
 * transport that currently only logs, because Infra has not supplied SMTP
 * settings (open question B) — every attempt is still written to
 * `notification_delivery_logs`, so "every send logged" holds and the gap is
 * visible rather than silent.
 *
 * Notifying must never fail the thing being notified about: an approval that
 * succeeded and then threw because email was down would be a worse bug than
 * a missing notification.
 */
@Injectable()
export class NotificationsService {
  private readonly logger = new Logger(NotificationsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly email: NotificationTransport,
    @Optional()
    @Inject(TEAMS_CLIENT)
    private readonly teams: TeamsClient | null = null,
  ) {}

  /** The step now waiting: every candidate and whoever covers for them, never the requester. */
  async awaitingApproval(
    approvalCase: CaseWithSteps,
    companyId: string,
  ): Promise<void> {
    const step = approvalCase.steps.find(
      (candidate) => candidate.stepNo === approvalCase.currentStep,
    );
    if (!step) return;

    const subject = await this.subjectOf(approvalCase);
    const candidates = await this.withDelegates(companyId, candidatesOf(step));

    await this.emitTo(
      candidates.filter((userId) => userId !== subject.requesterId),
      {
        companyId,
        eventType: 'approval.awaiting',
        values: {
          subject: `${subject.label} (ขั้น ${step.stepNo}/${approvalCase.steps.length})`,
        },
        ...subject.link,
      },
    );
  }

  /**
   * After a decision: progress to the requester, the baton to the next step, or
   * the outcome to whoever acts next — the requester before the work, the team after it.
   */
  async decisionMade(
    approvalCase: CaseWithSteps,
    decision: string,
    note: string | null = null,
  ): Promise<void> {
    const subject = await this.subjectOf(approvalCase);
    const base = { companyId: approvalCase.companyId, ...subject.link };

    if (approvalCase.status === 'pending') {
      await this.emitTo([subject.requesterId], {
        ...base,
        eventType: 'approval.step_passed',
        values: {
          subject: subject.label,
          step: `${approvalCase.currentStep - 1}/${approvalCase.steps.length}`,
        },
      });
      await this.awaitingApproval(approvalCase, approvalCase.companyId);
      return;
    }

    const stage = stageOf(approvalCase.subjectType);
    const reason = note ? `: ${note}` : '';
    const team = [subject.workerId];

    if (decision === 'approve') {
      const [who, status] =
        stage === 'pre'
          ? [
              [subject.requesterId, subject.receiverId],
              'อนุมัติแล้ว — รอทีมรับเรื่อง',
            ]
          : stage === 'step'
            ? [team, 'อนุมัติขั้นนี้แล้ว — งานไปขั้นถัดไป']
            : [
                [subject.requesterId, subject.workerId],
                'ผ่านการตรวจแล้ว — ผู้ขอปิดคำขอได้',
              ];
      await this.emitTo(who, {
        ...base,
        eventType: 'approval.approved',
        values: { subject: subject.label, status },
      });
      return;
    }

    if (decision === 'reject') {
      await this.emitTo(
        stage === 'pre'
          ? [subject.requesterId]
          : [subject.requesterId, subject.workerId],
        {
          ...base,
          eventType: 'approval.rejected',
          values: { subject: subject.label, status: `ไม่อนุมัติ${reason}` },
        },
      );
      return;
    }

    await this.emitTo(stage === 'pre' ? [subject.requesterId] : team, {
      ...base,
      eventType: 'approval.returned',
      values: {
        subject: subject.label,
        status: `${stage === 'pre' ? 'ส่งกลับให้ผู้ขอแก้ไข' : 'ส่งกลับให้ทีมแก้งาน'}${reason}`,
      },
    });
  }

  /** A request cancelled while waiting: its approvers no longer owe a decision. */
  async approvalWithdrawn(requestId: string, companyId: string): Promise<void> {
    const closed = await this.prisma.approvalCase.findFirst({
      where: { requestId, status: 'cancelled' },
      orderBy: { decidedAt: 'desc' },
      include: { steps: true },
    });
    if (!closed) return;

    const step = closed.steps.find(
      (candidate) => candidate.stepNo === closed.currentStep,
    );
    if (!step) return;

    const subject = await this.subjectOf(closed);
    await this.emitTo(await this.withDelegates(companyId, candidatesOf(step)), {
      companyId,
      eventType: 'approval.withdrawn',
      values: { subject: subject.label },
      ...subject.link,
    });
  }

  /**
   * What an approver is asked about was edited (29 ธ.ค. 2569): whoever is asked
   * now hears of the change once, instead of a second "waiting for you". When
   * the round went back to its first level, so do the people it had already
   * reached — those who answered, and those it was waiting on.
   */
  async approvalEdited(
    round: CaseWithSteps,
    actor: { userId: string; displayName: string },
    summary: string,
    options: { readonly restartedFrom: CaseWithSteps | null },
  ): Promise<void> {
    const { companyId } = round;
    const subject = await this.subjectOf(round);
    const asked = await this.withDelegates(
      companyId,
      candidatesAt(round, round.currentStep),
    );
    const before = options.restartedFrom;
    const reached = before
      ? await this.withDelegates(
          companyId,
          before.steps
            .filter((step) => step.stepNo <= before.currentStep)
            .filter((step) => step.status !== 'skipped')
            .flatMap(candidatesOf),
        )
      : [];
    const tell = (recipients: readonly string[], status: string) =>
      this.emitTo(
        recipients.filter(
          (userId) => userId !== actor.userId && userId !== subject.requesterId,
        ),
        {
          companyId,
          eventType: 'approval.edited',
          values: {
            subject: subject.label,
            actor_name: actor.displayName,
            summary,
            status,
          },
          ...subject.link,
        },
      );

    await tell(
      asked,
      before ? 'ต้องอนุมัติใหม่ตั้งแต่ชั้นแรก' : 'รอคุณอนุมัติ',
    );
    await tell(
      reached.filter((userId) => !asked.includes(userId)),
      'เริ่มอนุมัติใหม่ที่ชั้นแรก ยังไม่ต้องอนุมัติ',
    );
  }

  /**
   * A request was edited after it was sent: the other side hears about it,
   * never the person who edited.
   */
  async requestEdited(
    request: {
      id: string;
      companyId: string;
      requestNo: string | null;
      typeName: string;
    },
    recipients: readonly (string | null)[],
    actor: { userId: string; displayName: string },
    summary: string,
  ): Promise<void> {
    await this.emitTo(
      recipients.filter((userId) => userId !== actor.userId),
      {
        companyId: request.companyId,
        eventType: 'request.edited',
        values: {
          subject: [request.requestNo, request.typeName]
            .filter(Boolean)
            .join(' · '),
          actor_name: actor.displayName,
          summary,
        },
        resourceType: 'request',
        resourceId: request.id,
      },
    );
  }

  /**
   * The work now sits with someone else: tell them once. `before` is null when
   * nobody in particular held it (an approval step just decided).
   */
  async requestHandedOver(
    requestId: string,
    before: HandOverFacts | null,
    actor: { userId: string; displayName: string },
    action: HandOverAction,
    reason?: string | null,
  ): Promise<void> {
    const request = await this.prisma.request.findUnique({
      where: { id: requestId },
      select: {
        companyId: true,
        requestNo: true,
        status: true,
        requesterId: true,
        receiverUserId: true,
        assigneeUserId: true,
        stepHolderUserId: true,
        handoverAt: true,
        receiverOrgUnitId: true,
        requestType: { select: { name: true } },
      },
    });
    if (!request) return;

    // 17 ธ.ค. 2569 — nobody holds it yet: the team is told instead.
    const queued =
      request.status === 'submitted' &&
      !request.receiverUserId &&
      request.receiverOrgUnitId !== null;
    // The same team's queue — moved to another team, that team has not heard yet.
    const wasQueued =
      before?.status === 'submitted' &&
      !before.receiverUserId &&
      before.receiverOrgUnitId === request.receiverOrgUnitId;
    if (queued && !wasQueued) {
      await this.requestQueuedToTeam(
        requestId,
        { ...request, receiverOrgUnitId: request.receiverOrgUnitId as string },
        actor,
      );
    }

    await this.emitTo(handOverRecipients(before, request, actor.userId), {
      companyId: request.companyId,
      eventType: 'request.handed_over',
      values: {
        subject: [request.requestNo, request.requestType.name]
          .filter(Boolean)
          .join(' · '),
        actor_name: actor.displayName,
        action: HAND_OVER_ACTION_LABELS[action],
        // In the status, so a company's own wording of the notice says it too.
        status: `${REQUEST_STATUS_LABELS[request.status] ?? request.status}${
          awaitsAcceptance(request) ? ' · ต้องกดรับเรื่องก่อนทำต่อ' : ''
        }`,
        reason: reason ? ` (เหตุผล: ${reason})` : '',
      },
      resourceType: 'request',
      resourceId: requestId,
    });
  }

  /**
   * Tells the team when this request is waiting in its queue right now, and
   * does nothing otherwise — for callers that do not know whether the step
   * they just took left it there (an approval granted before the work).
   */
  async requestQueuedIfWaiting(
    requestId: string,
    actor: { userId: string },
  ): Promise<void> {
    const request = await this.prisma.request.findUnique({
      where: { id: requestId },
      select: {
        companyId: true,
        requestNo: true,
        status: true,
        requesterId: true,
        receiverUserId: true,
        receiverOrgUnitId: true,
        requestType: { select: { name: true } },
      },
    });
    if (
      request?.status !== 'submitted' ||
      request.receiverUserId ||
      !request.receiverOrgUnitId
    ) {
      return;
    }
    await this.requestQueuedToTeam(
      requestId,
      { ...request, receiverOrgUnitId: request.receiverOrgUnitId },
      actor,
    );
  }

  /**
   * A request went into a team's queue (17 ธ.ค. 2569): every member hears in
   * the app; the team's head also by email and Teams, as their settings allow.
   *
   * Members in-app only because a แผนก can be large, and a queue offered to
   * thirty people by mail is thirty people deciding it is someone else's. The
   * head is the one person answerable for it sitting there.
   */
  private async requestQueuedToTeam(
    requestId: string,
    request: {
      companyId: string;
      requestNo: string | null;
      requesterId: string;
      receiverOrgUnitId: string;
      requestType: { name: string };
    },
    actor: { userId: string },
  ): Promise<void> {
    const companyId = request.companyId;
    const team = await this.prisma.orgUnit.findFirst({
      where: { id: request.receiverOrgUnitId, companyId },
      select: { name: true, managerUserId: true },
    });
    if (!team) return;

    const units = (
      await this.prisma.orgClosure.findMany({
        where: { ancestorId: request.receiverOrgUnitId },
        select: { descendantId: true },
      })
    ).map((row) => row.descendantId);
    const members = await this.prisma.user.findMany({
      where: {
        status: 'ACTIVE',
        companies: {
          some: {
            companyId,
            orgUnitId: { in: [request.receiverOrgUnitId, ...units] },
          },
        },
      },
      select: { id: true },
    });
    const requester = await this.prisma.user.findUnique({
      where: { id: request.requesterId },
      select: { displayName: true, username: true },
    });

    const skip = new Set([actor.userId, request.requesterId]);
    const lead = team.managerUserId;
    const values = {
      subject: [request.requestNo, request.requestType.name]
        .filter(Boolean)
        .join(' · '),
      team: team.name,
      requester_name: requester?.displayName || requester?.username || '',
    };
    const base = {
      companyId,
      values,
      resourceType: 'request',
      resourceId: requestId,
    };

    for (const { id } of members) {
      if (skip.has(id) || id === lead) continue;
      await this.emit(
        { ...base, userId: id, eventType: 'request.team_queued' },
        { inAppOnly: true },
      );
    }
    if (lead && !skip.has(lead)) {
      await this.emit({
        ...base,
        userId: lead,
        eventType: 'request.team_queued_lead',
      });
    }
  }

  /** A request was cancelled while somebody was holding it: they stop working on it. */
  async requestCancelled(
    request: {
      id: string;
      companyId: string;
      requestNo: string | null;
      typeName: string;
    },
    holders: readonly (string | null)[],
    actor: { userId: string; displayName: string },
    reason: string | null,
  ): Promise<void> {
    await this.emitTo(
      [...new Set(holders)].filter((userId) => userId !== actor.userId),
      {
        companyId: request.companyId,
        eventType: 'request.cancelled_notice',
        values: {
          subject: [request.requestNo, request.typeName]
            .filter(Boolean)
            .join(' · '),
          actor_name: actor.displayName,
          reason: reason ? ` (เหตุผล: ${reason})` : '',
        },
        resourceType: 'request',
        resourceId: request.id,
      },
    );
  }

  /**
   * Received, parked, resumed, commented on or closed: whoever is on the other
   * side hears, never the person who did it. `actor` null = the system closed
   * it. `text` is the reason, note, comment or, for `auto_closed`, the days waited.
   */
  async requestProgress(
    requestId: string,
    progress: RequestProgress,
    actor: { userId: string; displayName: string } | null,
    text?: string | null,
  ): Promise<void> {
    const request = await this.prisma.request.findUnique({
      where: { id: requestId },
      select: {
        companyId: true,
        requestNo: true,
        status: true,
        requesterId: true,
        receiverUserId: true,
        assigneeUserId: true,
        receiverOrgUnitId: true,
        holdUntil: true,
        requestType: { select: { name: true } },
      },
    });
    // A draft is nobody's but its author's.
    if (!request || request.status === 'draft') return;

    const holder = request.assigneeUserId ?? request.receiverUserId;
    const audience = [request.requesterId, holder];
    if (
      progress === 'received' ||
      progress === 'held' ||
      progress === 'resumed'
    )
      audience.pop();
    // A question on a request still in the team's queue goes to the team's head.
    if (progress === 'commented' && !holder && request.receiverOrgUnitId) {
      const team = await this.prisma.orgUnit.findUnique({
        where: { id: request.receiverOrgUnitId },
        select: { managerUserId: true },
      });
      audience.push(team?.managerUserId ?? null);
    }

    const said = text?.trim() ?? '';
    await this.emitTo(
      audience.filter((userId) => userId !== actor?.userId),
      {
        companyId: request.companyId,
        eventType: `request.${progress}_notice`,
        values: {
          subject: [request.requestNo, request.requestType.name]
            .filter(Boolean)
            .join(' · '),
          actor_name: actor?.displayName ?? '',
          reason: said ? ` (เหตุผล: ${said})` : '',
          note: said ? ` (หมายเหตุ: ${said})` : '',
          comment:
            said.length > COMMENT_QUOTE
              ? `${said.slice(0, COMMENT_QUOTE)}…`
              : said,
          days: said,
          follow_up: request.holdUntil
            ? ` · วันติดตาม ${thaiDay(request.holdUntil.toISOString().slice(0, 10))}`
            : '',
        },
        resourceType: 'request',
        resourceId: requestId,
      },
    );
  }

  /** A request standing still past its time (`RequestFollowUpService`), one event per kind of wait. */
  async requestReminder(
    eventType: string,
    request: { id: string; companyId: string; subject: string },
    recipients: readonly string[],
    values: Record<string, string>,
  ): Promise<void> {
    await this.emitTo(recipients, {
      companyId: request.companyId,
      eventType,
      values: { subject: request.subject, ...values },
      resourceType: 'request',
      resourceId: request.id,
    });
  }

  /** The requester sent it to somebody else: whoever had it stops working on it (25 ธ.ค. 2569). */
  async requestSentAway(
    request: {
      id: string;
      companyId: string;
      requestNo: string | null;
      typeName: string;
    },
    fromUserId: string,
    actor: { userId: string; displayName: string },
    reason: string | null,
  ): Promise<void> {
    if (fromUserId === actor.userId) return;
    await this.emit({
      userId: fromUserId,
      companyId: request.companyId,
      eventType: 'request.receiver_changed_notice',
      values: {
        subject: [request.requestNo, request.typeName]
          .filter(Boolean)
          .join(' · '),
        actor_name: actor.displayName,
        reason: reason ? ` (เหตุผล: ${reason})` : '',
      },
      resourceType: 'request',
      resourceId: request.id,
    });
  }

  /**
   * Work handed on mid-way was not taken (28 ธ.ค. 2569): whoever has it again,
   * and whoever handed it on, hear why.
   */
  async handOverDeclined(
    request: {
      id: string;
      companyId: string;
      requestNo: string | null;
      typeName: string;
    },
    people: { holderUserId: string; handedOnByUserId: string | null },
    actor: { userId: string; displayName: string },
    reason: string,
  ): Promise<void> {
    const holder = await this.prisma.user.findUnique({
      where: { id: people.holderUserId },
      select: { displayName: true, username: true },
    });
    await this.emitTo(
      [people.holderUserId, people.handedOnByUserId].filter(
        (userId) => userId !== actor.userId,
      ),
      {
        companyId: request.companyId,
        eventType: 'request.handover_declined',
        values: {
          subject: [request.requestNo, request.typeName]
            .filter(Boolean)
            .join(' · '),
          actor_name: actor.displayName,
          holder_name: holder?.displayName || holder?.username || '',
          reason,
        },
        resourceType: 'request',
        resourceId: request.id,
      },
    );
  }

  /** A sub-request's new requester, when its main request was handed to them (24 ธ.ค. 2569). */
  async subRequestMoved(
    request: {
      id: string;
      companyId: string;
      requestNo: string | null;
      typeName: string;
      status: string;
    },
    toUserId: string,
    actor: { userId: string; displayName: string },
  ): Promise<void> {
    if (toUserId === actor.userId) return;
    await this.emit({
      userId: toUserId,
      companyId: request.companyId,
      eventType: 'request.handed_over',
      values: {
        subject: [request.requestNo, request.typeName]
          .filter(Boolean)
          .join(' · '),
        actor_name: actor.displayName,
        action: 'โอนคำขอย่อยให้คุณเป็นผู้ขอ',
        status: REQUEST_STATUS_LABELS[request.status] ?? request.status,
        reason: '',
      },
      resourceType: 'request',
      resourceId: request.id,
    });
  }

  /** What a notification names and links to: the request when there is one. */
  private async subjectOf(approvalCase: ApprovalCase) {
    const request = approvalCase.requestId
      ? await this.prisma.request.findUnique({
          where: { id: approvalCase.requestId },
          select: {
            id: true,
            requestNo: true,
            requesterId: true,
            receiverUserId: true,
            assigneeUserId: true,
            requestType: { select: { name: true } },
          },
        })
      : null;

    return {
      label: request
        ? [request.requestNo, request.requestType.name]
            .filter(Boolean)
            .join(' · ')
        : approvalCase.subjectType,
      requesterId: request?.requesterId ?? approvalCase.createdBy ?? null,
      receiverId: request?.receiverUserId ?? null,
      workerId: request?.assigneeUserId ?? request?.receiverUserId ?? null,
      link: request
        ? { resourceType: 'request', resourceId: request.id }
        : { resourceType: 'approval_case', resourceId: approvalCase.id },
    };
  }

  /** Candidates plus anyone actively covering for one of them (APV-03). */
  private async withDelegates(
    companyId: string,
    candidates: readonly string[],
  ): Promise<string[]> {
    if (!candidates.length) return [];
    const now = new Date();
    const covering = await this.prisma.delegation.findMany({
      where: {
        companyId,
        delegatorUserId: { in: [...candidates] },
        active: true,
        revokedAt: null,
        fromDate: { lte: now },
        toDate: { gte: now },
      },
      select: { delegateUserId: true },
    });
    return [...candidates, ...covering.map((row) => row.delegateUserId)];
  }

  /** One notification per distinct person; nulls dropped. */
  private async emitTo(
    userIds: readonly (string | null)[],
    entry: Omit<Parameters<NotificationsService['emit']>[0], 'userId'>,
  ): Promise<void> {
    const distinct = [
      ...new Set(userIds.filter((id): id is string => Boolean(id))),
    ];
    for (const userId of distinct) {
      await this.emit({ ...entry, userId });
    }
  }

  // --- reads --------------------------------------------------------------

  async list(actor: Principal, query: PageQueryDto & { unread?: 'true' }) {
    const { skip, take } = toSkipTake(query);
    const where = {
      userId: actor.userId,
      companyId: actor.activeCompanyId,
      // CD-52: held for the digest — the digest row stands in for them.
      heldForDigest: false,
      ...(query.unread === 'true' ? { readAt: null } : {}),
    };

    const [rows, total] = await Promise.all([
      this.prisma.notification.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip,
        take,
      }),
      this.prisma.notification.count({ where }),
    ]);

    return paginated(rows, query, total);
  }

  /** ที่ยังไม่อ่านในบริษัทที่เปิดอยู่ — ตัวเลขบนกระดิ่ง. */
  async unreadCount(actor: Principal): Promise<{ count: number }> {
    const count = await this.prisma.notification.count({
      where: {
        userId: actor.userId,
        companyId: actor.activeCompanyId,
        heldForDigest: false,
        readAt: null,
      },
    });
    return { count };
  }

  /**
   * Scoped to the owner, so one person cannot mark another's as read.
   *
   * CD-55: only the first read is recorded. Opening it again used to move
   * `readAt` forward, which erased the one fact the log exists to prove —
   * when the person first saw it.
   */
  async markRead(id: string, actor: Principal): Promise<void> {
    await this.prisma.notification.updateMany({
      where: { id, userId: actor.userId, readAt: null },
      data: { readAt: new Date(), readVia: 'opened' },
    });
  }

  /** CD-55: recorded as `mark_all` — clearing the bell is not having read it. */
  async markAllRead(actor: Principal): Promise<void> {
    await this.prisma.notification.updateMany({
      where: {
        userId: actor.userId,
        companyId: actor.activeCompanyId,
        heldForDigest: false,
        readAt: null,
      },
      data: { readAt: new Date(), readVia: 'mark_all' },
    });
  }

  // --- internals ----------------------------------------------------------

  /**
   * SUP-02 — a deadline passed and somebody senior needs to know.
   *
   * Worded as a fact rather than a request for action: the recipient may be
   * the owner or the rung above them, and a single message that reads
   * correctly for both is less confusing than guessing which one this is.
   */
  async slaBreached(
    userId: string,
    companyId: string,
    requestId: string,
    requestNo: string | null,
  ): Promise<void> {
    await this.emit({
      userId,
      companyId,
      eventType: 'sla.breached',
      values: { request_no: requestNo ?? requestId },
      resourceType: 'request',
      resourceId: requestId,
    });
  }

  /**
   * CD-67 — a case nobody on the receiving side has responded to within its
   * severity's response time. Worded as a fact, like `slaBreached`.
   */
  async slaResponseOverdue(
    userId: string,
    companyId: string,
    requestId: string,
    requestNo: string | null,
    severity: string | null,
  ): Promise<void> {
    await this.emit({
      userId,
      companyId,
      eventType: 'sla.response_overdue',
      values: {
        request_no: requestNo ?? requestId,
        severity_note: severity
          ? ` (ความรุนแรง ${SEVERITY_LABELS[severity] ?? severity})`
          : '',
      },
      resourceType: 'request',
      resourceId: requestId,
    });
  }

  /** SUP-02 — an approval step is past its own deadline; `escalated` reaches the approver's head. */
  async approvalOverdue(
    userId: string,
    companyId: string,
    link: { requestId: string | null; caseId: string; label: string },
    escalated: boolean,
  ): Promise<void> {
    await this.emit({
      userId,
      companyId,
      eventType: escalated ? 'approval.escalated' : 'approval.overdue',
      values: { subject: link.label },
      resourceType: link.requestId ? 'request' : 'approval_case',
      resourceId: link.requestId ?? link.caseId,
    });
  }

  /** SUP-02 — the deadline is near; told to whoever holds the work, with the time really left. */
  async slaWarning(
    userId: string,
    companyId: string,
    requestId: string,
    requestNo: string | null,
    deadline: { dueAt: Date; at: Date },
  ): Promise<void> {
    const { dueAt, at } = deadline;
    await this.emit({
      userId,
      companyId,
      eventType: 'sla.warning',
      values: {
        request_no: requestNo ?? requestId,
        time_left: timeLeft(dueAt.getTime() - at.getTime()),
        due_at: bangkokDateTime(dueAt),
      },
      resourceType: 'request',
      resourceId: requestId,
    });
  }

  /**
   * CD-65 — an open opportunity has had no completed activity for `days`
   * days. Worded as a fact for the same reason as `slaBreached`: the owner and
   * their head get the same message.
   */
  async opportunityStale(
    userId: string,
    companyId: string,
    opportunity: { id: string; opportunityCode: string; title: string },
    days: number,
  ): Promise<void> {
    await this.emit({
      userId,
      companyId,
      eventType: 'crm.opportunity.stale',
      values: {
        opportunity_code: opportunity.opportunityCode,
        opportunity_title: opportunity.title,
        days: String(days),
      },
      resourceType: 'opportunity',
      resourceId: opportunity.id,
    });
  }

  /** CD-162 — a contract with no renewal deal is about to end, or has. */
  async contractExpiry(
    userId: string,
    companyId: string,
    contract: {
      id: string;
      contractNo: string;
      title: string;
      party: string;
      endOn: string;
    },
    daysLeft: number,
  ): Promise<void> {
    await this.emit({
      userId,
      companyId,
      eventType:
        daysLeft <= 0 ? 'legal.contract.expired' : 'legal.contract.expiring',
      values: {
        contract_no: contract.contractNo,
        contract_title: contract.title,
        party: contract.party,
        end_on: contract.endOn,
        days_left: String(daysLeft),
      },
      resourceType: 'customer_contract',
      resourceId: contract.id,
    });
  }

  /** CD-163 — an obligation handed to someone, coming due, or overdue. */
  async contractObligation(
    kind: 'assigned' | 'due' | 'overdue',
    userId: string,
    companyId: string,
    obligation: { title: string; dueOn: string | null },
    contract: { contractNo: string },
  ): Promise<void> {
    await this.emit({
      userId,
      companyId,
      eventType: `legal.obligation.${kind}`,
      values: {
        title: obligation.title,
        contract_no: contract.contractNo,
        due_on: obligation.dueOn ?? '—',
      },
      // The owner may not read the contract — their list is where it leads.
      resourceType: 'contract_obligation',
      resourceId: 'mine',
    });
  }

  /** CD-171 — still waiting: to the signer again, or to the sender. */
  async esignReminder(
    kind: 'reminder' | 'expiring' | 'expired',
    userId: string,
    companyId: string,
    envelope: { id: string; title: string; expiresAt: Date },
    signer?: { id: string; role: string },
  ): Promise<void> {
    await this.emit({
      userId,
      companyId,
      eventType: `esign.${kind}`,
      values: {
        title: envelope.title,
        role: signer?.role ?? '',
        expires_on: envelope.expiresAt.toLocaleDateString('th-TH', {
          timeZone: 'Asia/Bangkok',
        }),
      },
      resourceType: signer ? 'esign_signer' : 'esign_envelope',
      resourceId: signer?.id ?? envelope.id,
    });
  }

  /** CD-166 — an internal signer's turn to sign. */
  async esignRequested(
    userId: string,
    companyId: string,
    signer: { id: string; role: string },
    envelope: { title: string; expiresAt: Date },
  ): Promise<void> {
    await this.emit({
      userId,
      companyId,
      eventType: 'esign.requested',
      values: {
        title: envelope.title,
        role: signer.role,
        expires_on: envelope.expiresAt.toLocaleDateString('th-TH', {
          timeZone: 'Asia/Bangkok',
        }),
      },
      resourceType: 'esign_signer',
      resourceId: signer.id,
    });
  }

  /** CD-169 — everyone signed; to whoever sent it. */
  async esignFinished(
    kind: 'completed' | 'declined',
    userId: string,
    companyId: string,
    envelope: { id: string; title: string; verifyCode: string },
    decline?: { name: string; reason: string },
  ): Promise<void> {
    await this.emit({
      userId,
      companyId,
      eventType: `esign.${kind}`,
      values: {
        title: envelope.title,
        verify_code: envelope.verifyCode,
        name: decline?.name ?? '',
        reason: decline?.reason ?? '',
      },
      resourceType: 'esign_envelope',
      resourceId: envelope.id,
    });
  }

  /** CD-231 — a week's timesheet waits on its supervisor. */
  async timesheetSubmitted(
    userId: string,
    companyId: string,
    sheet: { id: string; weekStart: string },
    name: string,
    hours: number,
  ): Promise<void> {
    await this.emit({
      userId,
      companyId,
      eventType: 'hr.timesheet.submitted',
      values: { name, week: thaiDay(sheet.weekStart), hours: String(hours) },
      resourceType: 'hr_timesheet',
      resourceId: sheet.id,
    });
  }

  /** CD-231 — a week's timesheet was returned to its owner. */
  async timesheetReturned(
    userId: string,
    companyId: string,
    sheet: { id: string; weekStart: string },
    reason: string,
  ): Promise<void> {
    await this.emit({
      userId,
      companyId,
      eventType: 'hr.timesheet.returned',
      values: { week: thaiDay(sheet.weekStart), reason },
      resourceType: 'hr_timesheet',
      resourceId: sheet.id,
    });
  }

  /** CD-232 — someone asked for leave; their supervisor decides. */
  async leaveRequested(
    userId: string,
    companyId: string,
    leave: { id: string; startDate: string; endDate: string; days: number },
    name: string,
    type: string,
  ): Promise<void> {
    await this.emit({
      userId,
      companyId,
      eventType: 'hr.leave.requested',
      values: {
        name,
        type,
        period: thaiPeriod(leave.startDate, leave.endDate),
        days: String(leave.days),
      },
      resourceType: 'hr_leave',
      resourceId: leave.id,
    });
  }

  /** การเบิก — a step of a disbursement, to whoever acts next. */
  async disbursementNotice(
    userIds: readonly (string | null)[],
    companyId: string,
    eventType:
      | 'disbursement.approved'
      | 'disbursement.paid'
      | 'disbursement.clearing_submitted'
      | 'disbursement.clearing_returned'
      | 'disbursement.closed'
      | 'disbursement.payment_voided'
      | 'disbursement.clearing_due'
      | 'disbursement.clearing_overdue',
    disbursementId: string,
    values: Record<string, string>,
  ): Promise<void> {
    await this.emitTo(userIds, {
      companyId,
      eventType,
      values,
      resourceType: 'disbursement',
      resourceId: disbursementId,
    });
  }

  /** CD-232 — a leave was approved or rejected. */
  async leaveDecided(
    userId: string,
    companyId: string,
    leave: { id: string; startDate: string; endDate: string },
    type: string,
    approved: boolean,
    note: string,
  ): Promise<void> {
    await this.emit({
      userId,
      companyId,
      eventType: 'hr.leave.decided',
      values: {
        type,
        period: thaiPeriod(leave.startDate, leave.endDate),
        outcome: approved ? 'อนุมัติแล้ว' : 'ไม่อนุมัติ',
        note,
      },
      resourceType: 'hr_leave',
      resourceId: leave.id,
    });
  }

  /** CD-232 — someone was booked onto a project for a stretch of days. */
  async bookingCreated(
    userId: string,
    companyId: string,
    booking: {
      id: string;
      startDate: string;
      endDate: string;
      hoursPerDay: number;
    },
    project: string,
    by: string,
  ): Promise<void> {
    await this.emit({
      userId,
      companyId,
      eventType: 'hr.booking.created',
      values: {
        project,
        period: thaiPeriod(booking.startDate, booking.endDate),
        hours: String(booking.hoursPerDay),
        by,
      },
      resourceType: 'hr_booking',
      resourceId: booking.id,
    });
  }

  /** CD-233 — a project's actual mandays reached a step of its plan. */
  async mandayThreshold(
    userId: string,
    companyId: string,
    project: { id: string; label: string },
    percent: number,
    actual: number,
    planned: number,
  ): Promise<void> {
    await this.emit({
      userId,
      companyId,
      eventType: 'hr.manday.threshold',
      values: {
        project: project.label,
        percent: String(percent),
        actual: String(actual),
        planned: String(planned),
      },
      resourceType: 'project',
      resourceId: project.id,
    });
  }

  /** CD-233 — a closed project's final mandays against its plan. */
  async mandayClosed(
    userId: string,
    companyId: string,
    project: { id: string; label: string },
    actual: number,
    planned: number,
    variance: string,
  ): Promise<void> {
    await this.emit({
      userId,
      companyId,
      eventType: 'hr.manday.closed',
      values: {
        project: project.label,
        actual: String(actual),
        planned: String(planned),
        variance,
      },
      resourceType: 'project',
      resourceId: project.id,
    });
  }

  /** CD-253 — the warranty ends soon: prepare the retention release. */
  async retentionDue(
    userId: string,
    companyId: string,
    project: { id: string; label: string },
    installment: string,
    endsOn: string,
  ): Promise<void> {
    await this.emit({
      userId,
      companyId,
      eventType: 'delivery.retention_due',
      values: { project: project.label, installment, date: thaiDay(endsOn) },
      resourceType: 'project',
      resourceId: project.id,
    });
  }

  /** CD-266 — a knowledge gap to fill (assigned), or past its due day. */
  /** CD-283 — a customer waits for a person (first notice, or still waiting). */
  /** งานขายอัตโนมัติ — a customer answered the system's email. */
  async salesEmailReceived(
    userId: string,
    companyId: string,
    email: {
      id: string;
      intentLabel: string;
      nextStep: string;
      party: string;
      subject: string;
      sender: string;
      resourceType: 'lead' | 'opportunity';
      resourceId: string;
    },
  ): Promise<void> {
    await this.emit({
      userId,
      companyId,
      eventType: 'crm.email.received',
      values: {
        intent: email.intentLabel,
        next_step: email.nextStep.slice(0, 160),
        party: email.party.slice(0, 120),
        subject: email.subject.slice(0, 160),
        sender: email.sender.slice(0, 120),
      },
      resourceType: email.resourceType,
      resourceId: email.resourceId,
    });
  }

  async careHandover(
    userId: string,
    companyId: string,
    conversation: { id: string; sender: string; channel: string },
    reason: string,
    waitingMinutes: number | null,
  ): Promise<void> {
    await this.emit({
      userId,
      companyId,
      eventType:
        waitingMinutes === null ? 'care.handover' : 'care.handover_waiting',
      values: {
        sender: conversation.sender.slice(0, 120),
        channel: conversation.channel,
        reason,
        ...(waitingMinutes === null ? {} : { minutes: String(waitingMinutes) }),
      },
      resourceType: 'care_conversation',
      resourceId: conversation.id,
    });
  }

  async kbGap(
    userId: string,
    companyId: string,
    gap: { id: string; title: string },
    dueOn: string,
    event: 'assigned' | 'overdue',
  ): Promise<void> {
    await this.emit({
      userId,
      companyId,
      eventType: `kb.gap_${event}`,
      values: { gap: gap.title.slice(0, 120), date: thaiDay(dueOn) },
      resourceType: 'kb_gap',
      resourceId: gap.id,
    });
  }

  /** CD-263 — a project's lessons became (or were added to) a knowledge draft. */
  async kbLessonsDrafted(
    userId: string,
    companyId: string,
    article: { id: string; articleNo: string },
    project: string,
    count: number,
  ): Promise<void> {
    await this.emit({
      userId,
      companyId,
      eventType: 'kb.lessons_drafted',
      values: { article: article.articleNo, project, count: String(count) },
      resourceType: 'kb_article',
      resourceId: article.id,
    });
  }

  /** CD-260 — a knowledge article sent for review, approved or sent back. */
  async kbReview(
    userId: string,
    companyId: string,
    article: { id: string; articleNo: string; title: string },
    event: 'requested' | 'approved' | 'returned',
    note: string,
  ): Promise<void> {
    await this.emit({
      userId,
      companyId,
      eventType: `kb.review_${event}`,
      values: {
        article: `${article.articleNo} · ${article.title}`,
        note: note || '-',
      },
      resourceType: 'kb_article',
      resourceId: article.id,
    });
  }

  /** CD-260 — a knowledge article comes up for review. */
  async kbReviewDue(
    userId: string,
    companyId: string,
    article: { id: string; articleNo: string; title: string },
    on: string,
  ): Promise<void> {
    await this.emit({
      userId,
      companyId,
      eventType: 'kb.review_due',
      values: {
        article: `${article.articleNo} · ${article.title}`,
        date: thaiDay(on),
      },
      resourceType: 'kb_article',
      resourceId: article.id,
    });
  }

  /** CD-256 — the digest of installments past due and unpaid. */
  async receivablesOverdue(
    userId: string,
    companyId: string,
    count: number,
    amount: number,
    days: number,
    everyContract: boolean,
  ): Promise<void> {
    await this.emit({
      userId,
      companyId,
      eventType: 'delivery.receivables_overdue',
      values: {
        count: String(count),
        amount: amount.toLocaleString('en-US', {
          minimumFractionDigits: 2,
          maximumFractionDigits: 2,
        }),
        days: String(days),
        scope: everyContract ? 'ทุกสัญญา' : 'ของสัญญาที่คุณดูแล',
      },
      resourceType: 'delivery_report',
      resourceId: 'receivables',
    });
  }

  /** CD-255 — a handover to the service team, or what came of it. */
  async serviceHandover(
    userId: string,
    companyId: string,
    project: { id: string; label: string },
    round: string,
    event: 'sent' | 'overdue' | 'acknowledged' | 'questioned',
    text: string,
  ): Promise<void> {
    await this.emit({
      userId,
      companyId,
      eventType: `delivery.handover_${event}`,
      values: { project: project.label, round, text: text || '-' },
      resourceType: 'project',
      resourceId: project.id,
    });
  }

  /** CD-254 — a phase's installation was confirmed complete. */
  async deliveryInstalled(
    userId: string,
    companyId: string,
    project: { id: string; label: string },
    phase: string,
    by: string,
  ): Promise<void> {
    await this.emit({
      userId,
      companyId,
      eventType: 'delivery.installed',
      values: { project: project.label, phase, by },
      resourceType: 'project',
      resourceId: project.id,
    });
  }

  /** CD-250 — a delivery trip is near with goods still not ready. */
  async deliveryNotReady(
    userId: string,
    companyId: string,
    delivery: { id: string; projectId: string; label: string; seq: number },
    plannedOn: string,
    lines: number,
  ): Promise<void> {
    await this.emit({
      userId,
      companyId,
      eventType: 'delivery.not_ready',
      values: {
        project: delivery.label,
        seq: String(delivery.seq),
        date: thaiDay(plannedOn),
        lines: String(lines),
      },
      resourceType: 'project',
      resourceId: delivery.projectId,
    });
  }

  /** CD-175 — someone was made a project's manager or put on its team. */
  async projectAssigned(
    userId: string,
    companyId: string,
    project: { id: string; projectNo: string; name: string },
    contractNo: string,
    role: string,
  ): Promise<void> {
    await this.emit({
      userId,
      companyId,
      eventType: 'pm.project.assigned',
      values: {
        project_no: project.projectNo,
        project_name: project.name,
        contract_no: contractNo,
        role,
      },
      resourceType: 'project',
      resourceId: project.id,
    });
  }

  /** CD-176 — the project manager sent the work back with this side's gaps. */
  async projectIntakeReturned(
    userId: string,
    companyId: string,
    input: {
      project: { id: string; projectNo: string; name: string };
      side: string;
      gaps: string;
      note: string | null;
    },
  ): Promise<void> {
    await this.emit({
      userId,
      companyId,
      eventType: 'pm.intake.returned',
      values: {
        project_no: input.project.projectNo,
        project_name: input.project.name,
        side: input.side,
        gaps: input.gaps,
        note: input.note ?? '',
      },
      resourceType: 'project',
      resourceId: input.project.id,
    });
  }

  /** CD-176 — the project manager received the work. */
  async projectIntakeAccepted(
    userId: string,
    companyId: string,
    input: { project: { id: string; projectNo: string; name: string } },
  ): Promise<void> {
    await this.emit({
      userId,
      companyId,
      eventType: 'pm.intake.accepted',
      values: {
        project_no: input.project.projectNo,
        project_name: input.project.name,
      },
      resourceType: 'project',
      resourceId: input.project.id,
    });
  }

  /** CD-185 — the change board decided a change request. */
  async changeDecided(
    userId: string,
    companyId: string,
    project: { id: string; projectNo: string },
    change: { seq: number; title: string; approved: boolean },
  ): Promise<void> {
    await this.emit({
      userId,
      companyId,
      eventType: 'pm.change.decided',
      values: {
        project_no: project.projectNo,
        change_no: `CR-${change.seq}`,
        result: change.approved ? 'อนุมัติแล้ว' : 'ไม่อนุมัติ',
        title: change.title,
      },
      resourceType: 'project',
      resourceId: project.id,
    });
  }

  /** CD-211 — the approvers decided on a design version (to who sent it). */
  async designDecided(
    userId: string,
    companyId: string,
    project: { id: string; projectNo: string; name: string },
    version: string,
    approved: boolean,
  ): Promise<void> {
    await this.emit({
      userId,
      companyId,
      eventType: 'pm.design.decided',
      values: {
        project_no: project.projectNo,
        project_name: project.name,
        version,
        result: approved ? 'อนุมัติแล้ว' : 'ไม่อนุมัติ',
      },
      resourceType: 'project',
      resourceId: project.id,
    });
  }

  /** CD-222 — someone was handed a UAT point to fix. */
  async uatAssigned(
    userId: string,
    companyId: string,
    project: { id: string; projectNo: string; name: string },
    findingNo: string,
    title: string,
  ): Promise<void> {
    await this.emit({
      userId,
      companyId,
      eventType: 'pm.uat.assigned',
      values: {
        project_no: project.projectNo,
        project_name: project.name,
        finding_no: findingNo,
        title,
      },
      resourceType: 'project',
      resourceId: project.id,
    });
  }

  /** CD-189 — someone owns an open point from an acceptance. */
  async acceptanceItemAssigned(
    userId: string,
    companyId: string,
    project: { id: string; projectNo: string; name: string },
    round: string,
  ): Promise<void> {
    await this.emit({
      userId,
      companyId,
      eventType: 'pm.acceptance.item_assigned',
      values: {
        project_no: project.projectNo,
        project_name: project.name,
        round,
      },
      resourceType: 'project',
      resourceId: project.id,
    });
  }

  /** CD-225 — someone was named to inspect a readiness line. */
  async readinessAssigned(
    userId: string,
    companyId: string,
    project: { id: string; projectNo: string; name: string },
    line: string,
  ): Promise<void> {
    await this.emit({
      userId,
      companyId,
      eventType: 'pm.readiness.assigned',
      values: {
        project_no: project.projectNo,
        project_name: project.name,
        line,
      },
      resourceType: 'project',
      resourceId: project.id,
    });
  }

  /** CD-192 — this week's status report is drafted (to the manager). */
  async statusReportDue(
    userId: string,
    companyId: string,
    project: { id: string; projectNo: string; name: string },
  ): Promise<void> {
    await this.emit({
      userId,
      companyId,
      eventType: 'pm.status_report.due',
      values: { project_no: project.projectNo, project_name: project.name },
      resourceType: 'project',
      resourceId: project.id,
    });
  }

  /** CD-191 — the executives decided on closing a project (to who asked). */
  async closeDecided(
    userId: string,
    companyId: string,
    project: { id: string; projectNo: string; name: string },
    approved: boolean,
  ): Promise<void> {
    await this.emit({
      userId,
      companyId,
      eventType: 'pm.project.close_decided',
      values: {
        project_no: project.projectNo,
        project_name: project.name,
        result: approved ? 'อนุมัติให้ปิดแล้ว' : 'ไม่อนุมัติให้ปิด',
      },
      resourceType: 'project',
      resourceId: project.id,
    });
  }

  /** CD-184 — an issue was handed to someone to fix. */
  async issueAssigned(
    userId: string,
    companyId: string,
    project: { id: string; projectNo: string },
    issueNo: string,
    title: string,
  ): Promise<void> {
    await this.emit({
      userId,
      companyId,
      eventType: 'pm.issue.assigned',
      values: { project_no: project.projectNo, issue_no: issueNo, title },
      resourceType: 'project',
      resourceId: project.id,
    });
  }

  /** CD-181 — a task was handed to someone. */
  async taskAssigned(
    userId: string,
    companyId: string,
    project: { id: string; projectNo: string; name: string },
    task: string,
  ): Promise<void> {
    await this.emit({
      userId,
      companyId,
      eventType: 'pm.task.assigned',
      values: {
        task,
        project_no: project.projectNo,
        project_name: project.name,
      },
      resourceType: 'project',
      resourceId: project.id,
    });
  }

  /** CD-181 — a task was reported done, to the project's manager. */
  async taskDone(
    userId: string,
    companyId: string,
    project: { id: string; projectNo: string },
    task: string,
    by: string,
  ): Promise<void> {
    await this.emit({
      userId,
      companyId,
      eventType: 'pm.task.done',
      values: { task, project_no: project.projectNo, by },
      resourceType: 'project',
      resourceId: project.id,
    });
  }

  /** CD-178 — a milestone that unlocks an installment is now forecast later. */
  async milestoneSlipped(
    userId: string,
    companyId: string,
    input: {
      project: { id: string; projectNo: string };
      milestone: string;
      from: string | null;
      to: string;
      installment: { seq: number; label: string; dueOn: string | null };
    },
  ): Promise<void> {
    await this.emit({
      userId,
      companyId,
      eventType: 'pm.milestone.slipped',
      values: {
        project_no: input.project.projectNo,
        milestone: input.milestone,
        from: input.from ?? '-',
        to: input.to,
        installment_seq: String(input.installment.seq),
        installment_label: input.installment.label,
        pay_due: input.installment.dueOn ?? '-',
      },
      resourceType: 'project',
      resourceId: input.project.id,
    });
  }

  /** CD-180 — someone booked on your project was booked past their time elsewhere. */
  async resourceConflict(
    userId: string,
    companyId: string,
    input: {
      project: { id: string; projectNo: string; name?: string };
      otherProject: string;
      person: string;
      from: string;
      to: string;
      priority: string;
      reason: string;
    },
  ): Promise<void> {
    await this.emit({
      userId,
      companyId,
      eventType: 'pm.resource.conflict',
      values: {
        project_no: input.project.projectNo,
        your_project: input.otherProject,
        person: input.person,
        from: input.from,
        to: input.to,
        priority:
          input.priority === 'this_first'
            ? `${input.project.projectNo} มาก่อน`
            : 'โครงการเดิมมาก่อน (ใช้เวลาที่ว่าง)',
        reason: input.reason,
      },
      resourceType: 'project',
      resourceId: input.project.id,
    });
  }

  /** CD-190 — a project's actual cost crossed a threshold of its budget. */
  /** CD-248 — a customer rated a service job low: follow up. */
  async surveyLow(
    userId: string,
    companyId: string,
    input: {
      requestId: string;
      requestNo: string | null;
      customer: string;
      overall: number;
      comment: string;
    },
  ): Promise<void> {
    await this.emit({
      userId,
      companyId,
      eventType: 'service.survey.low',
      values: {
        request_no: input.requestNo ?? input.requestId,
        customer: input.customer,
        overall: String(input.overall),
        comment: input.comment || '—',
      },
      resourceType: 'request',
      resourceId: input.requestId,
    });
  }

  /** CD-245 — a claim sent to a supplier is past the day it was expected back. */
  async claimOverdue(
    userId: string,
    companyId: string,
    input: {
      claimId: string;
      vendorName: string;
      description: string;
      serialNo: string;
      rmaNo: string;
      expectedOn: string;
    },
  ): Promise<void> {
    await this.emit({
      userId,
      companyId,
      eventType: 'service.claim.overdue',
      values: {
        vendor: input.vendorName,
        description: input.description,
        serial_no: input.serialNo,
        rma_no: input.rmaNo,
        expected_on: input.expectedOn,
      },
      resourceType: 'service_claim',
      resourceId: input.claimId,
    });
  }

  /**
   * CD-244 — a PM round's work order opened ahead (`opened`), could not be
   * opened (`failed`, open it by hand), or the round's day passed undone
   * (`overdue`); to the plan's owner.
   */
  async pmRound(
    userId: string,
    companyId: string,
    input: {
      kind: 'opened' | 'failed' | 'overdue';
      entitlementId: string;
      title: string;
      customer: string;
      dueOn: string;
      roundNo: number;
      requestId: string | null;
      requestNo: string | null;
      error?: string;
    },
  ): Promise<void> {
    await this.emit({
      userId,
      companyId,
      eventType: `service.pm.${input.kind}`,
      values: {
        title: input.title,
        customer: input.customer,
        due_on: input.dueOn,
        round_no: String(input.roundNo),
        request_no: input.requestNo ?? '',
        error: input.error ?? '',
      },
      resourceType: input.requestId ? 'request' : 'service_entitlement',
      resourceId: input.requestId ?? input.entitlementId,
    });
  }

  /** CD-273 — a brand file's new version was approved or not, to its uploader. */
  async brandVersion(
    userId: string,
    companyId: string,
    input: {
      kind: 'approved' | 'rejected';
      assetId: string;
      name: string;
      versionNo: number;
      reason: string;
    },
  ): Promise<void> {
    await this.emit({
      userId,
      companyId,
      eventType: `macom.brand.${input.kind}`,
      values: {
        name: input.name,
        version_no: String(input.versionNo),
        reason: input.reason,
      },
      resourceType: 'brand_asset',
      resourceId: input.assetId,
    });
  }

  /** CD-272 — the approval of a post came back, to its owner. */
  async contentApproval(
    userId: string,
    companyId: string,
    input: {
      kind: 'approved' | 'rejected';
      contentId: string;
      title: string;
      reason: string;
    },
  ): Promise<void> {
    await this.emit({
      userId,
      companyId,
      eventType: `macom.content.${input.kind}`,
      values: { title: input.title, reason: input.reason },
      resourceType: 'content_item',
      resourceId: input.contentId,
    });
  }

  /**
   * CD-271 — a post on the content calendar: due tomorrow (`due`) or past its
   * time and not marked published (`overdue`), to its owner.
   */
  async contentReminder(
    userId: string,
    companyId: string,
    input: {
      kind: 'due' | 'overdue';
      contentId: string;
      title: string;
      channel: string;
      plannedAt: string;
    },
  ): Promise<void> {
    await this.emit({
      userId,
      companyId,
      eventType: `macom.content.${input.kind}`,
      values: {
        title: input.title,
        channel: input.channel,
        planned_at: input.plannedAt,
      },
      resourceType: 'content_item',
      resourceId: input.contentId,
    });
  }

  /**
   * CD-269 — a Lead from a campaign channel: a new one in the receiving
   * team's pool (`routed`, to the team head), one that matched an existing
   * customer (`customer`, to the account owner), or the same person
   * registering again on an open Lead (`repeat`, to its owner).
   */
  async campaignLead(
    userId: string,
    companyId: string,
    input: {
      kind: 'routed' | 'customer' | 'repeat';
      leadId: string;
      name: string;
      campaign: string;
      source: string;
    },
  ): Promise<void> {
    await this.emit({
      userId,
      companyId,
      eventType: `crm.campaign_lead.${input.kind}`,
      values: {
        name: input.name,
        campaign: input.campaign,
        source: input.source,
      },
      resourceType: 'lead',
      resourceId: input.leadId,
    });
  }

  /** ระบบออกเลขล่มและเอกสารได้เลข default — ครั้งแรกของรอบ (ถึงผู้ดูแลเลขรัน). */
  async runNumberOutage(
    userId: string,
    companyId: string,
    number: string,
  ): Promise<void> {
    await this.emit({
      userId,
      companyId,
      eventType: 'system.run_number_outage',
      values: { number },
      resourceType: null,
      resourceId: null,
    });
  }

  /**
   * CD-294 — an existing customer showed interest on an AI SMART call: an
   * upsell deal was opened for the account owner (or the team head).
   */
  async smartKeeperInterest(
    userId: string,
    companyId: string,
    input: {
      opportunityId: string;
      opportunityCode: string;
      customer: string;
      summary: string;
    },
  ): Promise<void> {
    await this.emit({
      userId,
      companyId,
      eventType: 'crm.smart.keeper_interest',
      values: {
        customer: input.customer,
        opportunity_code: input.opportunityCode,
        summary: input.summary,
      },
      resourceType: 'opportunity',
      resourceId: input.opportunityId,
    });
  }

  /**
   * CD-244 — a cover with no contract nearing its end: a service-contract
   * offer was opened (`opened`) or is still open at a reminder step (`due`).
   */
  async maOffer(
    userId: string,
    companyId: string,
    input: {
      kind: 'opened' | 'due';
      title: string;
      customer: string;
      endOn: string;
      daysLeft: number;
      opportunityId: string;
      opportunityCode: string;
    },
  ): Promise<void> {
    await this.emit({
      userId,
      companyId,
      eventType: `crm.ma_offer.${input.kind}`,
      values: {
        title: input.title,
        customer: input.customer,
        end_on: input.endOn,
        days_left: String(input.daysLeft),
        opportunity_code: input.opportunityCode,
      },
      resourceType: 'opportunity',
      resourceId: input.opportunityId,
    });
  }

  /**
   * CD-241 — an out-of-hours case sent to whoever is on call, or handed on
   * to the backup when the first did not receive it in time.
   */
  async onCallDispatched(
    userId: string,
    companyId: string,
    input: {
      requestId: string;
      requestNo: string | null;
      subject: string;
      reason: string;
    },
  ): Promise<void> {
    await this.emit({
      userId,
      companyId,
      eventType: 'service.oncall.dispatched',
      values: {
        request_no: input.requestNo ?? input.requestId,
        subject: input.subject,
        reason: input.reason,
      },
      resourceType: 'request',
      resourceId: input.requestId,
    });
  }

  async projectCostAlert(
    userId: string,
    companyId: string,
    input: {
      project: { id: string; projectNo: string; name: string };
      category: string;
      level: 'warn' | 'over';
      budget: number;
      actual: number;
      pct: number | null;
    },
  ): Promise<void> {
    const baht = (value: number) =>
      value.toLocaleString('th-TH', { maximumFractionDigits: 2 });
    await this.emit({
      userId,
      companyId,
      eventType: `pm.cost.${input.level}`,
      values: {
        project_no: input.project.projectNo,
        project: input.project.name,
        category: input.category,
        budget: baht(input.budget),
        actual: baht(input.actual),
        pct: input.pct === null ? 'ไม่มีงบ' : `${input.pct}%`,
      },
      resourceType: 'project',
      resourceId: input.project.id,
    });
  }

  /** CD-182 — a milestone that unlocks an installment was achieved. */
  async milestoneAchieved(
    userId: string,
    companyId: string,
    input: {
      project: { id: string; projectNo: string };
      milestone: string;
      installment: { seq: number; label: string; amount: number };
    },
  ): Promise<void> {
    await this.emit({
      userId,
      companyId,
      eventType: 'pm.milestone.achieved',
      values: {
        project_no: input.project.projectNo,
        milestone: input.milestone,
        installment_seq: String(input.installment.seq),
        installment_label: input.installment.label,
        amount: input.installment.amount.toLocaleString('th-TH', {
          maximumFractionDigits: 2,
        }),
      },
      resourceType: 'project',
      resourceId: input.project.id,
    });
  }

  /** CD-149 — the MSA a contract is made under was changed. */
  async masterAgreementChanged(
    userId: string,
    companyId: string,
    master: { contractNo: string; title: string },
    contract: { id: string; contractNo: string },
    change: string,
  ): Promise<void> {
    await this.emit({
      userId,
      companyId,
      eventType: 'legal.msa.changed',
      values: {
        master_no: master.contractNo,
        master_title: master.title,
        contract_no: contract.contractNo,
        change,
      },
      resourceType: 'customer_contract',
      resourceId: contract.id,
    });
  }

  /** CD-78 — a number held for a deal expires soon, or has expired. */
  async phoneReservationExpiry(
    userId: string,
    companyId: string,
    opportunity: { id: string; opportunityCode: string; title: string },
    reservation: { number: string; expiresOn: string },
    expired: boolean,
  ): Promise<void> {
    await this.emit({
      userId,
      companyId,
      eventType: expired
        ? 'crm.phone_reservation.expired'
        : 'crm.phone_reservation.expiring',
      values: {
        number: formatPhoneNumber(reservation.number),
        expires_on: reservation.expiresOn,
        opportunity_code: opportunity.opportunityCode,
        opportunity_title: opportunity.title,
      },
      resourceType: 'opportunity',
      resourceId: opportunity.id,
    });
  }

  /** CD-70 — a renewal deal was opened from a contract's end date. */
  async contractRenewalOpened(
    userId: string,
    companyId: string,
    contract: { contractNo: string; title: string },
    deal: { id: string; opportunityCode: string },
    daysLeft: number,
  ): Promise<void> {
    await this.emit({
      userId,
      companyId,
      eventType: 'crm.contract.renewal_opened',
      values: {
        contract_no: contract.contractNo,
        contract_title: contract.title,
        days_left: String(daysLeft),
        opportunity_code: deal.opportunityCode,
      },
      resourceType: 'opportunity',
      resourceId: deal.id,
    });
  }

  /** CD-70 — each reminder step of the company's rule (CD-53), while the deal is open. */
  async contractRenewalDue(
    userId: string,
    companyId: string,
    contract: { contractNo: string; title: string },
    deal: { id: string; opportunityCode: string },
    daysLeft: number,
  ): Promise<void> {
    await this.emit({
      userId,
      companyId,
      eventType: 'crm.contract.renewal_due',
      values: {
        contract_no: contract.contractNo,
        contract_title: contract.title,
        days_left: String(daysLeft),
        opportunity_code: deal.opportunityCode,
      },
      resourceType: 'opportunity',
      resourceId: deal.id,
    });
  }

  /** CD-86 — a customer's account review is due (the `customer.review` rule). */
  async accountReviewDue(
    userId: string,
    companyId: string,
    customer: { id: string; customerCode: string; nameTh: string },
    reviewOn: string,
  ): Promise<void> {
    await this.emit({
      userId,
      companyId,
      eventType: 'crm.account.review_due',
      values: {
        customer_code: customer.customerCode,
        customer_name: customer.nameTh,
        review_on: reviewOn,
      },
      resourceType: 'customer',
      resourceId: customer.id,
    });
  }

  /** Call log ที่ผู้บันทึกตั้งวันติดตามไว้ ใกล้ถึงเวลา. */
  async callLogFollowUp(
    userId: string,
    companyId: string,
    callLog: {
      id: string;
      callLogNo: string;
      subject: string;
      customer: string | null;
      followUpAt: Date;
    },
  ): Promise<void> {
    await this.emit({
      userId,
      companyId,
      eventType: 'coordination.call_log.follow_up',
      values: {
        call_log_no: callLog.callLogNo,
        subject: callLog.subject,
        customer_name: callLog.customer ?? 'ไม่ระบุลูกค้า',
        follow_up_at: callLog.followUpAt.toLocaleString('th-TH', {
          timeZone: 'Asia/Bangkok',
          day: 'numeric',
          month: 'short',
          hour: '2-digit',
          minute: '2-digit',
        }),
      },
      resourceType: 'call_log',
      resourceId: callLog.id,
    });
  }

  /** Something happened to a Ticket, or its time is running out. */
  async ticketNotice(
    userIds: readonly string[],
    companyId: string,
    ticketId: string,
    event: TicketNotice | TicketReminderEvent,
    values: Record<string, string>,
  ): Promise<void> {
    await this.emitTo(userIds, {
      companyId,
      eventType: ticketEventType(event),
      values,
      resourceType: 'ticket',
      resourceId: ticketId,
    });
  }

  /** CD-53 — an open SAP invoice has passed one of the rule's overdue steps. */
  async invoiceOverdue(
    userId: string,
    companyId: string,
    customer: { id: string; customerCode: string; nameTh: string },
    invoice: {
      docNo: string;
      dueOn: string;
      outstanding: number;
      currency: string;
    },
    daysOverdue: number,
  ): Promise<void> {
    await this.emit({
      userId,
      companyId,
      eventType: 'crm.invoice.overdue',
      values: {
        doc_no: invoice.docNo,
        customer_code: customer.customerCode,
        customer_name: customer.nameTh,
        due_on: invoice.dueOn,
        days_overdue: String(daysOverdue),
        outstanding: invoice.outstanding.toLocaleString('en-US', {
          minimumFractionDigits: 2,
          maximumFractionDigits: 2,
        }),
        currency: invoice.currency,
      },
      resourceType: 'customer',
      resourceId: customer.id,
    });
  }

  /** CD-61 — a customer's KYC runs out within the warning window. */
  async kycExpiring(
    userId: string,
    companyId: string,
    customer: { id: string; customerCode: string; nameTh: string },
    expiresOn: string,
  ): Promise<void> {
    await this.emit({
      userId,
      companyId,
      eventType: 'crm.kyc.expiring',
      values: {
        customer_code: customer.customerCode,
        customer_name: customer.nameTh,
        expires_on: expiresOn,
      },
      resourceType: 'customer',
      resourceId: customer.id,
    });
  }

  /** CD-61 — a customer's KYC has run out; it is unverified again. */
  async kycExpired(
    userId: string,
    companyId: string,
    customer: { id: string; customerCode: string; nameTh: string },
    expiresOn: string,
  ): Promise<void> {
    await this.emit({
      userId,
      companyId,
      eventType: 'crm.kyc.expired',
      values: {
        customer_code: customer.customerCode,
        customer_name: customer.nameTh,
        expires_on: expiresOn,
      },
      resourceType: 'customer',
      resourceId: customer.id,
    });
  }

  /**
   * CD-84 — a won deal's handover: sent (to the receiving team's head),
   * accepted or returned (to the deal's owner and whoever sent it).
   */
  async handoverChanged(
    userIds: readonly (string | null)[],
    companyId: string,
    event: 'submitted' | 'accepted' | 'returned',
    handover: { id: string },
    values: {
      opportunity_code: string;
      opportunity_title: string;
      customer_name: string;
      team_name: string;
      sender_name: string;
      actor_name: string;
      reason?: string;
    },
  ): Promise<void> {
    await this.emitTo(userIds, {
      companyId,
      eventType: `crm.handover.${event}`,
      values: { ...values, reason: values.reason ?? '' },
      resourceType: 'sales_handover',
      resourceId: handover.id,
    });
  }

  /**
   * เส้นทาง Lead ถึงบริการ Phase 0 — the team table gave someone work
   * (`workflow.assigned`), or a workflow step tells someone something
   * (`workflow.notice`). The resource is what the notice opens.
   */
  async workflowNotice(
    userId: string,
    companyId: string,
    eventType: 'workflow.assigned' | 'workflow.notice',
    values: Record<string, string>,
    resource: { type: string; id: string } | null,
  ): Promise<void> {
    await this.emit({
      userId,
      companyId,
      eventType,
      values,
      resourceType: resource?.type ?? null,
      resourceId: resource?.id ?? null,
    });
  }

  /**
   * CD-54 — the wording for one event in one company: the company's own if
   * it saved one, else the standard. An event the catalog does not declare
   * throws — wording must not live only inside a caller again.
   */
  async render(
    companyId: string,
    eventType: string,
    values: Record<string, string>,
  ): Promise<{ title: string; body: string }> {
    const definition = templateOf(eventType);
    if (!definition) {
      throw new Error(`no notification template for ${eventType}`);
    }
    const own = await this.prisma.notificationTemplate.findUnique({
      where: { companyId_eventType: { companyId, eventType } },
      select: { title: true, body: true },
    });
    return {
      title: renderTemplate(own?.title ?? definition.title, values),
      body: renderTemplate(own?.body ?? definition.body, values),
    };
  }

  private async emit(
    event: {
      userId: string;
      companyId: string;
      eventType: string;
      values: Record<string, string>;
      resourceType: string | null;
      resourceId: string | null;
    },
    /** In the app and nowhere else — no email, no Teams (17 ธ.ค. 2569). */
    options: { inAppOnly?: boolean } = {},
  ): Promise<void> {
    const { values, ...rest } = event;
    try {
      const entry = {
        ...rest,
        ...(await this.render(event.companyId, event.eventType, values)),
      };

      // CD-52 — the recipient's choice for this kind of event.
      const preference = await this.prisma.notificationPreference.findUnique({
        where: {
          userId_companyId: {
            userId: entry.userId,
            companyId: entry.companyId,
          },
        },
        select: {
          emailEnabled: true,
          teamsEnabled: true,
          categorySettings: true,
        },
      });
      const setting = settingOf(
        preference?.categorySettings,
        categoryOf(entry.eventType),
      );
      // An in-app-only notice is never held: the digest would mail it.
      const held = !options.inAppOnly && setting.frequency === 'daily';

      const notification = await this.prisma.notification.create({
        data: { ...entry, heldForDigest: held },
      });

      // In-app is delivered the moment the row exists — or, when held, logged
      // as queued until the digest carries it (NotificationDigestService).
      await this.prisma.notificationDeliveryLog.create({
        data: {
          notificationId: notification.id,
          channel: 'in_app',
          target: entry.userId,
          status: held ? 'queued' : 'sent',
          sentAt: held ? null : new Date(),
        },
      });

      if (options.inAppOnly) return;

      // CD-52: the email switch is honoured — before, it was recorded and
      // ignored. A held item's email goes with the digest.
      if (
        !held &&
        preference?.emailEnabled !== false &&
        setting.email &&
        (await this.emailEnabledEvents(entry.companyId, [entry.eventType])).has(
          entry.eventType,
        )
      ) {
        await this.deliverEmail(notification.id, entry);
      }
      // CD-51: queued, not sent here — TeamsDeliveryService sends it.
      if (!held && preference?.teamsEnabled !== false) {
        await this.queueTeams(notification.id, entry.userId);
      }
    } catch (error) {
      this.logger.error(
        `Failed to emit ${event.eventType} for ${event.userId}`,
        error instanceof Error ? error.stack : undefined,
      );
    }
  }

  /**
   * Which of these events the company's admin switched email on for.
   * No row = off, so an event nobody touched sends no email.
   */
  async emailEnabledEvents(
    companyId: string,
    eventTypes: string[],
  ): Promise<Set<string>> {
    const rows = await this.prisma.notificationEmailSetting.findMany({
      where: { companyId, eventType: { in: eventTypes }, enabled: true },
      select: { eventType: true },
    });
    return new Set(rows.map((row) => row.eventType));
  }

  /**
   * Also used for the digest — one email carrying the day's held items.
   * CD-54: signed with the company's letterhead (the one on its quotations).
   */
  async deliverEmail(
    notificationId: string,
    entry: { userId: string; companyId: string; title: string; body: string },
  ): Promise<void> {
    const user = await this.prisma.user.findUnique({
      where: { id: entry.userId },
      select: { email: true },
    });

    if (!user?.email) return;

    const company = await this.prisma.company.findUnique({
      where: { id: entry.companyId },
      select: {
        name: true,
        crmConfig: {
          select: {
            letterheadNameTh: true,
            letterheadAddress: true,
            letterheadPhone: true,
            letterheadEmail: true,
            letterheadWebsite: true,
          },
        },
      },
    });
    const body = company
      ? `${entry.body}\n\n${emailSignature(company.name, company.crmConfig)}`
      : entry.body;

    // Recorded as `failed` when there is no mail server or it refused, because
    // that is what happened. A mail failure never fails the action that raised it.
    let error: string | null = this.email.isConfigured
      ? null
      : 'SMTP not configured (SMTP_HOST is not set)';
    try {
      await this.email.send({
        to: user.email,
        subject: entry.title,
        body,
      });
    } catch (cause) {
      error = (cause instanceof Error ? cause.message : String(cause)).slice(
        0,
        500,
      );
      this.logger.warn(`email to ${user.email} failed: ${error}`);
    }

    await this.prisma.notificationDeliveryLog.create({
      data: {
        notificationId,
        channel: 'email',
        target: user.email,
        status: error === null ? 'sent' : 'failed',
        error,
        sentAt: error === null ? new Date() : null,
      },
    });
  }

  /**
   * CD-51 — a Teams message waiting for the worker. Nothing when the channel
   * is off (TEAMS_MODE unset): no row that could only ever fail.
   */
  async queueTeams(notificationId: string, userId: string): Promise<void> {
    if (!this.teams) return;
    await this.prisma.notificationDeliveryLog.create({
      data: {
        notificationId,
        channel: 'teams',
        target: userId,
        status: 'queued',
      },
    });
  }

  // --- SUP-03: channel preferences ---------------------------------------

  /**
   * The caller's channel choices for the active company.
   *
   * Returns the default rather than `404` when nothing was ever saved: a
   * preference row is created on first change, and a screen that had to treat
   * "never touched" as an error state would show one to every new user.
   *
   * `in_app` is reported as a fixed `true` — §09 makes it mandatory, and
   * showing it as a switch that cannot move is clearer than hiding the fact
   * that the channel exists.
   */
  async getPreferences(actor: Principal): Promise<NotificationPreferencesView> {
    const key = { userId: actor.userId, companyId: actor.activeCompanyId };
    const [found, line] = await Promise.all([
      this.prisma.notificationPreference.findUnique({
        where: { userId_companyId: key },
      }),
      this.prisma.userLineAccount.findUnique({
        where: { userId_companyId: key },
        select: { id: true },
      }),
    ]);

    return {
      in_app: true,
      in_app_locked: true,
      email: found?.emailEnabled ?? true,
      // False while no mail server is set, so the screen does not promise
      // delivery that will not happen.
      email_delivery_available: this.email.isConfigured,
      teams: found?.teamsEnabled ?? true,
      teams_available: Boolean(this.teams),
      line_approval: found?.lineApprovalEnabled ?? true,
      line_linked: Boolean(line),
      // CD-52
      digest_hour: found?.digestHour ?? DEFAULT_DIGEST_HOUR,
      categories: NOTIFICATION_CATEGORIES.map((key) => ({
        key,
        digestible: DIGESTIBLE.has(key),
        ...settingOf(found?.categorySettings, key),
      })),
    };
  }

  /**
   * Records the choices. Upsert, because the row only exists once changed.
   * Every field is optional so a screen can send only what it edits.
   *
   * CD-52: a category that cannot be batched (SLA) refuses `daily` rather
   * than quietly storing it — a late request heard about tomorrow is too late.
   */
  async updatePreferences(
    actor: Principal,
    dto: {
      email?: boolean;
      teams?: boolean;
      line_approval?: boolean;
      digest_hour?: number;
      categories?: Record<string, { email?: boolean; frequency?: string }>;
    },
  ): Promise<NotificationPreferencesView> {
    const where = {
      userId_companyId: {
        userId: actor.userId,
        companyId: actor.activeCompanyId,
      },
    };
    const existing = await this.prisma.notificationPreference.findUnique({
      where,
      select: { categorySettings: true },
    });

    let categorySettings: Record<string, CategorySetting> | undefined;
    if (dto.categories) {
      categorySettings = {};
      for (const key of NOTIFICATION_CATEGORIES) {
        const current = settingOf(existing?.categorySettings, key);
        const change = dto.categories[key] ?? {};
        const frequency = change.frequency ?? current.frequency;
        if (frequency !== 'immediate' && frequency !== 'daily') {
          throw new AppError('VALIDATION_FAILED', 'ความถี่ไม่ถูกต้อง', [
            { field: `categories.${key}.frequency`, reason: String(frequency) },
          ]);
        }
        if (frequency === 'daily' && !DIGESTIBLE.has(key)) {
          throw new AppError(
            'VALIDATION_FAILED',
            'การแจ้งเตือนเรื่องเกินกำหนดต้องส่งทันที — รวมเป็นสรุปรายวันไม่ได้',
            [
              {
                field: `categories.${key}.frequency`,
                reason: 'not_digestible',
              },
            ],
          );
        }
        categorySettings[key] = {
          email: change.email ?? current.email,
          frequency,
        };
      }
    }

    const data = {
      ...(dto.email !== undefined ? { emailEnabled: dto.email } : {}),
      ...(dto.teams !== undefined ? { teamsEnabled: dto.teams } : {}),
      ...(dto.line_approval !== undefined
        ? { lineApprovalEnabled: dto.line_approval }
        : {}),
      ...(dto.digest_hour !== undefined ? { digestHour: dto.digest_hour } : {}),
      ...(categorySettings
        ? {
            categorySettings:
              categorySettings as unknown as Prisma.InputJsonValue,
          }
        : {}),
    };

    await this.prisma.notificationPreference.upsert({
      where,
      create: {
        userId: actor.userId,
        companyId: actor.activeCompanyId,
        ...data,
      },
      update: data,
    });

    return this.getPreferences(actor);
  }
}

/** Everyone the step named; the pre-`candidateUserIds` fallback is the one approver. */
function candidatesOf(step: ApprovalStep): string[] {
  if (step.candidateUserIds.length) return step.candidateUserIds;
  return step.approverUserId ? [step.approverUserId] : [];
}

function candidatesAt(approvalCase: CaseWithSteps, stepNo: number): string[] {
  return approvalCase.steps
    .filter((step) => step.stepNo === stepNo)
    .flatMap(candidatesOf);
}

/** Which stage routed a case, read off its subject like `decide` does. */
function stageOf(subjectType: string): 'pre' | 'step' | 'post' {
  if (subjectType.endsWith(':pre')) return 'pre';
  if (subjectType.includes(':step:')) return 'step';
  return 'post';
}

/** `021008888` → `02-100-8888`, `0861234567` → `086-123-4567`. */
export function formatPhoneNumber(number: string): string {
  if (/^02\d{7}$/.test(number)) {
    return `${number.slice(0, 2)}-${number.slice(2, 5)}-${number.slice(5)}`;
  }
  if (/^0\d{9}$/.test(number)) {
    return `${number.slice(0, 3)}-${number.slice(3, 6)}-${number.slice(6)}`;
  }
  return number;
}

/** CD-231 — a YYYY-MM-DD day as the Thai calendar writes it. */
function thaiPeriod(from: string, to: string): string {
  return from === to ? thaiDay(from) : `${thaiDay(from)} – ${thaiDay(to)}`;
}

export function thaiDay(value: string): string {
  return new Date(`${value}T00:00:00Z`).toLocaleDateString('th-TH', {
    timeZone: 'UTC',
  });
}
