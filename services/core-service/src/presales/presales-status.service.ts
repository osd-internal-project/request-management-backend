import { Injectable } from '@nestjs/common';
import {
  AppError,
  AuditWriter,
  PrismaTransactionService,
  auditActor,
  hasPermission,
} from '@request-management/share';
import type { Principal } from '@request-management/share';
import { RequestRepository } from '../requests/request.repository';
import { awaitsAcceptance } from '../requests/request-rules';
import { PresalesRequestsService } from './presales-requests.service';
import { DOMAIN_EVENTS } from '../events/event-catalog';
import { DomainEventsService } from '../events/domain-events.service';
import { matchesTypes } from '../workflow-trigger/workflow-trigger-rules';
import {
  WorkflowStartRepository,
  WorkflowTriggerRepository,
} from '../workflow-trigger/workflow-trigger.repository';
import type {
  ApplyPresalesGateDto,
  RequestPresalesActionDto,
  SetPresalesPhaseDto,
} from './presales-status.dto';
import {
  ACTION_RULES,
  PENDING_ACTION_MS,
  availableActions,
  canSetPhase,
  isOpen,
  presalesStatusOf,
} from './presales-status-rules';
import {
  PresalesRequestRepository,
  PresalesRequestStatusEventRepository,
} from './solution.repositories';

interface Row {
  id: string;
  companyId: string;
  requestId: string;
  opportunityCode: string | null;
  title: string;
  projectTypeCode: string | null;
  projectTypeName: string | null;
  priority: string | null;
  requiredDate: Date | null;
  gate: string | null;
  workPhase: string | null;
  workflowInstanceId: string | null;
  pendingAction: string | null;
  pendingActionAt: Date | null;
  request: {
    requestNo: string | null;
    status: string;
    requesterId: string;
    receiverUserId: string | null;
    assigneeUserId: string | null;
    handoverAt: Date | null;
  };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const ROW_SELECT = {
  id: true,
  companyId: true,
  requestId: true,
  opportunityCode: true,
  title: true,
  projectTypeCode: true,
  projectTypeName: true,
  priority: true,
  requiredDate: true,
  gate: true,
  workPhase: true,
  workflowInstanceId: true,
  pendingAction: true,
  pendingActionAt: true,
  request: {
    select: {
      requestNo: true,
      status: true,
      requesterId: true,
      receiverUserId: true,
      assigneeUserId: true,
      handoverAt: true,
    },
  },
} as const;

/**
 * CD-298 — the status of a Pre-Sales request. OSD Workflow decides the gates
 * and records them through {@link applyGate}; the engineer sets the work
 * phase through {@link setPhase}. Every change writes its history row and its
 * audit entry in the same transaction. Core keeps no transition table for
 * the gates: the process is the workflow's.
 */
@Injectable()
export class PresalesStatusService {
  constructor(
    private readonly rows: PresalesRequestRepository,
    private readonly events: PresalesRequestStatusEventRepository,
    private readonly requests: RequestRepository,
    private readonly index: PresalesRequestsService,
    private readonly audit: AuditWriter,
    private readonly transactions: PrismaTransactionService,
    private readonly triggers: WorkflowTriggerRepository,
    private readonly starts: WorkflowStartRepository,
    private readonly domainEvents: DomainEventsService,
  ) {}

  /** For the workflow's Decision nodes and task texts: where the request stands. */
  async facts(ref: string, actor: Principal) {
    return this.view(await this.require(ref, actor.activeCompanyId));
  }

  /** For the request page: null-shaped answer when this is not a Pre-Sales request. */
  async forRequest(requestId: string, actor: Principal) {
    const row = await this.find(requestId, actor.activeCompanyId);
    if (!row) return { is_presales_request: false as const };
    const history = (await this.events.findMany({
      where: { companyId: row.companyId, presalesRequestId: row.id },
      orderBy: { createdAt: 'desc' },
      take: 100,
      select: {
        id: true,
        kind: true,
        fromValue: true,
        toValue: true,
        note: true,
        source: true,
        actorUserId: true,
        actorLabel: true,
        createdAt: true,
      },
    })) as unknown[];
    return {
      is_presales_request: true as const,
      ...this.view(row),
      can_set_phase: canSetPhase(factsOf(row)),
      // the gate buttons this person may press, and whether a note is required
      actions: availableActions(factsOf(row), askerOf(row, actor)).map(
        (action) => ({
          action,
          note_required: ACTION_RULES[action].noteRequired,
        }),
      ),
      history,
    };
  }

  /**
   * Records the gate the workflow decided. Only refuses what the data cannot
   * hold — a request that is not open — never a move it disagrees with.
   */
  async applyGate(ref: string, dto: ApplyPresalesGateDto, actor: Principal) {
    const row = await this.require(ref, actor.activeCompanyId);

    if (dto.event_id) {
      const seen = await this.events.findFirst({
        where: { companyId: row.companyId, eventId: dto.event_id },
        select: { id: true },
      });
      // A retried step: the gate is already recorded.
      if (seen) return { ...this.view(row), changed: false };
    }
    if (!isOpen(row.request.status)) {
      throw new AppError(
        'CONFLICT',
        'คำขอนี้ยังไม่ได้ยื่น หรือปิดไปแล้ว — บันทึกด่านไม่ได้',
        [{ field: 'request_status', reason: row.request.status }],
      );
    }
    if (row.gate === dto.gate && !dto.event_id) {
      return { ...this.view(row), changed: false };
    }

    const instanceId =
      given(dto.instance_id) ??
      (await this.startedInstance(row.companyId, dto.event_id)) ??
      row.workflowInstanceId;
    await this.transactions.execute(async (prisma) => {
      await this.rows.update(
        {
          where: { id: row.id },
          data: {
            gate: dto.gate,
            workflowInstanceId: instanceId,
            // the workflow has answered whatever was asked
            pendingAction: null,
            pendingActionAt: null,
          },
        },
        { prisma },
      );
      await this.events.create(
        {
          data: {
            companyId: row.companyId,
            presalesRequestId: row.id,
            kind: 'gate',
            fromValue: row.gate,
            toValue: dto.gate,
            note: given(dto.note),
            source: 'workflow',
            actorUserId: actor.isServiceAccount ? null : actor.userId,
            actorLabel: given(dto.actor_email),
            workflowInstanceId: instanceId,
            eventId: dto.event_id ?? null,
          },
        },
        { prisma },
      );
      await this.audit.record(
        {
          eventType: 'presales.request.gate_applied',
          companyId: row.companyId,
          ...auditActor(actor),
          resourceType: 'presales_request',
          resourceId: row.requestId,
          before: { gate: row.gate },
          after: {
            gate: dto.gate,
            instanceId,
            actorEmail: dto.actor_email ?? null,
          },
        },
        { prisma },
      );
    });
    return {
      ...this.view({ ...row, gate: dto.gate, pendingAction: null }),
      changed: true,
    };
  }

  /** The engineer moves the work phase; allowed only while the work is theirs. */
  async setPhase(
    requestId: string,
    dto: SetPresalesPhaseDto,
    actor: Principal,
  ) {
    const row = await this.require(requestId, actor.activeCompanyId);
    if (!canSetPhase(factsOf(row))) {
      throw new AppError(
        'CONFLICT',
        'เปลี่ยนช่วงงานได้เฉพาะตอนคำขอกำลังดำเนินการ และไม่ได้อยู่ระหว่างตรวจ อนุมัติ หรือรอคนที่รับโอนงานกดรับ',
        [{ field: 'status', reason: presalesStatusOf(factsOf(row)) }],
      );
    }
    if (row.workPhase === dto.phase) {
      return { ...this.view(row), changed: false };
    }
    await this.transactions.execute(async (prisma) => {
      await this.rows.update(
        { where: { id: row.id }, data: { workPhase: dto.phase } },
        { prisma },
      );
      await this.events.create(
        {
          data: {
            companyId: row.companyId,
            presalesRequestId: row.id,
            kind: 'phase',
            fromValue: row.workPhase,
            toValue: dto.phase,
            note: dto.note?.trim() || null,
            source: 'user',
            actorUserId: actor.userId,
          },
        },
        { prisma },
      );
      await this.audit.record(
        {
          eventType: 'presales.request.phase_set',
          companyId: row.companyId,
          ...auditActor(actor),
          resourceType: 'presales_request',
          resourceId: row.requestId,
          before: { workPhase: row.workPhase },
          after: { workPhase: dto.phase },
        },
        { prisma },
      );
    });
    return { ...this.view({ ...row, workPhase: dto.phase }), changed: true };
  }

  /**
   * A gate button. Records who asked for what and tells OSD Workflow, which
   * decides the gate and answers through {@link applyGate}; nothing moves here.
   */
  async requestAction(
    requestId: string,
    dto: RequestPresalesActionDto,
    actor: Principal,
  ) {
    const row = await this.require(requestId, actor.activeCompanyId);
    const allowed = availableActions(factsOf(row), askerOf(row, actor));
    if (!allowed.includes(dto.action)) {
      throw new AppError(
        'CONFLICT',
        'ทำรายการนี้ไม่ได้ในสถานะปัจจุบัน หรือคุณไม่ใช่ผู้มีหน้าที่ในขั้นนี้',
        [{ field: 'action', reason: presalesStatusOf(factsOf(row)) }],
      );
    }
    const note = dto.note?.trim() || null;
    if (ACTION_RULES[dto.action].noteRequired && !note) {
      throw new AppError('VALIDATION_FAILED', 'กรุณาระบุเหตุผล', [
        { field: 'note', reason: 'required' },
      ]);
    }
    if (isPending(row)) {
      throw new AppError(
        'CONFLICT',
        'มีรายการที่กดไว้ก่อนหน้าและ OSD Workflow ยังไม่ตอบ — รอสักครู่แล้วลองใหม่',
        [{ field: 'action', reason: 'pending' }],
      );
    }
    // Nothing would answer a press no workflow listens for.
    const listening = (
      (await this.triggers.findMany({
        where: {
          companyId: row.companyId,
          eventKey: DOMAIN_EVENTS.presalesActionRequested,
          active: true,
        },
        select: { typeCodes: true },
      })) as { typeCodes: string[] }[]
    ).some((trigger) =>
      matchesTypes(trigger.typeCodes, { action: dto.action }, 'action'),
    );
    if (!listening) {
      throw new AppError(
        'CONFLICT',
        'ยังไม่ได้ตั้ง workflow ของปุ่มนี้ — ให้ผู้ดูแลระบบตั้งที่ ตั้งค่า → เริ่ม workflow จากเหตุการณ์',
        [{ field: 'action', reason: 'no_workflow' }],
      );
    }

    const now = new Date();
    const event = await this.transactions.execute(async (prisma) => {
      await this.rows.update(
        {
          where: { id: row.id },
          data: { pendingAction: dto.action, pendingActionAt: now },
        },
        { prisma },
      );
      const created = (await this.events.create(
        {
          data: {
            companyId: row.companyId,
            presalesRequestId: row.id,
            kind: 'action',
            fromValue: presalesStatusOf(factsOf(row)),
            toValue: dto.action,
            note,
            source: 'user',
            actorUserId: actor.userId,
            actorLabel: actor.email,
          },
          select: { id: true },
        },
        { prisma },
      )) as { id: string };
      await this.audit.record(
        {
          eventType: 'presales.request.action_requested',
          companyId: row.companyId,
          ...auditActor(actor),
          resourceType: 'presales_request',
          resourceId: row.requestId,
          after: { action: dto.action, note },
        },
        { prisma },
      );
      return created;
    });

    // After the commit — a slow or failing workflow never holds the transaction.
    await this.domainEvents.emit({
      name: DOMAIN_EVENTS.presalesActionRequested,
      payload: {
        company_id: row.companyId,
        action_id: event.id,
        action: dto.action,
        request_id: row.requestId,
        request_no: row.request.requestNo,
        actor_user_id: actor.userId,
        actor_email: actor.email,
        note,
      },
    });
    return {
      ...this.view({ ...row, pendingAction: dto.action, pendingActionAt: now }),
      action_id: event.id,
    };
  }

  /**
   * The run a button press started. OSD Workflow does not hand a run its own
   * id, so it is read from what we kept when we started it (`workflow_starts`).
   */
  private async startedInstance(
    companyId: string,
    eventId: string | undefined,
  ): Promise<string | null> {
    if (!eventId) return null;
    const start = (await this.starts.findFirst({
      where: {
        companyId,
        resourceType: 'presales_action',
        resourceId: eventId,
        instanceId: { not: null },
      },
      orderBy: { createdAt: 'desc' },
      select: { instanceId: true },
    })) as { instanceId: string | null } | null;
    return start?.instanceId ?? null;
  }

  private async require(ref: string, companyId: string): Promise<Row> {
    const row = await this.find(ref, companyId);
    // SCOPE-03: another company's request, or one that is not Pre-Sales, answers 404.
    if (!row) throw new AppError('NOT_FOUND', 'ไม่พบคำขอ Pre-Sales ที่ระบุ');
    return row;
  }

  /** By request id or request number, inside the company. */
  private async find(ref: string, companyId: string): Promise<Row | null> {
    const request = (await this.requests.findFirst({
      where: {
        companyId,
        ...(UUID.test(ref) ? { id: ref } : { requestNo: ref }),
      },
      select: { id: true },
    })) as { id: string } | null;
    if (!request) return null;

    const load = () =>
      this.rows.findFirst({
        where: { companyId, requestId: request.id },
        select: ROW_SELECT,
      }) as Promise<Row | null>;
    const row = await load();
    if (row) return row;
    // Submitted before the index existed, or its listener failed: write it now.
    return (await this.index.sync(request.id, companyId)) ? load() : null;
  }

  private view(row: Row) {
    return {
      request_id: row.requestId,
      request_no: row.request.requestNo,
      request_status: row.request.status,
      status: presalesStatusOf(factsOf(row)),
      gate: row.gate,
      work_phase: row.workPhase,
      title: row.title,
      project_type_code: row.projectTypeCode,
      project_type_name: row.projectTypeName,
      priority: row.priority,
      required_date: row.requiredDate,
      opportunity_code: row.opportunityCode,
      requester_id: row.request.requesterId,
      receiver_user_id: row.request.receiverUserId,
      assignee_user_id: row.request.assigneeUserId,
      workflow_instance_id: row.workflowInstanceId,
      pending_action: isPending(row) ? row.pendingAction : null,
    };
  }
}

/** A workflow template sends `-` for "none" (see workflow-trigger-rules). */
function given(value: string | undefined): string | null {
  const text = value?.trim();
  return text && text !== '-' ? text : null;
}

function factsOf(row: Row) {
  return {
    requestStatus: row.request.status,
    gate: row.gate,
    workPhase: row.workPhase,
    assigned: !!row.request.assigneeUserId,
    awaitsAcceptance: awaitsAcceptance(row.request),
  };
}

function askerOf(row: Row, actor: Principal) {
  return {
    canManage: hasPermission(actor, 'presales.solution.manage'),
    canDecide: hasPermission(actor, 'approval.decide'),
    isRequester: row.request.requesterId === actor.userId,
    isAssignee: row.request.assigneeUserId === actor.userId,
  };
}

/** A press the workflow has not answered, and is still expected to. */
function isPending(row: Row): boolean {
  return (
    !!row.pendingAction &&
    !!row.pendingActionAt &&
    Date.now() - row.pendingActionAt.getTime() < PENDING_ACTION_MS
  );
}
