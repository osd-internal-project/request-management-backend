import { Injectable, Logger, Optional } from '@nestjs/common';
import { createHash, randomBytes } from 'crypto';
import {
  AppError,
  AuditWriter,
  auditActor,
  PrismaTransactionService,
  accessSubject,
  awaitingDecisionWhere,
  inApprovalRouteWhere,
  involvedRequestsWhere,
  visibleRequestsWhere,
  teamQueueBranches,
  resolveTargetCompany,
  paginated,
  toSkipTake,
} from '@request-management/share';
import { FormBindingRegistry } from './form-binding.registry';
import { FormOptionSources } from './form-option-sources';
import type { Principal } from '@request-management/share';
import type { ApiKeyContext } from '../principal/api-key.service';
import { Prisma } from '@prisma/client';
import type { RequestSeverity, RequestStatus } from '@prisma/client';
import { toFormFields } from './form-schema';
import {
  awaitsAcceptance,
  followsSlaRules,
  NO_HANDOVER,
  SLA_RULES,
} from './request-rules';
import { followUpDate } from './request-hold';
import { systemActor } from './system-actor';
import {
  assertTransition,
  OPEN_STATUSES,
  TERMINAL_STATUSES,
} from './request-state-machine';
import {
  assignableFrom,
  availableActions,
  HANDOVER_STATUSES,
  hasAuthority,
  holderUserIdOf,
  specFor,
  waitsForTeamOf,
  type RequestAction,
  type ActionableRequest,
} from './available-actions';
import { markFileDeleted } from '../files/stored-files';
import { AttachmentRepository } from './attachment.repository';
import type { RequestListRow } from './request.repository';
import {
  assertKnownDocCode,
  assertKnownReturnReason,
  assertReceiverFormComplete,
  assertSubmittable,
  assertUsableFormSchema,
  assertUsableSubRequestTypes,
  missingRequiredSubRequests,
  receiverFor,
  pickReceiver,
  QUEUE_UNIT_KINDS,
  type SubRequestTypeRule,
} from './submit-rules';
import {
  AFTER_WORK,
  BEFORE_WORK,
  stepExit,
  type ApprovalStage,
} from './approval-stage';
import {
  answersOf,
  asRecord,
  assertStepExitable,
  backwardOptions,
  firstStep,
  isLastStep,
  nextForward,
  stepOf,
  type Flow,
  type FlowStep,
} from './request-flow';
import {
  asksNothing,
  holderOf,
  isSubmitMove,
  roleOf,
  scopeOf,
} from './request-flow-v2';
import {
  goesWithMain,
  labelOf,
  mayCancel,
  moveRefusal,
  toSummaryRow,
  type CancellableRequest,
  type OpenSubRequest,
} from './sub-requests';
import type { HandOverAction } from './request-hand-over';
import {
  RequestFlowService,
  type V2Request,
} from '../request-flow/request-flow.service';
import { toFlow } from '../request-flow/request-flow.repository';
import { nextRequestEventSeq } from './request-event-seq';
import { RunNumberClient } from '../run-number/run-number.client';
import {
  RequestDetail,
  RequestRepository,
  RequestWithType,
} from './request.repository';
import { RequestTypeRepository } from './request-type.repository';
import { RequestCommentRepository } from './request-comment.repository';
import { OrgUnitRepository } from '../access/org-unit.repository';
import { SlaService, type ClockSubject } from '../sla/sla.service';
import { applyComputedFields } from './computed-fields';
import {
  answersWithNeededBy,
  isNeededByKey,
  isPastDay,
  NEEDED_BY_FIELD,
  NEEDED_BY_TITLE,
  neededByChangedIn,
  neededByEdit,
  neededByOf,
  pastNeededBy,
  requiresNeededBy,
  takeNeededBy,
} from './needed-by-date';
import {
  formChanges,
  lockedFieldsOf,
  RECEIVER_LIVE_EDIT,
  REQUESTER_LIVE_EDIT,
  type EditSide,
  type FieldChange,
  type LockReason,
} from './request-edits';
import {
  assertSeverityGiven,
  readSeverityTargets,
  severityTargetProblems,
} from '../sla/severity';
import {
  ApprovalsService,
  type NewRound,
} from '../approvals/approvals.service';
import type {
  CaseWithSteps,
  OpenRound,
} from '../approvals/approval-case.repository';
import { judgedDataOf, type JudgedData } from './judged-data';
import {
  NotificationsService,
  type RequestProgress,
} from '../notifications/notifications.service';
import { DomainEventsService } from '../events/domain-events.service';
import { DOMAIN_EVENTS } from '../events/event-catalog';
import {
  CancelRequestDto,
  CreateRequestDto,
  HoldRequestDto,
  ListRequestsQueryDto,
  AssignRequestDto,
  TransferRequestDto,
  ChangeReceiverDto,
  ResumeRequestDto,
  ReopenRequestDto,
  ReturnRequestDto,
  UpdateRequestDto,
  CreateIntegrationRequestDto,
  CreateRequestTypeDto,
  UpdateRequestTypeDto,
  AddCommentDto,
  CloseRequestDto,
  CompleteRequestDto,
  DeclineRequestDto,
  ReceiverFormDto,
  AdvanceRequestDto,
  StepFormDto,
} from './dto/request.dto';

/** What one node of the สายคำขอ panel needs — never the whole request. */
const REQUEST_TREE_SELECT = {
  id: true,
  requestNo: true,
  typeCode: true,
  status: true,
  parentRequestId: true,
  parentStepCode: true,
  ancestorIds: true,
  requester: { select: { displayName: true } },
  assignee: { select: { displayName: true } },
  receiver: { select: { displayName: true } },
} as const;

/** Sub-requests going to a new requester along with their main request. */
interface SubRequestMove {
  readonly to: string;
  readonly moving: readonly OpenSubRequest[];
  /** The new requester's own unit. */
  readonly orgUnitId: string | null;
}

const NO_SUBS: SubRequestMove = { to: '', moving: [], orgUnitId: null };

/** The moves another module may hold a request at (CD-239; `cancel`, `advance` — disbursement). */
export type GuardedAction = 'receive' | 'complete' | 'cancel' | 'advance';
export type RequestGuard = (
  request: { id: string; companyId: string },
  /** `advance` only: the v2 step being left and where it goes (`END` = closing). */
  move?: { from: string; to: string; backward: boolean },
) => Promise<void>;

@Injectable()
export class RequestsService {
  private readonly logger = new Logger(RequestsService.name);

  /**
   * CD-239 — checks another module holds on a request before it moves: a
   * service work order may not start before it is decided in-contract or
   * billable, nor close without its cause and fix. A guard throws an
   * AppError to stop the move; the engine keeps the transition table.
   */
  private readonly guards = new Map<GuardedAction, RequestGuard[]>();

  addGuard(action: GuardedAction, guard: RequestGuard): void {
    this.guards.set(action, [...(this.guards.get(action) ?? []), guard]);
  }

  private async runGuards(
    action: GuardedAction,
    request: { id: string; companyId: string },
    move?: Parameters<RequestGuard>[1],
  ): Promise<void> {
    for (const guard of this.guards.get(action) ?? []) {
      await guard(request, move);
    }
  }

  constructor(
    private readonly requests: RequestRepository,
    private readonly attachments: AttachmentRepository,
    private readonly comments: RequestCommentRepository,
    private readonly types: RequestTypeRepository,
    private readonly orgUnits: OrgUnitRepository,
    private readonly runNumbers: RunNumberClient,
    private readonly approvals: ApprovalsService,
    private readonly sla: SlaService,
    private readonly notifications: NotificationsService,
    private readonly domainEvents: DomainEventsService,
    private readonly audit: AuditWriter,
    private readonly transactions: PrismaTransactionService,
    private readonly flows: RequestFlowService,
    @Optional() private readonly bindings?: FormBindingRegistry,
    @Optional() private readonly optionSources?: FormOptionSources,
  ) {}

  // --- REQ-01: types are configuration -----------------------------------

  /**
   * The types a requester may raise — active, in their active company.
   *
   * REQ-01: an inactive type is one still being configured, so offering it on
   * the submit screen would produce requests nobody can route.
   */
  async listTypes(actor: Principal, parentRequestId?: string) {
    const ancestors = actor.orgUnitId
      ? await this.orgUnits.ancestorIdsOf(actor.orgUnitId)
      : [];
    // Raising a checklist sub request from its parent skips the group rule.
    const checklistCodes = parentRequestId
      ? (
          await this.checklistOf(
            await this.requireParentFor(parentRequestId, actor),
          )
        ).map((item) => item.code)
      : [];
    const [types, caseTargets] = await Promise.all([
      this.types.findMany({
        where: {
          active: true,
          companies: {
            some: { companyId: actor.activeCompanyId, active: true },
          },
          OR: [
            { eligibleUnits: { none: {} } },
            { eligibleUnits: { some: { orgUnitId: { in: ancestors } } } },
            { code: { in: checklistCodes } },
          ],
        },
        // The receiving team travels with the type so the submit screen can
        // both preselect it and name it. Reading the chart directly is not open
        // to a requester — `GET /admin/org-units` needs `admin.org.manage` — and
        // a page that fetches what its viewer cannot read is a guaranteed 403.
        include: {
          receiverOrgUnit: { select: { id: true, name: true } },
          receiverUser: { select: { id: true, displayName: true } },
          eligibleUnits: { select: { orgUnitId: true } },
        },
        orderBy: { code: 'asc' },
      }),
      this.sla.caseTargetsOf(actor.activeCompanyId),
    ]);

    // CD-67 — a case type tells the submit screen to ask for severity and
    // what each level promises.
    return types.map((type) => ({
      ...type,
      severityTargets: caseTargets.get(type.code) ?? null,
    }));
  }

  /**
   * The types an **administrator** may edit — inactive included.
   *
   * Screen A2 exists to finish a half-built type, and screen A1 needs the whole
   * catalog to offer a subject to publish a matrix for. Both were served by
   * `listTypes` and so could only ever see the active ones: OSD showed 19 of
   * its 40 types, and the other 21 were uneditable and unroutable at once.
   *
   * `companyId` is optional because A1 shows one company per tab, independent
   * of the header switcher. It goes through `resolveTargetCompany` so asking
   * for a company you do not belong to is refused, not answered (SCOPE-03).
   */
  async listAdminTypes(actor: Principal, companyId?: string) {
    const target = resolveTargetCompany(actor, companyId);

    const [types, caseTargets] = await Promise.all([
      this.types.findMany({
        where: { companies: { some: { companyId: target } } },
        // A2 edits both of these, so both travel with the row rather than being
        // fetched again per selection.
        include: {
          receiverOrgUnit: { select: { id: true, name: true } },
          receiverUser: { select: { id: true, displayName: true } },
          eligibleUnits: { select: { orgUnitId: true } },
        },
        // Active first so the ones in use lead A2's list; then by code.
        orderBy: [{ active: 'desc' }, { code: 'asc' }],
      }),
      this.sla.caseTargetsOf(target),
    ]);
    // CD-67 — A2 edits the case targets beside the type's SLA.
    return types.map((type) => ({
      ...type,
      severityTargets: caseTargets.get(type.code) ?? null,
    }));
  }

  /**
   * REQ-01 — authors a new request type from screen A2.
   *
   * Created **inactive** unless asked otherwise: a half-finished type that is
   * already offered on the submit screen produces requests nobody can route.
   * The admin turns it on once the form and documents are settled.
   *
   * Nothing here validates `form_schema` against JSON Schema itself — that is
   * `assertUsableFormSchema`'s job, and it checks the parts this system
   * actually reads rather than the whole standard.
   */
  async createType(dto: CreateRequestTypeDto, actor: Principal) {
    assertUsableFormSchema(dto.form_schema, dto.required_docs);
    // The receiver's form is optional, but an authored one is held to the same
    // rules — a required field that does not exist is as broken on one form as
    // on the other.
    if (dto.receiver_form_schema) {
      assertUsableFormSchema(dto.receiver_form_schema);
    }

    await this.assertSubRequestTypes(dto.code, dto.sub_request_types);

    const existing = await this.types.findFirst({
      where: { code: dto.code },
    });

    if (existing) {
      throw new AppError('CONFLICT', 'มีรหัสประเภทคำขอนี้อยู่แล้ว', [
        { field: 'code', reason: dto.code },
      ]);
    }

    const companyIds = (dto.company_ids ?? [actor.activeCompanyId]).map(
      (companyId) => resolveTargetCompany(actor, companyId),
    );

    if (dto.receiver_user_id) {
      await this.assertTypeReceiver(dto.receiver_user_id, actor);
    }

    const created = await this.transactions.execute(async (prisma) => {
      const type = await prisma.requestType.create({
        data: {
          code: dto.code,
          name: dto.name,
          description: dto.description?.trim() || null,
          receiverOrgUnitId: dto.receiver_org_unit_id ?? null,
          receiverUserId: dto.receiver_user_id ?? null,
          formSchema: dto.form_schema as Prisma.InputJsonValue,
          receiverFormSchema:
            (dto.receiver_form_schema as Prisma.InputJsonValue) ?? undefined,
          requiredDocs: (dto.required_docs ??
            []) as unknown as Prisma.InputJsonValue,
          returnReasonCodes: (dto.return_reason_codes ??
            []) as unknown as Prisma.InputJsonValue,
          subRequestTypes: (dto.sub_request_types ??
            []) as unknown as Prisma.InputJsonValue,
          approvalPolicy: (dto.approval_policy ?? {}) as Prisma.InputJsonValue,
          slaHours: dto.sla_hours ?? null,
          slaCoverage: dto.sla_coverage ?? 'H8X5',
          slaStartsAt: dto.sla_starts_at ?? 'SUBMIT',
          receiveMode: dto.receive_mode ?? 'POOL',
          slaWarnHours: dto.sla_warn_hours ?? null,
          refRequired: dto.ref_required ?? false,
          active: dto.active ?? false,
          createdBy: actor.userId,
          updatedBy: actor.userId,
          /*
            The per-company row carries the same `active` as the type.

            `listTypes` filters on **`RequestTypeCompany.active`** while A2's
            switch writes `RequestType.active`, so a row created inactive here
            stayed invisible on the submit screen no matter what the admin did
            afterwards. Two flags, one switch — see `updateType`.
          */
          companies: {
            create: companyIds.map((companyId) => ({
              companyId,
              active: dto.active ?? false,
            })),
          },
          eligibleUnits: {
            create: (dto.eligible_org_unit_ids ?? []).map((orgUnitId) => ({
              orgUnitId,
            })),
          },
        },
      });

      await this.audit.record(
        {
          eventType: 'request.type.created',
          companyId: actor.activeCompanyId,
          ...auditActor(actor),
          resourceType: 'request_type',
          resourceId: type.id,
          after: { code: type.code, name: type.name, active: type.active },
        },
        { prisma },
      );

      // With the groups attached, for the same reason `updateType` re-reads:
      // A2 keeps whatever this returns, and a create that answers without them
      // shows a brand-new type as open to everybody.
      return prisma.requestType.findUniqueOrThrow({
        where: { id: type.id },
        include: {
          eligibleUnits: true,
          receiverUser: { select: { id: true, displayName: true } },
        },
      });
    });

    return created;
  }

  /**
   * REQ-01 — edits a type.
   *
   * **Only new requests see the change.** Every request carries the snapshot
   * it was raised under, so work already in the ladder keeps the form,
   * documents and SLA it started with (§7). That is why this updates the type
   * and nothing else — no backfill, deliberately.
   */
  async updateType(code: string, dto: UpdateRequestTypeDto, actor: Principal) {
    const before = await this.types.findFirst({ where: { code } });

    if (!before) {
      throw new AppError('NOT_FOUND', 'ไม่พบประเภทคำขอที่ระบุ', [
        { field: 'code', reason: code },
      ]);
    }

    if (dto.form_schema) {
      assertUsableFormSchema(
        dto.form_schema,
        dto.required_docs ??
          (before.requiredDocs as unknown as { code: string; name: string }[]),
      );
    }

    if (dto.receiver_form_schema) {
      assertUsableFormSchema(dto.receiver_form_schema);
    }

    if (dto.form_schema) {
      await this.bindings?.assertBound(code, dto.form_schema);
    }

    await this.assertSubRequestTypes(code, dto.sub_request_types);

    if (dto.receiver_user_id) {
      await this.assertTypeReceiver(dto.receiver_user_id, actor);
    }

    // CD-67 — checked before the transaction, like the form schema above.
    if (dto.severity_targets) {
      const problems = severityTargetProblems(dto.severity_targets);
      if (problems.length) {
        throw new AppError(
          'VALIDATION_FAILED',
          `เป้าเวลาตามความรุนแรงไม่ถูกต้อง: ${problems[0]}`,
          problems.map((reason) => ({ field: 'severity_targets', reason })),
        );
      }
    }

    return this.transactions.execute(async (prisma) => {
      const updated = await prisma.requestType.update({
        where: { code },
        data: {
          ...(dto.name !== undefined ? { name: dto.name } : {}),
          ...(dto.description !== undefined
            ? { description: dto.description?.trim() || null }
            : {}),
          ...(dto.receiver_org_unit_id !== undefined
            ? { receiverOrgUnitId: dto.receiver_org_unit_id }
            : {}),
          ...(dto.receiver_user_id !== undefined
            ? { receiverUserId: dto.receiver_user_id }
            : {}),
          ...(dto.form_schema !== undefined
            ? { formSchema: dto.form_schema as Prisma.InputJsonValue }
            : {}),
          // `null` clears the receiver's form; absent leaves it alone. Prisma
          // wants `Prisma.DbNull` for the first, not a JavaScript null.
          ...(dto.receiver_form_schema !== undefined
            ? {
                receiverFormSchema:
                  dto.receiver_form_schema === null
                    ? Prisma.DbNull
                    : (dto.receiver_form_schema as Prisma.InputJsonValue),
              }
            : {}),
          ...(dto.required_docs !== undefined
            ? {
                requiredDocs:
                  dto.required_docs as unknown as Prisma.InputJsonValue,
              }
            : {}),
          ...(dto.return_reason_codes !== undefined
            ? {
                returnReasonCodes:
                  dto.return_reason_codes as unknown as Prisma.InputJsonValue,
              }
            : {}),
          ...(dto.sub_request_types !== undefined
            ? {
                subRequestTypes:
                  dto.sub_request_types as unknown as Prisma.InputJsonValue,
              }
            : {}),
          ...(dto.approval_policy !== undefined
            ? { approvalPolicy: dto.approval_policy as Prisma.InputJsonValue }
            : {}),
          ...(dto.sla_hours !== undefined ? { slaHours: dto.sla_hours } : {}),
          ...(dto.sla_starts_at !== undefined
            ? { slaStartsAt: dto.sla_starts_at }
            : {}),
          ...(dto.receive_mode !== undefined
            ? { receiveMode: dto.receive_mode }
            : {}),
          ...(dto.sla_warn_hours !== undefined
            ? { slaWarnHours: dto.sla_warn_hours }
            : {}),
          ...(dto.sla_coverage !== undefined
            ? { slaCoverage: dto.sla_coverage }
            : {}),
          ...(dto.ref_required !== undefined
            ? { refRequired: dto.ref_required }
            : {}),
          ...(dto.active !== undefined ? { active: dto.active } : {}),
          updatedBy: actor.userId,
        },
      });

      /*
        One switch, both flags.

        A type is usable on the submit screen only when `RequestType.active`
        **and** its `RequestTypeCompany.active` are both true — `listTypes`
        requires both. Nothing wrote the second one, so activating a type in A2
        left it invisible with no way to tell why: `MK-01` was activated on
        1 ก.ย. 2569 and never appeared. A2 is a per-company screen, so its
        switch means "usable in the company I am looking at", and writing only
        the company being administered is what keeps that honest for a type
        shared across several.
      */
      if (dto.active !== undefined) {
        await prisma.requestTypeCompany.updateMany({
          where: {
            requestTypeId: updated.id,
            companyId: actor.activeCompanyId,
          },
          data: { active: dto.active },
        });
      }

      /*
        Replaced wholesale rather than diffed. The screen sends the list it is
        showing, so a group the admin removed has to disappear — a merge would
        make removal impossible, which is the same bug the Keycloak mapping
        table was written to avoid.
      */
      let severityBefore: unknown;
      if (dto.severity_targets !== undefined) {
        severityBefore = await this.sla.setSeverityTargets(
          prisma,
          actor.activeCompanyId,
          updated,
          readSeverityTargets(dto.severity_targets),
          actor.userId,
        );
      }

      if (dto.eligible_org_unit_ids !== undefined) {
        await prisma.requestTypeOrgUnit.deleteMany({
          where: { requestTypeId: updated.id },
        });
        await prisma.requestTypeOrgUnit.createMany({
          data: dto.eligible_org_unit_ids.map((orgUnitId) => ({
            requestTypeId: updated.id,
            orgUnitId,
          })),
          skipDuplicates: true,
        });
      }

      await this.audit.record(
        {
          eventType: 'request.type.updated',
          companyId: actor.activeCompanyId,
          ...auditActor(actor),
          resourceType: 'request_type',
          resourceId: updated.id,
          before: {
            name: before.name,
            description: before.description,
            active: before.active,
            slaHours: before.slaHours,
            slaStartsAt: before.slaStartsAt,
            receiveMode: before.receiveMode,
            slaWarnHours: before.slaWarnHours,
            formSchema: before.formSchema as Prisma.InputJsonValue,
            subRequestTypes: before.subRequestTypes as Prisma.InputJsonValue,
            ...(dto.severity_targets !== undefined
              ? { severityTargets: severityBefore as Prisma.InputJsonValue }
              : {}),
          },
          after: {
            name: updated.name,
            description: updated.description,
            active: updated.active,
            slaHours: updated.slaHours,
            slaStartsAt: updated.slaStartsAt,
            receiveMode: updated.receiveMode,
            slaWarnHours: updated.slaWarnHours,
            formSchema: updated.formSchema as Prisma.InputJsonValue,
            subRequestTypes: updated.subRequestTypes as Prisma.InputJsonValue,
            ...(dto.severity_targets !== undefined
              ? {
                  severityTargets: readSeverityTargets(
                    dto.severity_targets,
                  ) as unknown as Prisma.InputJsonValue,
                }
              : {}),
          },
        },
        { prisma },
      );

      /*
        Re-read with the groups attached, because A2 merges this response over
        the row it is holding. Returning the bare `update()` result meant
        `eligibleUnits` came back absent, the screen overwrote its own correct
        list with nothing, and the next save sent an empty list — silently
        reopening the type to every group. Found on 1 ก.ย. 2569 by saving the
        same type twice.
      */
      const saved = await prisma.requestType.findUniqueOrThrow({
        where: { id: updated.id },
        include: {
          eligibleUnits: true,
          receiverUser: { select: { id: true, displayName: true } },
        },
      });
      // CD-67 — merged over A2's row like the rest, so it must be current.
      const config = await prisma.slaConfig.findFirst({
        where: { companyId: actor.activeCompanyId, requestTypeCode: code },
        select: { severityTargets: true },
      });
      return {
        ...saved,
        severityTargets: readSeverityTargets(config?.severityTargets),
      };
    });
  }

  /**
   * Removes a request type outright — only while nothing was ever raised
   * against it.
   *
   * A type is configuration and a mistyped one should be removable rather than
   * left switched off for ever. What makes that safe is the refusal: a type
   * with requests behind it is history, and `Request.requestTypeId` does not
   * cascade, so deleting one would orphan every request of that type. Those
   * are turned off with `active: false` instead, which is what the screen
   * offers beside this.
   *
   * A published approval matrix for the subject blocks it too: the matrix
   * outlives the type it routes and would be left addressing nothing.
   */
  async deleteType(code: string, actor: Principal): Promise<void> {
    const before = await this.types.findFirst({ where: { code } });
    if (!before) {
      throw new AppError('NOT_FOUND', 'ไม่พบประเภทคำขอที่ระบุ', [
        { field: 'code', reason: code },
      ]);
    }

    const [requests, matrices, parentTypes] = await Promise.all([
      this.requests.countWhere({ requestTypeId: before.id }),
      this.approvals.countMatricesFor(`request:${code}`),
      this.types.findMany({
        where: { subRequestTypes: { array_contains: [{ code }] } },
        select: { code: true },
      }),
    ]);

    const blockers = [
      requests && { field: 'requests', reason: `คำขอ ${requests}` },
      ...parentTypes.map((parent) => ({
        field: 'sub_request_types',
        reason: `เป็นคำขอย่อยของ ${parent.code}`,
      })),
      matrices && {
        field: 'approval_matrix',
        reason: `ตารางอำนาจอนุมัติ ${matrices}`,
      },
    ].filter((blocker): blocker is { field: string; reason: string } =>
      Boolean(blocker),
    );

    if (blockers.length) {
      throw new AppError(
        'REQ_TYPE_IN_USE',
        'ลบประเภทคำขอนี้ไม่ได้เพราะมีข้อมูลอ้างอยู่ — ปิดใช้งานแทนได้',
        blockers,
      );
    }

    await this.transactions.execute(async (prisma) => {
      // `RequestTypeCompany` and `RequestTypeOrgUnit` cascade with the row.
      await prisma.requestType.delete({ where: { id: before.id } });

      await this.audit.record(
        {
          eventType: 'request.type.deleted',
          companyId: actor.activeCompanyId,
          ...auditActor(actor),
          resourceType: 'request_type',
          resourceId: before.id,
          before: { code: before.code, name: before.name },
        },
        { prisma },
      );
    });
  }

  // --- REQ-01/REQ-03: draft, edit, submit --------------------------------

  async create(dto: CreateRequestDto, actor: Principal) {
    const type = await this.requireType(dto.type_code, actor.activeCompanyId);
    const { neededByDate = null, answers } = takeNeededBy(
      dto.needed_by_date,
      dto.form_data,
    );

    if (dto.parent_request_id) {
      await this.assertUsableParent(dto.parent_request_id, actor);
    }

    // The lineage, root first — written once here rather than walked on every
    // page view. See `Request.ancestorIds`.
    const ancestorIds = dto.parent_request_id
      ? await this.lineageOf(dto.parent_request_id)
      : [];
    // Which step of the parent's flow this child belongs to, for that step's checklist.
    const parentStepCode = dto.parent_request_id
      ? ((
          await this.requests.findUnique({
            where: { id: dto.parent_request_id },
            select: { currentStepCode: true },
          })
        )?.currentStepCode ?? null)
      : null;

    const receiverOrgUnitId = await this.resolveReceiverUnit(
      dto.receiver_org_unit_id,
      type.receiverOrgUnitId,
      actor.activeCompanyId,
    );
    // A v2 flow owns the whole path, so the request is on its first step from birth.
    const latest = await this.flows.latestFor(actor.activeCompanyId, type.id);
    const flowV2 = latest?.schemaVersion === 2 ? latest : null;

    return this.transactions.execute(async (prisma) => {
      const created = await this.requests.create(
        {
          data: {
            requestTypeId: type.id,
            typeCode: type.code,
            companyId: actor.activeCompanyId,
            requesterId: actor.userId,
            requesterOrgUnitId: actor.orgUnitId,
            // CD-80 — computed fields are the system's, never the caller's.
            formData: applyComputedFields(
              flowV2 ? firstStep(toFlow(flowV2)).formSchema : type.formSchema,
              answers,
            ) as Prisma.InputJsonValue,
            neededByDate,
            refType: dto.ref_type ?? null,
            refId: dto.ref_id ?? null,
            severity: dto.severity ?? null,
            receiverUserId: receiverFor(type, dto.receiver_user_id),
            // The type's `ทีมผู้รับ` is the starting point; the requester may send
            // it somewhere else. Copied onto the row rather than read back off the
            // type, so a later edit to the type cannot re-route this (REQ-01).
            receiverOrgUnitId,
            parentRequestId: dto.parent_request_id ?? null,
            parentStepCode,
            ancestorIds,
            flowVersionId: flowV2?.id ?? null,
            status: 'draft',
            createdBy: actor.userId,
          },
        },
        { prisma },
      );
      if (!flowV2) return created;

      await this.flows.enterV2(
        prisma,
        created,
        firstStep(toFlow(flowV2)),
        actor,
      );
      return prisma.request.findUniqueOrThrow({ where: { id: created.id } });
    });
  }

  /**
   * The team a request is being sent to, checked before it is stored.
   *
   * An explicit choice must name an active unit of the caller's own company;
   * anything else is refused rather than written, because an id that resolves
   * to nothing produces a request sitting in a queue that does not exist. When
   * the caller says nothing, the type's configured team stands — and that one
   * is *not* re-checked here: it was configured by an admin and may legitimately
   * have been deactivated since, which is a matter for screen A2, not a reason
   * to block someone from raising a request today.
   */
  private async resolveReceiverUnit(
    chosen: string | undefined,
    fallback: string | null,
    companyId: string,
  ): Promise<string | null> {
    if (chosen === undefined) return fallback;

    const unit = await this.orgUnits.findAssignable(chosen, companyId);

    if (!unit) {
      throw new AppError('VALIDATION_FAILED', 'ไม่พบทีมผู้รับที่ระบุ', [
        { field: 'receiver_org_unit_id', reason: chosen },
      ]);
    }

    return unit.id;
  }

  /**
   * A request may hang under another one, but not under itself.
   *
   * One piece of work commonly becomes several — `06_EXAMPLE` traces ten across
   * eight departments. A cycle would make each of them its own ancestor, so
   * the chain is walked upward before the link is made.
   */
  /**
   * The parent's own lineage plus the parent — what a child inherits.
   *
   * Read from the parent rather than walked upward: the parent already holds
   * the whole chain, so a child costs one row however deep the tree is. Only
   * ever called after `assertUsableParent`, which is what guarantees the chain
   * has no cycle to inherit.
   */
  private async lineageOf(parentId: string): Promise<string[]> {
    const parent = await this.requests.findUnique({
      where: { id: parentId },
      select: { ancestorIds: true },
    });

    return [...(parent?.ancestorIds ?? []), parentId];
  }

  /**
   * The request a sub-request goes under, checked for who and when (24 ธ.ค.
   * 2569). Asked when the form opens as well as when it is sent, so nobody
   * fills one in for nothing.
   */
  private async requireParentFor(
    parentId: string,
    actor: Principal,
  ): Promise<RequestWithType> {
    const parent = await this.require(parentId, actor);
    const spec = specFor('create_child');

    if (!hasAuthority(spec.authority, parent, actor)) {
      // SCOPE-03: 404 first, for somebody who may not know it exists.
      await this.findOne(parentId, actor);
      throw new AppError(
        'FORBIDDEN',
        'สร้างคำขอย่อยได้เฉพาะผู้ขอ ผู้รับผิดชอบ หรือหัวหน้าทีมผู้รับ',
      );
    }
    if (!spec.from.includes(parent.status)) {
      throw new AppError(
        'REQ_STATE_INVALID',
        'คำขอที่ยกเลิกหรือไม่อนุมัติแล้วเพิ่มคำขอย่อยไม่ได้',
        [{ field: 'parent_request_id', reason: parent.status }],
      );
    }
    return parent;
  }

  private async assertUsableParent(
    parentId: string,
    actor: Principal,
  ): Promise<void> {
    const parent = await this.requireParentFor(parentId, actor);

    let current: string | null = parent.parentRequestId;
    const seen = new Set<string>([parent.id]);

    while (current) {
      if (seen.has(current)) break;
      seen.add(current);

      const ancestor = await this.requests.findWithType(current);
      current = ancestor?.parentRequestId ?? null;
    }

    // A brand-new request has no id yet, so it cannot be its own ancestor;
    // what this catches is a parent chain that is already circular.
    if (seen.size > 1 && seen.has(parent.id) && current !== null) {
      throw new AppError('VALIDATION_FAILED', 'คำขอต้นเรื่องวนกลับมาหาตัวเอง', [
        { field: 'parent_request_id', reason: parentId },
      ]);
    }
  }

  /**
   * The requester's edit: a draft or returned request as before, and since 14 ธ.ค. 2569
   * also `submitted` / `in_progress` / `on_hold`, where only answers change, the fields
   * another module or a ladder reads stay locked, and the team is told. While it waits
   * for approval (29 ธ.ค. 2569) the edit must leave it submittable, and the approvers
   * are asked again about what it now says (`planNewRound`).
   */
  async update(id: string, dto: UpdateRequestDto, actor: Principal) {
    const found = this.withOpenReceiver(
      await this.requireEditableOwn(id, actor, 'แก้ไข'),
    );
    const pending = await this.pendingRoundOf(found);
    const live = pending !== null || REQUESTER_LIVE_EDIT.includes(found.status);
    const schema = found.requestType.formSchema;

    if (live) assertAnswersOnly(dto);

    // Answers merge rather than replace: a field masked from this viewer never
    // reached their screen, and a full replace would delete it.
    const { form: incoming, change: neededBy } = neededByEdit(
      found,
      dto.needed_by_date,
      dto.form_data,
    );
    const formData = incoming
      ? applyComputedFields(schema, incoming)
      : undefined;
    const changes = formData
      ? formChanges(schema, found.formData, formData).filter(
          (change) => !isNeededByKey(change.field),
        )
      : [];
    if (live) this.assertUnlocked(changes, await this.lockedFieldsFor(found));
    // Nothing the approver reads is different: nobody is asked again.
    if (pending && !changes.length) return found;
    const edited = {
      ...found,
      ...(formData ? { formData: formData as Prisma.JsonValue } : {}),
    };
    if (pending) await this.assertStillSubmittable(edited, pending.judged);
    const round = await this.planRound(pending, edited);

    const receiverUserId =
      dto.receiver_user_id !== undefined
        ? receiverFor(found.requestType, dto.receiver_user_id)
        : found.receiverUserId;
    const receiverOrgUnitId =
      dto.receiver_org_unit_id !== undefined
        ? await this.resolveReceiverUnit(
            dto.receiver_org_unit_id,
            found.receiverOrgUnitId,
            actor.activeCompanyId,
          )
        : found.receiverOrgUnitId;
    // Sent somewhere else: whoever held it before the return is no longer responsible.
    const rerouted =
      receiverUserId !== found.receiverUserId ||
      receiverOrgUnitId !== found.receiverOrgUnitId ||
      // Naming the old receiver back over whoever they had handed it to.
      (dto.receiver_user_id !== undefined &&
        receiverUserId !== holderUserIdOf(found));

    const updated = await this.withRound(round, actor, async (prisma) => {
      const row = await this.requests
        .update(
          {
            where: {
              id,
              ...(pending ? { status: found.status } : {}),
              ...(dto.expected_updated_at
                ? { updatedAt: new Date(dto.expected_updated_at) }
                : {}),
            },
            data: {
              ...(formData
                ? { formData: formData as Prisma.InputJsonValue }
                : {}),
              ...(neededBy ? { neededByDate: neededBy.neededByDate } : {}),
              ...(dto.ref_type !== undefined ? { refType: dto.ref_type } : {}),
              ...(dto.ref_id !== undefined ? { refId: dto.ref_id } : {}),
              ...(dto.severity !== undefined ? { severity: dto.severity } : {}),
              ...(dto.receiver_user_id !== undefined ? { receiverUserId } : {}),
              ...(dto.receiver_org_unit_id !== undefined
                ? { receiverOrgUnitId }
                : {}),
              ...(rerouted ? { assigneeUserId: null } : {}),
              updatedBy: actor.userId,
            },
          },
          { prisma },
        )
        .catch((error: unknown) => {
          throw staleOr(error);
        });

      const dated = neededBy ? [neededBy.field] : [];
      const fields = [...changes, ...settingChanges(found, row), ...dated];
      // A draft is autosaved and nobody else is waiting on it yet.
      if (found.status !== 'draft' && fields.length) {
        await this.recordEdit(prisma, found, actor, 'requester', {
          fields,
          ...restartOf(round),
        });
      } else {
        await this.recordNeededByEdit(prisma, found, actor, dated);
      }
      return row;
    });

    const summary = changes.map((change) => change.title).join(', ');
    if (round) {
      await this.announceRound(round, updated.opened, actor, summary);
    } else if (live && changes.length) {
      await this.announceEdit(found, actor, 'requester', summary);
    }
    return updated.result;
  }

  // --- Edits while an approval waits (29 ธ.ค. 2569) ------------------------

  /**
   * The approval a request waits on and whose data it judges; null when nothing
   * is waiting, or what it judges is nobody's form to edit from here.
   */
  private async pendingRoundOf(
    found: RequestWithType,
  ): Promise<PendingRound | null> {
    if (found.status !== 'pending_approval') return null;
    const open = await this.approvals.openRoundOf(found.id, found.companyId);
    if (!open) return null;
    const judged = judgedDataOf(
      open.subjectType,
      found.currentStepCode,
      await this.flowV2Of(found),
    );
    return judged && { open, judged };
  }

  /** What an edit does to the round, worked out before anything is written. */
  private async planRound(
    pending: PendingRound | null,
    edited: RequestWithType,
    options: { readonly onlyIfApproved?: boolean } = {},
  ): Promise<RoundEdit | null> {
    if (!pending) return null;
    return {
      open: pending.open,
      plan: await this.approvals.planNewRound(
        edited,
        pending.open,
        answersOf(answersWithNeededBy(edited), edited.stepFormData),
        options,
      ),
    };
  }

  /** A file is on no approval card, so it asks again only somebody who already answered. */
  async planFileRound(
    found: RequestWithType,
    without?: string,
  ): Promise<RoundEdit | null> {
    const pending = await this.pendingRoundOf(found);
    if (!pending) return null;
    const edited = {
      ...found,
      attachments: found.attachments.filter((file) => file.id !== without),
    };
    if (without && pending.judged.side === 'requester') {
      await this.assertStillSubmittable(edited, pending.judged);
    }
    return this.planRound(pending, edited, { onlyIfApproved: true });
  }

  /** Runs an edit's writes between closing the round it makes stale and opening the next. */
  async withRound<T>(
    round: RoundEdit | null,
    actor: Principal,
    write: (prisma: Prisma.TransactionClient) => Promise<T>,
  ): Promise<{ result: T; opened: CaseWithSteps | null }> {
    return this.transactions.execute(async (prisma) => {
      if (round) {
        await this.approvals.claimRound(prisma, round.open, round.plan, actor);
      }
      const result = await write(prisma);
      return {
        result,
        opened: round?.plan
          ? await this.approvals.openRound(prisma, round.plan, actor)
          : null,
      };
    });
  }

  /** After commit: the approvers hear that what they are asked about changed. */
  async announceRound(
    round: RoundEdit,
    opened: CaseWithSteps | null,
    actor: Principal,
    summary: string,
  ): Promise<void> {
    await (round.plan && opened
      ? this.approvals.announceRound(round.plan, opened, actor, summary)
      : this.approvals.announceEdit(round.open, actor, summary));
  }

  /** The same checks the submit ran: an approver is never asked about an incomplete request. */
  private async assertStillSubmittable(
    edited: RequestWithType,
    judged: JudgedData,
  ): Promise<void> {
    const flow = await this.flowV2Of(edited);
    await (flow && judged.stepCode
      ? this.assertStepDoneV2(edited, flow, stepOf(flow, judged.stepCode))
      : this.assertFormSubmittable(edited));
  }

  /**
   * v2 sends a request back to a `draft` step too. A new date there is on
   * record, because the resubmit asks whether it changed (`assertNeededBy`).
   */
  private async recordNeededByEdit(
    prisma: Prisma.TransactionClient,
    found: RequestWithType,
    actor: Principal,
    fields: readonly FieldChange[],
  ): Promise<void> {
    if (!found.requestNo || !fields.length) return;
    await this.recordEdit(prisma, found, actor, 'requester', { fields });
  }

  /**
   * The form fields that stay as submitted, with why: read by another module
   * (`x-bind` or its legacy names), tested by a ladder or a flow exit, or computed.
   */
  async lockedFieldsFor(
    found: RequestWithType,
  ): Promise<Record<string, LockReason>> {
    const schema = found.requestType.formSchema;
    if (found.status === 'pending_approval') {
      // The ladder and the path are worked out again from the new answers, so only
      // what a module has already taken stays as it is.
      const read = await this.bindings?.fieldsAlreadyRead(
        found.typeCode,
        schema,
        found.companyId,
        found.id,
      );
      return lockedFieldsOf(schema, read ?? [], [], { lockTagged: !read });
    }
    const [moduleFields, ladderFields, flowFields] = await Promise.all([
      this.bindings?.readFields(found.typeCode, schema, found.companyId) ??
        Promise.resolve([]),
      this.approvals.conditionFieldsFor(found.companyId, found.typeCode),
      found.flowVersionId
        ? this.flows
            .load(found.flowVersionId)
            .then((flow) =>
              flow.transitions.flatMap((exit) =>
                exit.condition ? [exit.condition.field] : [],
              ),
            )
        : Promise.resolve([]),
    ]);
    return lockedFieldsOf(schema, moduleFields, [
      ...ladderFields,
      ...flowFields,
    ]);
  }

  private assertUnlocked(
    changes: readonly FieldChange[],
    locked: Readonly<Record<string, LockReason>>,
  ): void {
    // `computed` is recomputed from its inputs on every save, so it never blocks.
    const refused = changes.filter(
      (change) => locked[change.field] && locked[change.field] !== 'computed',
    );
    if (!refused.length) return;
    throw new AppError(
      'VALIDATION_FAILED',
      `แก้ช่องเหล่านี้หลังส่งไม่ได้: ${refused.map((c) => c.title).join(', ')}`,
      refused.map((change) => ({
        field: change.field,
        reason: locked[change.field],
      })),
    );
  }

  /** `request.edited` on the timeline plus its audit row, in the caller's transaction. */
  async recordEdit(
    prisma: Prisma.TransactionClient,
    found: RequestWithType,
    actor: Principal,
    side: EditSide,
    edit: {
      fields?: readonly FieldChange[];
      files_added?: readonly string[];
      files_removed?: readonly string[];
      approval_restarted?: true;
    },
  ): Promise<void> {
    const data = {
      side,
      // The banner counts a receiver edit only once the work was reported done.
      status: found.status,
      ...edit,
    } as unknown as Prisma.InputJsonValue; // FieldChange values are JSON read from formData.
    await this.recordEvent(prisma, {
      requestId: found.id,
      type: 'request.edited',
      actor,
      data,
    });
    await this.audit.record(
      {
        eventType: 'request.edited',
        companyId: found.companyId,
        ...auditActor(actor),
        resourceType: 'request',
        resourceId: found.id,
        after: data,
      },
      { prisma },
    );
  }

  /** After commit: the other side of a live request hears about an edit. */
  async announceEdit(
    found: RequestWithType,
    actor: Principal,
    side: EditSide,
    summary: string,
  ): Promise<void> {
    await this.notifications.requestEdited(
      {
        id: found.id,
        companyId: found.companyId,
        requestNo: found.requestNo,
        typeName: found.requestType.name,
      },
      side === 'requester'
        ? [found.receiverUserId, found.assigneeUserId]
        : [found.requesterId],
      {
        userId: actor.userId,
        displayName: actor.displayName || actor.username,
      },
      summary,
    );
  }

  // --- REQ-03: documents -----------------------------------------------

  /**
   * Soft-deletes one attachment (rule 4: no hard deletes). The row survives so
   * the timeline can still show that a document was attached and withdrawn.
   */
  async removeAttachment(id: string, attachmentId: string, actor: Principal) {
    const found = await this.requireEditableOwn(id, actor, 'ลบเอกสาร');
    const live = REQUESTER_LIVE_EDIT.includes(found.status);
    return this.withdrawAttachment(found, attachmentId, actor, {
      side: 'requester',
      // Once sent, files somebody else attached are not the requester's to remove.
      ownOnly: live || found.status === 'pending_approval',
      announce: live,
    });
  }

  /** The work's files: whoever carries the work removes only what they attached. */
  async removeWorkAttachment(
    id: string,
    attachmentId: string,
    actor: Principal,
  ) {
    const found = await this.requireWorkEditable(id, actor, 'ลบเอกสารผลงาน');
    return this.withdrawAttachment(found, attachmentId, actor, {
      side: 'receiver',
      ownOnly: true,
      announce: found.status === 'completed',
    });
  }

  private async withdrawAttachment(
    found: RequestWithType,
    attachmentId: string,
    actor: Principal,
    rule: { side: EditSide; ownOnly: boolean; announce: boolean },
  ) {
    const attachment = await this.attachments.findOfRequest(
      found.id,
      attachmentId,
    );

    if (!attachment) {
      throw new AppError('NOT_FOUND', 'ไม่พบเอกสารแนบที่ระบุ');
    }
    if (rule.ownOnly && attachment.uploadedById !== actor.userId) {
      throw new AppError('FORBIDDEN', 'ลบได้เฉพาะเอกสารที่ตนเองแนบ');
    }

    const round = await this.planFileRound(found, attachment.id);
    const removed = await this.withRound(round, actor, async (prisma) => {
      const row = await this.attachments.update(
        { where: { id: attachment.id }, data: { deletedAt: new Date() } },
        { prisma },
      );
      const fileNo = await markFileDeleted(
        prisma,
        found.companyId,
        attachment.storageKey,
      );

      await this.audit.record(
        {
          eventType: 'request.attachment.removed',
          companyId: found.companyId,
          ...auditActor(actor),
          resourceType: 'request_attachment',
          resourceId: attachment.id,
          before: {
            requestId: found.id,
            docCode: attachment.docCode,
            fileName: attachment.fileName,
            fileNo,
          },
        },
        { prisma },
      );
      if (found.status !== 'draft') {
        await this.recordEdit(prisma, found, actor, rule.side, {
          files_removed: [attachment.fileName],
          ...restartOf(round),
        });
      }
      return row;
    });

    const summary = `ลบไฟล์ ${attachment.fileName}`;
    if (round) {
      await this.announceRound(round, removed.opened, actor, summary);
    } else if (rule.announce) {
      await this.announceEdit(found, actor, rule.side, summary);
    }
    return removed.result;
  }

  /**
   * The gate every write to the work's side shares (receiver form, work files):
   * the caller carries the work (`complete`'s authority) and it is still theirs to change.
   */
  async requireWorkEditable(id: string, actor: Principal, action: string) {
    return this.assertWorkEditable(
      await this.require(id, actor),
      actor,
      action,
    );
  }

  private async assertWorkEditable(
    found: RequestWithType,
    actor: Principal,
    action: string,
  ): Promise<RequestWithType> {
    if (
      !RECEIVER_LIVE_EDIT.includes(found.status) &&
      (await this.pendingRoundOf(found))?.judged.side !== 'worker'
    ) {
      throw new AppError(
        'REQ_STATE_INVALID',
        `${action}ได้ระหว่างทำงาน ระหว่างรอตรวจผลงาน และหลังแจ้งเสร็จจนผู้ขอปิดงาน`,
        [{ field: 'status', reason: found.status }],
      );
    }
    this.assertMayAct(found, actor, 'complete', action);
    return found;
  }

  /**
   * The receiver's form saved without finishing: a draft while working, a correction
   * once completed. A completed form must stay complete, and the requester is told; one
   * an approver is checking must stay complete too, and the check starts over.
   */
  async saveReceiverForm(id: string, dto: ReceiverFormDto, actor: Principal) {
    const found = await this.requireWorkEditable(id, actor, 'บันทึกผลงาน');
    assertNotFlowV2(found);

    const schema =
      snapshotOf(found).receiverFormSchema ??
      found.requestType.receiverFormSchema;
    const before = asRecord(found.receiverFormData);
    const merged = { ...before, ...dto.data };
    const completed = found.status === 'completed';
    const pending = await this.pendingRoundOf(found);
    if (pending?.judged.stepCode) {
      throw new AppError(
        'REQ_STATE_INVALID',
        'ผู้อนุมัติกำลังตรวจขั้นนี้ — แก้ที่ฟอร์มของขั้น',
        [{ field: 'status', reason: found.status }],
      );
    }
    const reported = completed || pending !== null;
    if (reported) assertReceiverFormComplete(schema, merged);
    const changes = formChanges(schema, before, merged);
    if (pending && !changes.length) return this.findOne(id, actor);
    const round = await this.planRound(pending, found);

    const { opened } = await this.withRound(round, actor, async (prisma) => {
      await this.requests
        .update(
          {
            where: {
              id,
              ...(pending ? { status: found.status } : {}),
              ...(dto.expected_updated_at
                ? { updatedAt: new Date(dto.expected_updated_at) }
                : {}),
            },
            data: {
              receiverFormData: merged as Prisma.InputJsonValue,
              updatedBy: actor.userId,
            },
          },
          { prisma },
        )
        .catch((error: unknown) => {
          throw staleOr(error);
        });

      await this.audit.record(
        {
          eventType: 'request.receiver_form.saved',
          companyId: found.companyId,
          ...auditActor(actor),
          resourceType: 'request',
          resourceId: id,
          after: { fields: changes.map((change) => change.field) },
        },
        { prisma },
      );
      // While working it is a draft; once the requester was told it is done, it is an edit.
      if (reported && changes.length) {
        await this.recordEdit(prisma, found, actor, 'receiver', {
          fields: changes,
          ...restartOf(round),
        });
      }
    });

    const summary = changes.map((change) => change.title).join(', ');
    if (round) {
      await this.announceRound(round, opened, actor, summary);
    } else if (completed && changes.length) {
      await this.announceEdit(found, actor, 'receiver', summary);
    }
    return this.findOne(id, actor);
  }

  // --- REQ-10: raised by another system -----------------------------------

  /**
   * Creates and submits in one call, on behalf of a named person.
   *
   * A service account has no supervisor, so `resolveChain` could find no
   * step 1 for it — the integration must say whom the request belongs to, and
   * the ladder is then computed from *that person's* place in the org chart
   * exactly as if they had used the screen.
   *
   * `source: SYSTEM` is what lets the timeline and REQ-09 tell machine-raised
   * work apart from a person's, which matters when the numbers are read.
   */
  async createFromIntegration(
    dto: CreateIntegrationRequestDto,
    actor: Principal,
    authorization: string,
    /** The API key that called; its `companyId` null = an unbound key. */
    key: Pick<
      ApiKeyContext,
      'id' | 'prefix' | 'name' | 'companyId'
    > | null = null,
  ) {
    const keyCompanyId = key?.companyId ?? null;
    // CD-66 fix: a key bound to one company must not raise work in another by
    // naming it in the body — the header was pinned, the body was not.
    if (keyCompanyId && dto.company_id !== keyCompanyId) {
      throw new AppError(
        'COMPANY_FORBIDDEN',
        'API key นี้ผูกกับบริษัทอื่น — company_id ต้องเป็นบริษัทของ key',
        [{ field: 'company_id', reason: dto.company_id }],
      );
    }
    const companyId = resolveTargetCompany(actor, dto.company_id);
    const type = await this.requireType(dto.type_code, companyId);
    const { neededByDate = null, answers } = takeNeededBy(
      dto.needed_by_date,
      dto.form_data,
    );
    const requesterId =
      dto.requester_user_id ?? (await this.systemRequesterFor(key, companyId));
    // SCOPE-02 — the requester's group at submit, as the screen path snapshots it;
    // null left the request reachable only by the people named on it.
    const requesterOrgUnitId = await this.orgUnits.unitOfMember(
      requesterId,
      companyId,
    );

    const created = await this.requests.create({
      data: {
        requestTypeId: type.id,
        typeCode: type.code,
        companyId,
        requesterId,
        requesterOrgUnitId,
        formData: applyComputedFields(
          type.formSchema,
          answers,
        ) as Prisma.InputJsonValue,
        neededByDate,
        refType: dto.ref_type ?? null,
        refId: dto.ref_id ?? null,
        severity: dto.severity ?? null,
        receiverUserId: type.receiverUserId,
        // the type's receiving team, as the screen path copies it — what lets the submit pick a team member
        receiverOrgUnitId: type.receiverOrgUnitId,
        status: 'draft',
        source: 'SYSTEM',
        createdBy: null,
      },
    });

    /**
     * Submitted as the service account but *for* the named requester.
     *
     * `submit` resolves the chain from `requesterId` on the row, not from the
     * caller, so the account's own (absent) org placement never enters into
     * it. If the person has no supervisor the submit fails with
     * `ORG_SUPERVISOR_MISSING` — the right answer, and the same one the screen
     * would give.
     */
    return this.submit(
      created.id,
      { ...actor, activeCompanyId: companyId },
      authorization,
      { forRequester: true },
    );
  }

  /**
   * The key's own "system (<key name>)" account, made on first use: the requester
   * when an integration names nobody. SUSPENDED and a non-Keycloak `keycloakId`,
   * so it can never log in, be picked, or be named in `X-Acting-User`.
   */
  private async systemRequesterFor(
    key: Pick<ApiKeyContext, 'id' | 'prefix' | 'name'> | null,
    companyId: string,
  ): Promise<string> {
    if (!key) {
      throw new AppError(
        'VALIDATION_FAILED',
        'ต้องระบุ requester_user_id เมื่อไม่ได้เรียกด้วย API key',
        [{ field: 'requester_user_id', reason: 'required' }],
      );
    }
    const displayName = `system (${key.name})`;
    return this.transactions.execute(async (prisma) => {
      const user = await prisma.user.upsert({
        where: { keycloakId: `apikey:${key.id}` },
        update: { displayName },
        create: {
          keycloakId: `apikey:${key.id}`,
          username: `system-${key.prefix}`,
          displayName,
          status: 'SUSPENDED',
          suspendedAt: new Date(),
          suspendReason:
            'บัญชีระบบของ API key — ใช้เป็นผู้ยื่นคำขอจากระบบภายนอก',
        },
        select: { id: true },
      });
      await prisma.userCompany.upsert({
        where: { userId_companyId: { userId: user.id, companyId } },
        update: {},
        create: { userId: user.id, companyId },
      });
      return user.id;
    });
  }

  /**
   * CD-66 — a customer's request through a company's intake channel. The
   * requester is the channel's designated staff user (user decision 29 ก.ย.
   * 2569); the customer is the contact on the row, and `ref` points at their
   * customer record when one matched. Submitted at once, like the
   * integration path, and the private status token is returned exactly once
   * — only its hash is kept.
   */
  async createFromChannel(
    input: {
      companyId: string;
      channel: 'web_form' | 'line' | 'ai_care';
      typeCode: string;
      requesterUserId: string;
      formData: Record<string, unknown>;
      severity?: RequestSeverity | null;
      contact: {
        name: string;
        email?: string | null;
        phone?: string | null;
        company?: string | null;
        taxId?: string | null;
        lineUserId?: string | null;
      };
      ref?: { type: string; id: string } | null;
      /** CD-282 — when the matter reached us (see `submit`). */
      receivedAt?: Date;
    },
    actor: Principal,
    authorization: string,
  ): Promise<{ detail: RequestDetail; statusToken: string }> {
    const type = await this.requireType(input.typeCode, input.companyId);
    // A channel's form has only its own fields, so the date comes under an old name.
    const { neededByDate = null, answers } = takeNeededBy(
      undefined,
      input.formData,
    );
    const statusToken = randomBytes(24).toString('base64url');
    const requesterOrgUnitId = await this.orgUnits.unitOfMember(
      input.requesterUserId,
      input.companyId,
    );

    const created = await this.requests.create({
      data: {
        requestTypeId: type.id,
        typeCode: type.code,
        companyId: input.companyId,
        requesterId: input.requesterUserId,
        requesterOrgUnitId,
        formData: applyComputedFields(
          type.formSchema,
          answers,
        ) as Prisma.InputJsonValue,
        neededByDate,
        refType: input.ref?.type ?? null,
        refId: input.ref?.id ?? null,
        severity: input.severity ?? null,
        receiverUserId: type.receiverUserId,
        receiverOrgUnitId: type.receiverOrgUnitId,
        status: 'draft',
        source: 'SYSTEM',
        createdBy: null,
        channel: input.channel,
        contactName: input.contact.name,
        contactEmail: input.contact.email ?? null,
        contactPhone: input.contact.phone ?? null,
        contactCompany: input.contact.company ?? null,
        contactTaxId: input.contact.taxId ?? null,
        contactLineUserId: input.contact.lineUserId ?? null,
        statusTokenHash: hashStatusToken(statusToken),
      },
    });

    const detail = await this.submit(
      created.id,
      { ...actor, activeCompanyId: input.companyId },
      authorization,
      { forRequester: true, receivedAt: input.receivedAt },
    );
    return { detail, statusToken };
  }

  /**
   * CD-66 — the request types a channel offers, with their form fields, for
   * the public form to draw. Inactive or unassigned types drop out silently:
   * the admin's list may name one that was switched off since.
   */
  async channelTypes(companyId: string, codes: readonly string[]) {
    if (!codes.length) return [];
    const rows = (await this.types.findMany({
      where: {
        code: { in: [...codes] },
        active: true,
        companies: { some: { companyId, active: true } },
      },
      select: {
        code: true,
        name: true,
        formSchema: true,
        requiredDocs: true,
        refRequired: true,
      },
    })) as unknown as {
      code: string;
      name: string;
      formSchema: unknown;
      requiredDocs: unknown;
      refRequired: boolean;
    }[];
    return rows
      .sort((a, b) => codes.indexOf(a.code) - codes.indexOf(b.code))
      .map((row) => ({
        code: row.code,
        name: row.name,
        fields: toFormFields(row.formSchema),
        // a type that needs attachments or a ref cannot be completed by an
        // outsider on this form — the screen says so rather than failing at submit
        needs_staff: Boolean(
          row.refRequired ||
          (Array.isArray(row.requiredDocs) && row.requiredDocs.length),
        ),
      }));
  }

  /**
   * CD-66 — what a customer may see of their request by its private token:
   * the number, the type, where it stands and when it is due. No notes, no
   * names of staff, nothing else.
   */
  async statusByToken(token: string) {
    const found = (await this.requests.findFirst({
      where: { statusTokenHash: hashStatusToken(token) },
      select: {
        requestNo: true,
        status: true,
        submittedAt: true,
        dueAt: true,
        completedAt: true,
        closedAt: true,
        updatedAt: true,
        typeSnapshot: true,
        typeCode: true,
        company: { select: { name: true } },
      },
    })) as {
      requestNo: string | null;
      status: string;
      submittedAt: Date | null;
      dueAt: Date | null;
      completedAt: Date | null;
      closedAt: Date | null;
      updatedAt: Date;
      typeSnapshot: { name?: unknown } | null;
      typeCode: string;
      company: { name: string };
    } | null;
    if (!found) throw new AppError('NOT_FOUND', 'ไม่พบคำขอ');
    return {
      request_no: found.requestNo,
      type_name:
        typeof found.typeSnapshot?.name === 'string'
          ? found.typeSnapshot.name
          : found.typeCode,
      company_name: found.company.name,
      status: found.status,
      submitted_at: found.submittedAt,
      due_at: found.dueAt,
      completed_at: found.completedAt,
      closed_at: found.closedAt,
      updated_at: found.updatedAt,
    };
  }

  // --- the ticket: receive, assign, complete, close -----------------------

  /**
   * No receiver named and none fixed by the type, but a receiving team: hand it
   * to the team member holding the least open work, or to the team's manager
   * when it has no members (17 Nov 2026, user decision).
   *
   * Only for a type set to `AUTO` since 17 ธ.ค. 2569; a `POOL` type leaves the
   * request in the team's queue (`assertQueueable`). Members are the team's
   * whole subtree (A6).
   * Written before the submit's own checks, so a submit that fails later keeps
   * the receiver on the draft — the next submit sees the same person.
   */
  private async withTeamReceiver(
    request: RequestWithType,
    actor: Principal,
  ): Promise<RequestWithType> {
    if (
      request.receiverUserId ||
      request.requestType.receiverUserId ||
      !request.receiverOrgUnitId ||
      request.requestType.receiveMode === 'POOL'
    ) {
      return request;
    }
    const chosen = await this.pickFromTeam(
      request.companyId,
      request.receiverOrgUnitId,
      await this.notToPickAgain(request),
    );
    if (!chosen) return request;

    await this.transactions.execute(async (prisma) => {
      await prisma.request.update({
        where: { id: request.id },
        data: { receiverUserId: chosen.userId, updatedBy: actor.userId },
      });
      await this.recordEvent(prisma, {
        requestId: request.id,
        type: 'request.receiver_auto_assigned',
        actor,
        data: {
          receiver_user_id: chosen.userId,
          org_unit_id: request.receiverOrgUnitId,
          open_requests: chosen.open,
          reason: chosen.reason,
        },
      });
    });
    return { ...request, receiverUserId: chosen.userId };
  }

  /**
   * Who a returned request is not picked for when it is sent again: the person
   * its requester sent it away from, and the requester (user decision 25 ธ.ค.
   * 2569). Nobody, for one whose receiver the requester never changed.
   */
  private async notToPickAgain(request: RequestWithType): Promise<string[]> {
    if (request.status !== 'returned') return [];
    const from = await this.requests.lastSentAwayFrom(request.id);
    return from ? [from, request.requesterId] : [];
  }

  /**
   * The team's least loaded member, or its manager when it has none — nobody
   * in `except`, and nobody whose roles cannot accept work, whichever of the
   * two they are.
   */
  private async pickFromTeam(
    companyId: string,
    team: string,
    except: readonly string[] = [],
  ): Promise<{
    userId: string;
    open: number | null;
    reason: 'least_open' | 'team_manager';
  } | null> {
    const members = await this.requests.whoMayWork(
      (await this.requests.teamMemberIds(companyId, team)).filter(
        (userId) => !except.includes(userId),
      ),
      companyId,
    );
    const loads = await this.requests.openLoad(companyId, members);
    const least = pickReceiver(
      members.map((userId) => ({ userId, open: loads.get(userId) ?? 0 })),
    );
    if (least) return { ...least, reason: 'least_open' };
    const manager = await this.requests.activeManagerOf(companyId, team);
    return manager &&
      !except.includes(manager) &&
      (await this.requests.maySeeWorkThrough(manager, companyId))
      ? { userId: manager, open: null, reason: 'team_manager' }
      : null;
  }

  /**
   * A type's fixed receiver decides where a request goes *first*. Once it has
   * been returned, the requester may send it to anybody (user decision 23 ธ.ค.
   * 2569): a type that insisted would send it straight back to the person who
   * just returned it.
   */
  private withOpenReceiver(request: RequestWithType): RequestWithType {
    if (request.status !== 'returned' || !request.requestType.receiverUserId) {
      return request;
    }
    return {
      ...request,
      requestType: { ...request.requestType, receiverUserId: null },
    };
  }

  /** In the team — its subtree — or its head. */
  private async inTeam(
    companyId: string,
    team: string,
    userId: string,
  ): Promise<boolean> {
    return (
      (await this.requests.isTeamMember(companyId, team, userId)) ||
      (await this.requests.activeManagerOf(companyId, team)) === userId
    );
  }

  /**
   * A returned request goes back to whoever was responsible when it was
   * returned — they accept it again, and are its receiver from here
   * (23 ธ.ค. 2569). Somebody no longer active is let go, so the request falls
   * back to its named receiver.
   *
   * A step the flow gave to the requester themselves is left alone: the team
   * still receives the request, and the step resumes where it was.
   */
  private async backToHolder(
    request: RequestWithType,
    actor: Principal,
  ): Promise<RequestWithType> {
    const holder = request.assigneeUserId;
    if (
      request.status !== 'returned' ||
      !holder ||
      holder === request.receiverUserId ||
      holder === request.requesterId
    ) {
      return request;
    }

    const active = await this.requests.findReceiver(holder, request.companyId);
    const data = active ? { receiverUserId: holder } : { assigneeUserId: null };
    await this.transactions.execute((prisma) =>
      prisma.request.update({
        where: { id: request.id },
        data: { ...data, updatedBy: actor.userId },
      }),
    );
    return { ...request, ...data };
  }

  /**
   * A submit needs somebody to hand the ticket to.
   *
   * Named by the requester rather than resolved from the type's receiving unit:
   * the source keeps a person in `ผู้รับผิดชอบที่แผนกปลายทาง`, and a queue
   * belonging to a whole department is a queue nobody is answerable for.
   */
  private async assertReceivable(request: RequestWithType): Promise<void> {
    // 17 ธ.ค. 2569 — a team alone is enough when the type queues (`POOL`).
    if (!request.receiverUserId) {
      await this.assertQueueable(request);
      return;
    }

    const receiver = await this.requests.findReceiver(
      request.receiverUserId,
      request.companyId,
    );

    // SCOPE-03: somebody outside this company is not a different answer from
    // somebody who does not exist.
    if (!receiver) {
      throw new AppError('NOT_FOUND', 'ไม่พบผู้รับเรื่องที่ระบุ', [
        { field: 'receiver_user_id', reason: request.receiverUserId },
      ]);
    }

    // Somebody who cannot press รับเรื่อง would leave it waiting on them for
    // good (user decision 25 ธ.ค. 2569) — asked however they came to be named.
    if (
      !(await this.requests.maySeeWorkThrough(
        request.receiverUserId,
        request.companyId,
      ))
    ) {
      throw new AppError(
        'VALIDATION_FAILED',
        request.requestType.receiverUserId === request.receiverUserId
          ? 'ผู้รับประจำของประเภทนี้ยังไม่มีสิทธิ์รับงาน — แจ้งผู้ดูแลระบบ'
          : 'คนนี้ยังไม่มีสิทธิ์รับงาน — เลือกคนอื่น',
        [{ field: 'receiver_user_id', reason: 'no_permission' }],
      );
    }

    // Going back to the person the receiving side made responsible: that was
    // their decision, not a choice of the requester's to check.
    if (request.receiverUserId === request.assigneeUserId) return;

    // A draft saved before the admin fixed the receiver must not slip past it.
    receiverFor(request.requestType, request.receiverUserId);

    // D7 (17 ธ.ค. 2569): a person named beside a team is one of that team —
    // its subtree, or its head. A type's fixed receiver is the admin's choice
    // and stands as configured.
    const team = request.receiverOrgUnitId;
    if (team && !request.requestType.receiverUserId) {
      if (
        !(await this.inTeam(request.companyId, team, request.receiverUserId))
      ) {
        throw new AppError(
          'VALIDATION_FAILED',
          'ผู้รับเรื่องต้องอยู่ในทีมผู้รับที่เลือก',
          [{ field: 'receiver_user_id', reason: 'not_in_team' }],
        );
      }
    }
  }

  /**
   * A request with a team and nobody named may wait in that team's queue
   * (17 ธ.ค. 2569): when its type queues, the team is a แผนก or ทีม (D8), and
   * somebody is there to take it. Anything else is the requester's to fix by
   * naming a receiver — each case says which, rather than one generic refusal.
   */
  private async assertQueueable(request: RequestWithType): Promise<void> {
    const team = request.receiverOrgUnitId;
    const refuse = (message: string, reason: string): never => {
      throw new AppError('VALIDATION_FAILED', message, [
        { field: 'receiver_user_id', reason },
      ]);
    };

    if (!team) {
      refuse(
        'ระบุทีมผู้รับหรือผู้รับเรื่องอย่างน้อยหนึ่งอย่าง',
        'required_or_team',
      );
      return;
    }
    // `AUTO` that found nobody: the error a team-only submit always gave.
    if (request.requestType.receiveMode !== 'POOL') {
      refuse('ต้องระบุผู้รับเรื่องก่อนยื่นคำขอ', 'required');
    }

    const kind = await this.requests.unitKindOf(request.companyId, team);
    if (!kind || !QUEUE_UNIT_KINDS.includes(kind)) {
      refuse(
        'ทีมผู้รับระดับนี้รับงานแบบคิวไม่ได้ — ระบุผู้รับเรื่อง',
        'team_kind_needs_receiver',
      );
    }

    const members = await this.requests.teamMemberIds(request.companyId, team);
    if (
      !members.length &&
      !(await this.requests.activeManagerOf(request.companyId, team))
    ) {
      refuse('ทีมผู้รับยังไม่มีสมาชิก — ระบุผู้รับเรื่อง', 'team_empty');
    }
  }

  /** The parent's type checklist plus, on a flow, its current step's. */
  private async checklistOf(
    parent: RequestWithType,
  ): Promise<SubRequestTypeRule[]> {
    const typeLevel = subRequestTypesOf(parent);
    if (!parent.flowVersionId || !parent.currentStepCode) return typeLevel;

    const flow = await this.flows.load(parent.flowVersionId);
    return [
      ...typeLevel,
      ...stepOf(flow, parent.currentStepCode).subRequestTypes,
    ];
  }

  /** A2 — checks a sub-request checklist against the types that exist. */
  private async assertSubRequestTypes(
    ownCode: string,
    items: readonly SubRequestTypeRule[] | undefined,
  ): Promise<void> {
    if (!items?.length) return;

    const known = await this.types.findMany({
      where: { code: { in: items.map((item) => item.code) } },
      select: { code: true },
    });

    assertUsableSubRequestTypes(
      ownCode,
      items,
      known.map((type) => type.code),
    );
  }

  /** The type's checklist with each name attached, as the snapshot keeps it. */
  private async namedSubRequestTypes(
    checklist: unknown,
  ): Promise<{ code: string; name: string; required: boolean }[]> {
    const items = asSubRequestTypes(checklist);
    if (!items.length) return [];

    const types = await this.types.findMany({
      where: { code: { in: items.map((item) => item.code) } },
      select: { code: true, name: true },
    });

    return items.map((item) => ({
      code: item.code,
      name: types.find((type) => type.code === item.code)?.name ?? item.code,
      required: item.required,
    }));
  }

  /**
   * What is still open under a request and what its checklists ask for that was
   * never raised — read by the screens that finish, close, cancel or hand on a
   * main request. Nothing here stops any of them (user decision 24 ธ.ค. 2569).
   */
  async subRequestSummary(id: string, actor: Principal) {
    const main = await this.findOne(id, actor);
    const [open, missing] = await Promise.all([
      this.requests.findOpenDescendants(main, OPEN_STATUSES),
      this.missingSubRequests(main),
    ]);

    return {
      open: await Promise.all(
        open.map(async (sub) =>
          toSummaryRow(sub, main, await this.cancelRefusal(sub)),
        ),
      ),
      missing,
    };
  }

  /** The type's checklist and the current step's, less what was raised. */
  private async missingSubRequests(main: RequestWithType) {
    const flow =
      main.flowVersionId && main.currentStepCode
        ? await this.flows.load(main.flowVersionId)
        : null;
    const ofType = await this.namedSubRequestTypes(subRequestTypesOf(main));
    const ofStep = flow
      ? await this.namedSubRequestTypes(
          stepOf(flow, main.currentStepCode).subRequestTypes,
        )
      : [];
    if (![...ofType, ...ofStep].some((item) => item.required)) return [];

    const children = await this.requests.findChildTypes(main);
    const lacking = (
      items: typeof ofType,
      raised: typeof children,
      stepCode: string | null,
    ) => {
      const codes = missingRequiredSubRequests(items, raised);
      return items
        .filter((item) => item.required && codes.includes(item.code))
        .map(({ code, name }) => ({ code, name, stepCode }));
    };

    const forType = lacking(ofType, children, null);
    const forStep = lacking(
      ofStep,
      children.filter((child) => child.parentStepCode === main.currentStepCode),
      main.currentStepCode,
    );
    // "สร้าง flow จากค่าเดิม" copies the type's list into a step: name it once,
    // as the step's, so leaving that step warns too.
    const named = new Set(forStep.map((item) => item.code));
    return [...forType.filter((item) => !named.has(item.code)), ...forStep];
  }

  /** Why cancelling the main leaves this one alone, or null when it goes too. */
  private async cancelRefusal(sub: OpenSubRequest): Promise<string | null> {
    if (!mayCancel(sub.status)) return 'งานเสร็จแล้ว';
    try {
      await this.runGuards('cancel', sub);
      return null;
    } catch (error) {
      if (error instanceof AppError) return error.message;
      throw error;
    }
  }

  /** A2 — the fixed receiver must be a member of the company being administered. */
  private async assertTypeReceiver(
    userId: string,
    actor: Principal,
  ): Promise<void> {
    const receiver = await this.requests.findReceiver(
      userId,
      actor.activeCompanyId,
    );

    if (!receiver) {
      throw new AppError('VALIDATION_FAILED', 'ไม่พบผู้รับเรื่องที่ระบุ', [
        { field: 'receiver_user_id', reason: userId },
      ]);
    }
  }

  /**
   * The receiver accepts the ticket — `submitted → in_progress`.
   *
   * This is where the working clock starts for real. The source draws the line
   * in the same place: *"แผนกปลายทางรับเรื่องแล้ว — เริ่มนับเวลาทำงานจริง"*, and
   * `CLOCK_PAUSED_IN` holds `submitted` for that reason.
   *
   * Only the named receiver may accept. Anyone else doing it would leave the
   * ticket recorded as somebody's while sitting in someone else's hands.
   *
   * Also how somebody handed work mid-way takes it on (`acceptHandOver`).
   */
  async receive(id: string, actor: Principal) {
    const received = await this.announcingHandOver(id, actor, 'receive', () =>
      this.receiveAction(id, actor),
    );
    await this.announceProgress(id, 'received', actor);
    return received;
  }

  private async receiveAction(id: string, actor: Principal) {
    let before = await this.require(id, actor);
    if (awaitsAcceptance(before)) return this.acceptHandOver(before, actor);

    if (before.receiverUserId !== actor.userId) {
      // 17 ธ.ค. 2569 — waiting in a team's queue: a member takes it first.
      if (!waitsForTeamOf(before, actor)) {
        throw new AppError(
          'FORBIDDEN',
          'รับเรื่องได้เฉพาะผู้ที่ถูกระบุเป็นผู้รับเรื่อง',
        );
      }
      before = await this.claimFromTeam(before, actor);
    }
    await this.runGuards('receive', before);

    const flowV2 = await this.flowV2Of(before);
    if (flowV2) return this.receiveV2(before, flowV2, actor);

    assertTransition(before.status, 'in_progress');

    // A re-receive after a return resumes the step the work was on.
    const flow =
      before.flowVersionId && !before.currentStepCode
        ? await this.flows.load(before.flowVersionId)
        : null;

    // Whoever accepts is responsible until it is handed on — never somebody
    // left over from before a return (23 ธ.ค. 2569). The one exception is a
    // step the flow gave to the requester, which resumes with them.
    const assigneeUserId =
      before.currentStepCode && before.assigneeUserId === before.requesterId
        ? before.assigneeUserId
        : actor.userId;

    return this.transactions.execute(async (prisma) => {
      const now = new Date();

      const updated = await prisma.request
        .update({
          // Conditional: a head moving it to somebody else at this moment wins.
          where: { id, status: before.status, receiverUserId: actor.userId },
          data: {
            status: 'in_progress',
            assigneeUserId,
            updatedBy: actor.userId,
          },
        })
        .catch((error: unknown) => {
          throw movedMeanwhile(error);
        });

      await this.recordEvent(prisma, {
        requestId: id,
        type: 'RECEIVED',
        actor,
        fromStatus: before.status,
        toStatus: 'in_progress',
      });

      // The clock was paused through `submitted`; accepting is what starts it.
      await this.sla.resume(prisma, id, now);
      // CD-67 — accepting is the receiving side's first response.
      await this.sla.markResponded(id, now, prisma);

      if (flow) {
        await this.flows.enter(prisma, before, firstStep(flow), actor);
      }

      await this.audit.record(
        {
          eventType: 'request.received',
          companyId: before.companyId,
          ...auditActor(actor),
          resourceType: 'request',
          resourceId: id,
          before: { status: before.status },
          after: { status: 'in_progress', assigneeUserId },
        },
        { prisma },
      );

      return updated;
    });
  }

  /**
   * The new person takes on work handed to them mid-way (user decision 28 ธ.ค.
   * 2569). Only who is responsible is settled: the status, the step, the clock
   * and `receiverUserId` stay, so parked work is still parked.
   */
  private async acceptHandOver(before: RequestWithType, actor: Principal) {
    this.assertMayAct(before, actor, 'receive', 'รับงานที่โอนมา');

    return this.transactions.execute(async (prisma) => {
      const updated = await prisma.request
        .update({
          // Conditional: a head moving it to somebody else at this moment wins.
          where: { id: before.id, ...heldAsRead(before) },
          data: { ...NO_HANDOVER, updatedBy: actor.userId },
        })
        .catch((error: unknown) => {
          throw movedMeanwhile(error);
        });

      await this.recordEvent(prisma, {
        requestId: before.id,
        type: 'HANDOVER_ACCEPTED',
        actor,
        data: { from: before.handoverFromUserId, to: actor.userId },
      });
      await this.audit.record(
        {
          eventType: 'request.handover.accepted',
          companyId: before.companyId,
          ...auditActor(actor),
          resourceType: 'request',
          resourceId: before.id,
          before: handOverColumnsOf(before),
          after: NO_HANDOVER,
        },
        { prisma },
      );
      return updated;
    });
  }

  /**
   * The new person does not take it: the work goes back to whoever really held
   * it, or to whoever handed it on when that person has left (user decision 28
   * ธ.ค. 2569). They carry on without accepting again. What came with it — the
   * receiving team, the sub-requests — goes back too.
   */
  async decline(id: string, dto: DeclineRequestDto, actor: Principal) {
    const before = await this.require(id, actor);

    if (!awaitsAcceptance(before)) {
      throw new AppError(
        'REQ_STATE_INVALID',
        'คำขอนี้ไม่มีงานที่โอนมาและรอกดรับ',
        [{ field: 'handover_at', reason: 'not_pending' }],
      );
    }
    this.assertMayAct(before, actor, 'decline', 'ไม่รับงานที่โอนมา');

    const reason = dto.reason?.trim();
    if (!reason) {
      throw new AppError('VALIDATION_FAILED', 'กรุณาระบุเหตุผล', [
        { field: 'reason', reason: 'required' },
      ]);
    }
    const to = await this.holderBeforeHandOver(before);
    if (!to) {
      throw new AppError(
        'REQ_STATE_INVALID',
        'คนที่โอนงานมาไม่อยู่ในระบบแล้ว จึงส่งงานกลับไม่ได้ — ให้หัวหน้าทีมมอบหมายงานให้คนอื่น',
        [{ field: 'handover_from_user_id', reason: 'nobody_to_return_to' }],
      );
    }
    const team = await this.requests.teamBeforeHandOver(before);
    const subs = await this.subRequestsToGiveBack(before, to);
    const holder = {
      assigneeUserId: to,
      ...NO_HANDOVER,
      ...(team ? { receiverOrgUnitId: team.orgUnitId } : {}),
    };

    const declined = await this.transactions.execute(async (prisma) => {
      const updated = await prisma.request
        .update({
          where: { id, ...heldAsRead(before) },
          data: { ...holder, updatedBy: actor.userId },
        })
        .catch((error: unknown) => {
          throw movedMeanwhile(error);
        });

      await this.recordEvent(prisma, {
        requestId: id,
        type: 'HANDOVER_DECLINED',
        actor,
        data: {
          from: actor.userId,
          to,
          reason,
          ...(team
            ? {
                org_unit_from: before.receiverOrgUnitId,
                org_unit_to: team.orgUnitId,
              }
            : {}),
        },
      });
      await this.audit.record(
        {
          eventType: 'request.handover.declined',
          companyId: before.companyId,
          ...auditActor(actor),
          resourceType: 'request',
          resourceId: id,
          before: {
            ...holderColumnsOf(before),
            ...handOverColumnsOf(before),
            receiverOrgUnitId: before.receiverOrgUnitId,
          },
          after: { ...holder, reason },
        },
        { prisma },
      );
      await this.moveSubRequests(prisma, before, subs, reason, actor);
      return updated;
    });

    await this.announceDeclined(before, to, reason, actor);
    await this.announceMovedSubRequests(subs, actor);
    return declined;
  }

  /** What a hand-over nobody accepted gives back when the request is returned instead of declined. */
  private async undoneHandOver(before: RequestWithType) {
    const to = await this.holderBeforeHandOver(before);
    if (!to) return null;
    const team = await this.requests.teamBeforeHandOver(before);
    return {
      holder: {
        assigneeUserId: to,
        ...(team ? { receiverOrgUnitId: team.orgUnitId } : {}),
      },
      subs: await this.subRequestsToGiveBack(before, to),
    };
  }

  /** Who declined work goes back to: the last real holder, else whoever handed it on; null when both have left. */
  private async holderBeforeHandOver(
    request: RequestWithType,
  ): Promise<string | null> {
    for (const userId of [
      request.handoverFromUserId,
      request.handoverByUserId,
    ]) {
      if (
        userId &&
        // Handed back to the very person it came from: not "back" to them again.
        userId !== request.assigneeUserId &&
        (await this.requests.findReceiver(userId, request.companyId))
      ) {
        return userId;
      }
    }
    return null;
  }

  /** A failed notice is logged: the decline itself has already committed. */
  private async announceDeclined(
    request: RequestWithType,
    holderUserId: string,
    reason: string,
    actor: Principal,
  ): Promise<void> {
    try {
      await this.notifications.handOverDeclined(
        {
          id: request.id,
          companyId: request.companyId,
          requestNo: request.requestNo,
          typeName: request.requestType.name,
        },
        { holderUserId, handedOnByUserId: request.handoverByUserId },
        {
          userId: actor.userId,
          displayName: actor.displayName || actor.username,
        },
        reason,
      );
    } catch (cause) {
      this.logger.warn(
        `request.handover_declined for ${request.id} not sent: ${cause instanceof Error ? cause.message : String(cause)}`,
      );
    }
  }

  /**
   * Hands the work to someone else without changing what state it is in.
   *
   * Once it is under way they accept it before anybody works on it again
   * (user decision 28 ธ.ค. 2569) — see `handOverTo`.
   *
   * The source records `ASSIGNED` and `HANDOVER` as events in their own right —
   * who accepted a ticket and who finished it are often different people, and
   * a timeline that overwrites the first with the second loses the fact that it
   * changed hands at all.
   */
  async assign(id: string, dto: AssignRequestDto, actor: Principal) {
    return this.announcingHandOver(id, actor, 'assign', () =>
      this.assignAction(id, dto, actor),
    );
  }

  private async assignAction(
    id: string,
    dto: AssignRequestDto,
    actor: Principal,
  ) {
    const before = await this.require(id, actor);

    // Handing work on is the prerogative of whoever is holding it.
    this.assertMayAct(before, actor, 'assign', 'โอนงาน');

    const schema = before.flowVersion?.schemaVersion;
    // `handOnV2` answers an approval step itself, naming delegation instead.
    if (
      !assignableFrom(schema).includes(before.status) &&
      !(schema === 2 && before.status === 'pending_approval')
    ) {
      throw new AppError(
        'REQ_STATE_INVALID',
        'โอนงานได้เฉพาะงานที่รอรับ กำลังดำเนินการ หรือพักไว้',
        [{ field: 'status', reason: before.status }],
      );
    }

    const assignee = await this.requests.findReceiver(
      dto.assignee_user_id,
      before.companyId,
    );

    if (!assignee) {
      throw new AppError('NOT_FOUND', 'ไม่พบผู้รับผิดชอบที่ระบุ', [
        { field: 'assignee_user_id', reason: dto.assignee_user_id },
      ]);
    }

    // A requester's own step in a v2 flow: a stand-in, not the work or its team.
    if (
      schema === 2 &&
      (before.status === 'pending_approval' ||
        REQUESTER_STEP_STATUSES.includes(before.status))
    ) {
      if (dto.sub_request_ids?.length) {
        throw new AppError(
          'VALIDATION_FAILED',
          'ขั้นนี้ไม่ได้ย้ายผู้รับผิดชอบ จึงโอนคำขอย่อยไปด้วยไม่ได้',
          [{ field: 'sub_request_ids', reason: 'requester_step' }],
        );
      }
      return this.handOnV2(before, dto, actor, null, NO_SUBS);
    }

    await this.assertMayTakeWork(before, dto.assignee_user_id);
    const team = await this.teamForAssign(before, dto);
    const subs = await this.subRequestsToMove(before, dto);
    if (schema === 2) return this.handOnV2(before, dto, actor, team, subs);

    const from = holderUserIdOf(before);
    const handOver = handOverTo(before, dto.assignee_user_id, actor);
    const holder = {
      ...holderColumnsFor(before.status, dto.assignee_user_id),
      ...handOver,
      ...team?.data,
    };

    const handedOn = await this.transactions.execute(async (prisma) => {
      const updated = await prisma.request
        .update({
          where: { id, ...heldAsRead(before) },
          data: { ...holder, updatedBy: actor.userId },
        })
        .catch((error: unknown) => {
          throw movedMeanwhile(error);
        });

      // Before anyone has accepted it the clock waits for them to, as on a v2
      // flow (user decision 25 ธ.ค. 2569); no-op when already running.
      if (before.status === 'in_progress') {
        await this.sla.resume(prisma, id);
      }
      // CD-67 — handing it to someone counts as the receiving side responding.
      if (respondsByHandOver(before)) {
        await this.sla.markResponded(id, new Date(), prisma);
      }
      if (followsSlaRules(before)) await this.sla.handedOver(prisma, id);

      await this.recordEvent(prisma, {
        requestId: id,
        // `HANDOVER` when it was already somebody's, `ASSIGNED` the first time.
        type: from ? 'HANDOVER' : 'ASSIGNED',
        actor,
        data: {
          from,
          to: dto.assignee_user_id,
          note: dto.note ?? null,
          ...team?.log,
        },
      });

      await this.audit.record(
        {
          eventType: 'request.assigned',
          companyId: before.companyId,
          ...auditActor(actor),
          resourceType: 'request',
          resourceId: id,
          before: { ...holderColumnsOf(before), ...team?.before },
          after: { ...holderColumnsOf(before), ...holder },
        },
        { prisma },
      );
      await this.moveSubRequests(
        prisma,
        before,
        subs,
        dto.note,
        actor,
        handOver.handoverAt,
      );

      return updated;
    });
    await this.announceMovedSubRequests(subs, actor);
    return handedOn;
  }

  /**
   * The sub-requests chosen to go along when a main request is handed on (user
   * decision 24 ธ.ค. 2569): the ones its holder raised, so the next person can
   * close them. All of them or none — a refusal stops the hand-over itself,
   * before anything is written.
   */
  private async subRequestsToMove(
    main: RequestWithType,
    dto: TransferRequestDto,
  ): Promise<SubRequestMove> {
    const ids = dto.sub_request_ids ?? [];
    if (!ids.length) return NO_SUBS;

    const to = dto.assignee_user_id;
    const from = holderUserIdOf(main);
    const open = new Map(
      (await this.requests.findOpenDescendants(main, OPEN_STATUSES)).map(
        (sub) => [sub.id, sub],
      ),
    );
    const refused: { field: string; reason: string }[] = [];
    const moving: OpenSubRequest[] = [];

    for (const id of ids) {
      const sub = open.get(id);
      if (!sub || !goesWithMain(sub, main.id, from)) {
        refused.push({
          field: 'sub_request_ids',
          reason: `${sub ? labelOf(sub) : id}: ไม่ใช่คำขอย่อยที่ผู้รับผิดชอบคนนี้สร้าง หรือจบไปแล้ว`,
        });
        continue;
      }
      const reason = moveRefusal(sub, to);
      if (reason) {
        refused.push({
          field: 'sub_request_ids',
          reason: `${labelOf(sub)}: ${reason}`,
        });
      } else moving.push(sub);
    }
    if (refused.length) {
      throw new AppError(
        'VALIDATION_FAILED',
        'โอนคำขอย่อยบางใบไม่ได้ — เอาออกแล้วลองใหม่',
        refused,
      );
    }

    return {
      to,
      moving,
      orgUnitId: await this.orgUnits.unitOfMember(to, main.companyId),
    };
  }

  /**
   * The sub-requests that came with a hand-over nobody accepted, on their way to
   * `to` — except the ones already going to the next person with the work.
   *
   * They move at once and need no รับเรื่อง of their own (28 ธ.ค. 2569): being
   * their requester is not doing the work. So a hand-over that falls through
   * gives them back, instead of leaving them with somebody who said no.
   */
  private async subRequestsToGiveBack(
    main: RequestWithType,
    to: string,
    goingOn: readonly OpenSubRequest[] = [],
  ): Promise<SubRequestMove> {
    if (!main.handoverAt) return NO_SUBS;
    const came = new Set(
      await this.requests.subRequestIdsMovedWith(main, main.handoverAt),
    );
    for (const sub of goingOn) came.delete(sub.id);
    if (!came.size) return NO_SUBS;

    const moving = (
      await this.requests.findOpenDescendants(main, OPEN_STATUSES)
    ).filter(
      (sub) =>
        came.has(sub.id) &&
        goesWithMain(sub, main.id, main.assigneeUserId) &&
        moveRefusal(sub, to) === null,
    );
    return {
      to,
      moving,
      orgUnitId: await this.orgUnits.unitOfMember(to, main.companyId),
    };
  }

  /** Their requester becomes the new person, inside the hand-over's transaction. */
  private async moveSubRequests(
    prisma: Prisma.TransactionClient,
    main: RequestWithType,
    { to, moving, orgUnitId }: SubRequestMove,
    note: string | undefined,
    actor: Principal,
    /** The main request's, when it waits to be accepted: what finds them again if it is not. */
    handoverAt?: Date | null,
  ): Promise<void> {
    for (const sub of moving) {
      const from = sub.requesterId;
      const data = {
        requesterId: to,
        requesterOrgUnitId: orgUnitId,
        // A step the requester holds goes with them, or the old one keeps it.
        ...(sub.stepHolderUserId === from ? { stepHolderUserId: null } : {}),
        // Their own step, handed to somebody who has not accepted it: declined, it comes to the new requester.
        ...(sub.handoverFromUserId === from ? { handoverFromUserId: to } : {}),
        ...(sub.flowVersion?.schemaVersion === 1 &&
        sub.currentStepCode &&
        sub.assigneeUserId === from
          ? { assigneeUserId: to }
          : {}),
      };

      await prisma.request
        .update({
          where: { id: sub.id, requesterId: from, status: sub.status },
          data: { ...data, updatedBy: actor.userId },
        })
        .catch((error: unknown) => {
          throw movedMeanwhile(error, 'sub_request_ids');
        });
      await this.recordEvent(prisma, {
        requestId: sub.id,
        type: 'request.requester_changed',
        actor,
        data: {
          from,
          to,
          main_id: main.id,
          note: note ?? null,
          ...(handoverAt ? { handover_at: handoverAt.toISOString() } : {}),
        },
      });
      await this.audit.record(
        {
          eventType: 'request.requester_changed',
          companyId: sub.companyId,
          ...auditActor(actor),
          resourceType: 'request',
          resourceId: sub.id,
          before: {
            requesterId: from,
            requesterOrgUnitId: sub.requesterOrgUnitId,
            stepHolderUserId: sub.stepHolderUserId,
            assigneeUserId: sub.assigneeUserId,
          },
          after: { ...data, main_id: main.id },
        },
        { prisma },
      );
    }
  }

  /** A failed notice is logged: the hand-over itself has already committed. */
  private async announceMovedSubRequests(
    { to, moving }: SubRequestMove,
    actor: Principal,
  ): Promise<void> {
    for (const sub of moving) {
      try {
        await this.notifications.subRequestMoved(
          {
            id: sub.id,
            companyId: sub.companyId,
            requestNo: sub.requestNo,
            typeName: sub.requestType.name,
            status: sub.status,
          },
          to,
          {
            userId: actor.userId,
            displayName: actor.displayName || actor.username,
          },
        );
      } catch (cause) {
        this.logger.warn(
          `sub-request ${sub.id} hand-over not announced: ${cause instanceof Error ? cause.message : String(cause)}`,
        );
      }
    }
  }

  /**
   * Whether the work may be given to this person (23 ธ.ค. 2569). Each refusal
   * is a move that would have gone through and left the request stuck: with the
   * person who already had it, back with whoever asked for it, or with somebody
   * whose roles cannot accept or finish it.
   */
  private async assertMayTakeWork(
    request: RequestWithType,
    userId: string,
    field = 'assignee_user_id',
  ): Promise<void> {
    const refuse = (message: string, reason: string): never => {
      throw new AppError('VALIDATION_FAILED', message, [{ field, reason }]);
    };

    if (holderUserIdOf(request) === userId) {
      refuse('งานนี้อยู่กับคนนี้อยู่แล้ว', 'unchanged');
    }
    if (request.requesterId === userId) {
      refuse(
        field === 'assignee_user_id'
          ? 'โอนงานให้ผู้ขอไม่ได้ — ถ้าต้องการให้แก้ไข ใช้ "ตีกลับ"'
          : 'ส่งคำขอให้ตัวเองไม่ได้ — เลือกคนอื่น',
        'requester',
      );
    }
    if (!(await this.requests.maySeeWorkThrough(userId, request.companyId))) {
      refuse('คนนี้ยังไม่มีสิทธิ์รับงาน — เลือกคนอื่น', 'no_permission');
    }
  }

  /**
   * The receiving team after an assign, or null when it stays (23 ธ.ค. 2569).
   *
   * Work may go to anybody in the company, as when the requester first picked a
   * receiver, and the team follows the person: a request held by one team and
   * recorded under another has a head who cannot move it. A team the caller
   * names must contain the person; without one, the current team stands when it
   * does, else the person's own unit.
   */
  private async teamForAssign(
    before: RequestWithType,
    dto: AssignRequestDto,
  ): Promise<{
    data: { receiverOrgUnitId: string };
    before: { receiverOrgUnitId: string | null };
    log: { org_unit_from: string | null; org_unit_to: string };
  } | null> {
    const { companyId, receiverOrgUnitId: current } = before;
    const person = dto.assignee_user_id;

    let team: string | null;
    if (dto.receiver_org_unit_id) {
      team = await this.resolveReceiverUnit(
        dto.receiver_org_unit_id,
        current,
        companyId,
      );
      if (team && !(await this.inTeam(companyId, team, person))) {
        throw new AppError(
          'VALIDATION_FAILED',
          'คนที่เลือกไม่ได้อยู่ในทีมที่เลือก',
          [{ field: 'assignee_user_id', reason: 'not_in_team' }],
        );
      }
    } else if (current && (await this.inTeam(companyId, current, person))) {
      team = current;
    } else {
      team = await this.orgUnits.unitOfMember(person, companyId);
    }

    if (!team || team === current) return null;
    return {
      data: { receiverOrgUnitId: team },
      before: { receiverOrgUnitId: current },
      log: { org_unit_from: current, org_unit_to: team },
    };
  }

  /**
   * Takes a request off its team's queue: the taker becomes its named receiver
   * (17 ธ.ค. 2569).
   *
   * Conditional on nobody having taken it first. Two members pressing
   * รับเรื่อง together get one success and one 409 — never two holders, and
   * never the second silently overwriting the first.
   */
  private async claimFromTeam(
    before: RequestWithType,
    actor: Principal,
  ): Promise<RequestWithType> {
    await this.transactions.execute(async (prisma) => {
      const taken = await prisma.request.updateMany({
        where: { id: before.id, status: 'submitted', receiverUserId: null },
        data: { receiverUserId: actor.userId, updatedBy: actor.userId },
      });
      if (taken.count !== 1) {
        throw new AppError(
          'CONFLICT',
          'มีผู้รับเรื่องนี้ไปแล้ว — โหลดหน้าใหม่',
          [{ field: 'receiver_user_id', reason: 'taken' }],
        );
      }

      await this.recordEvent(prisma, {
        requestId: before.id,
        type: 'request.claimed',
        actor,
        data: { org_unit_id: before.receiverOrgUnitId },
      });
      await this.audit.record(
        {
          eventType: 'request.claimed',
          companyId: before.companyId,
          ...auditActor(actor),
          resourceType: 'request',
          resourceId: before.id,
          before: { receiverUserId: null },
          after: { receiverUserId: actor.userId },
        },
        { prisma },
      );
    });

    return { ...before, receiverUserId: actor.userId };
  }

  /**
   * A head hands the team's request to one of the team (17 ธ.ค. 2569).
   *
   * Assign's twin with a different owner: assign is the holder passing work
   * on; transfer is whoever leads the receiving team deciding who holds it.
   * Either way responsibility moves to the chosen person and leaves whoever
   * had it (23 ธ.ค. 2569). Before anyone has received it they are its receiver
   * too, and still accept it themselves (D4).
   */
  async transfer(id: string, dto: TransferRequestDto, actor: Principal) {
    return this.announcingHandOver(id, actor, 'transfer', () =>
      this.transferAction(id, dto, actor),
    );
  }

  private async transferAction(
    id: string,
    dto: TransferRequestDto,
    actor: Principal,
  ) {
    const before = await this.require(id, actor);

    this.assertMayAct(before, actor, 'transfer', 'มอบหมายงาน');

    if (!specFor('transfer').from.includes(before.status)) {
      throw new AppError(
        'REQ_STATE_INVALID',
        'มอบหมายงานได้เฉพาะคำขอที่รอรับหรือกำลังดำเนินการ',
        [{ field: 'status', reason: before.status }],
      );
    }

    // `team_lead` already needs a receiving team; read it once more as a value.
    const team = before.receiverOrgUnitId as string;
    const target = dto.assignee_user_id;
    if (!(await this.inTeam(before.companyId, team, target))) {
      throw new AppError(
        'VALIDATION_FAILED',
        'มอบหมายงานได้เฉพาะคนในทีมผู้รับ',
        [{ field: 'assignee_user_id', reason: 'not_in_team' }],
      );
    }

    const from = holderUserIdOf(before);
    const handOver = handOverTo(before, target, actor);
    const holder = { ...holderColumnsFor(before.status, target), ...handOver };
    if (from === target) {
      throw new AppError('VALIDATION_FAILED', 'งานนี้อยู่กับคนนี้อยู่แล้ว', [
        { field: 'assignee_user_id', reason: 'unchanged' },
      ]);
    }
    const subs = await this.subRequestsToMove(before, dto);
    // Moved again before anyone accepted: what is not going on goes back.
    const previous = awaitsAcceptance(before)
      ? await this.holderBeforeHandOver(before)
      : null;
    const givenBack = previous
      ? await this.subRequestsToGiveBack(before, previous, subs.moving)
      : NO_SUBS;

    const handedOn = await this.transactions.execute(async (prisma) => {
      // Conditional, like a claim: a member taking it from the queue while the
      // head is choosing must not be overwritten.
      const moved = await prisma.request.updateMany({
        where: { id, ...heldAsRead(before) },
        data: { ...holder, updatedBy: actor.userId },
      });
      if (moved.count !== 1) {
        throw changedMeanwhile('assignee_user_id');
      }

      // D9: a RECEIVE type counts from the first รับ/มอบหมาย — a transfer is
      // one. Not while on hold: that clock is paused for its own reason.
      // Since 28 ธ.ค. 2569 it counts from รับเรื่อง alone (ข้อ 13).
      if (
        (before.status === 'submitted' || before.status === 'in_progress') &&
        respondsByHandOver(before)
      ) {
        await this.sla.resume(prisma, id);
        await this.sla.markResponded(id, new Date(), prisma);
      }
      if (followsSlaRules(before)) await this.sla.handedOver(prisma, id);

      await this.recordEvent(prisma, {
        requestId: id,
        type: 'TRANSFERRED',
        actor,
        data: {
          from,
          to: target,
          as: before.status === 'submitted' ? 'receiver' : 'assignee',
          note: dto.note ?? null,
        },
      });

      await this.audit.record(
        {
          eventType: 'request.transferred',
          companyId: before.companyId,
          ...auditActor(actor),
          resourceType: 'request',
          resourceId: id,
          before: holderColumnsOf(before),
          after: { ...holderColumnsOf(before), ...holder },
        },
        { prisma },
      );
      await this.moveSubRequests(
        prisma,
        before,
        subs,
        dto.note,
        actor,
        handOver.handoverAt,
      );
      await this.moveSubRequests(prisma, before, givenBack, dto.note, actor);

      return prisma.request.findUniqueOrThrow({ where: { id } });
    });
    await this.announceMovedSubRequests(subs, actor);
    await this.announceMovedSubRequests(givenBack, actor);
    return handedOn;
  }

  /**
   * The requester sends their request to somebody else (user decision 23 ธ.ค.
   * 2569): while nobody has accepted it, or once it is back with them.
   *
   * The same choice as when it was raised — a person, or a team alone, which
   * then queues or picks somebody as the type says — and like then the new
   * person becomes responsible by accepting it. Nothing about the clock moves:
   * the receiving side has not responded.
   */
  async changeReceiver(id: string, dto: ChangeReceiverDto, actor: Principal) {
    return this.announcingHandOver(
      id,
      actor,
      'change_receiver',
      () => this.changeReceiverAction(id, dto, actor),
      dto.note,
    );
  }

  private async changeReceiverAction(
    id: string,
    dto: ChangeReceiverDto,
    actor: Principal,
  ) {
    const before = await this.require(id, actor);

    this.assertMayAct(before, actor, 'change_receiver', 'เปลี่ยนผู้รับ');
    if (!specFor('change_receiver').from.includes(before.status)) {
      throw new AppError(
        'REQ_STATE_INVALID',
        'เปลี่ยนผู้รับได้เฉพาะคำขอที่ถูกส่งกลับหรือยังไม่มีผู้รับเรื่อง',
        [{ field: 'status', reason: before.status }],
      );
    }

    const person = dto.receiver_user_id?.trim() || null;
    const chosenTeam = dto.receiver_org_unit_id?.trim() || null;
    if (!person && !chosenTeam) {
      throw new AppError(
        'VALIDATION_FAILED',
        'ระบุทีมผู้รับหรือผู้รับเรื่องอย่างน้อยหนึ่งอย่าง',
        [{ field: 'receiver_user_id', reason: 'required_or_team' }],
      );
    }

    const from = holderUserIdOf(before);
    let team = before.receiverOrgUnitId;
    if (person) {
      if (!(await this.requests.findReceiver(person, before.companyId))) {
        throw new AppError('NOT_FOUND', 'ไม่พบผู้รับเรื่องที่ระบุ', [
          { field: 'receiver_user_id', reason: person },
        ]);
      }
      await this.assertMayTakeWork(before, person, 'receiver_user_id');
      const moved = await this.teamForAssign(before, {
        assignee_user_id: person,
        receiver_org_unit_id: chosenTeam ?? undefined,
      });
      team = moved?.data.receiverOrgUnitId ?? team;
      // Somebody placed nowhere: no team, rather than one they are not in.
      if (team && !(await this.inTeam(before.companyId, team, person))) {
        team = null;
      }
    } else {
      team = await this.resolveReceiverUnit(
        chosenTeam ?? undefined,
        null,
        before.companyId,
      );
      if (from === null && team === before.receiverOrgUnitId) {
        throw new AppError('VALIDATION_FAILED', 'คำขออยู่ในคิวทีมนี้อยู่แล้ว', [
          { field: 'receiver_org_unit_id', reason: 'unchanged' },
        ]);
      }
    }

    // A returned request is checked, and picked for, when it is sent again.
    let receiver = person;
    if (!person && team && before.status === 'submitted') {
      const queued = {
        ...before,
        receiverUserId: null,
        assigneeUserId: null,
        receiverOrgUnitId: team,
      };
      if (before.requestType.receiveMode === 'AUTO') {
        // Sent elsewhere: not back to whoever had it, nor to the requester.
        const picked = await this.pickFromTeam(before.companyId, team, [
          ...(from ? [from] : []),
          before.requesterId,
        ]);
        if (!picked) {
          throw new AppError(
            'VALIDATION_FAILED',
            'ทีมนี้ไม่มีคนอื่นที่รับเรื่องได้ — เลือกผู้รับเรื่องหรือทีมอื่น',
            [{ field: 'receiver_org_unit_id', reason: 'nobody_else' }],
          );
        }
        receiver = picked.userId;
      } else await this.assertQueueable(queued);
    }

    // Responsible once they accept, as after a first submit.
    const sentTo = {
      receiverUserId: receiver,
      assigneeUserId: null,
      receiverOrgUnitId: team,
    };
    const was = {
      ...holderColumnsOf(before),
      receiverOrgUnitId: before.receiverOrgUnitId,
    };

    const sent = await this.transactions.execute(async (prisma) => {
      const updated = await prisma.request
        .update({
          // Conditional: whoever accepts it at this moment keeps it.
          where: { id, ...heldAsRead(before) },
          data: { ...sentTo, updatedBy: actor.userId },
        })
        .catch((error: unknown) => {
          throw movedMeanwhile(error);
        });

      await this.recordEvent(prisma, {
        requestId: id,
        type: 'RECEIVER_CHANGED',
        actor,
        data: {
          from,
          to: receiver,
          note: dto.note ?? null,
          ...(team !== before.receiverOrgUnitId
            ? { org_unit_from: before.receiverOrgUnitId, org_unit_to: team }
            : {}),
        },
      });
      await this.audit.record(
        {
          eventType: 'request.receiver_changed',
          companyId: before.companyId,
          ...auditActor(actor),
          resourceType: 'request',
          resourceId: id,
          before: was,
          after: sentTo,
        },
        { prisma },
      );

      return updated;
    });
    if (from) await this.announceSentAway(before, from, dto.note, actor);
    return sent;
  }

  /**
   * Tells whoever had the request that its requester sent it to somebody else
   * (user decision 25 ธ.ค. 2569). A failed notice is logged: the change itself
   * has already committed.
   */
  private async announceSentAway(
    request: RequestWithType,
    from: string,
    reason: string | undefined,
    actor: Principal,
  ): Promise<void> {
    try {
      await this.notifications.requestSentAway(
        {
          id: request.id,
          companyId: request.companyId,
          requestNo: request.requestNo,
          typeName: request.requestType.name,
        },
        from,
        {
          userId: actor.userId,
          displayName: actor.displayName || actor.username,
        },
        reason ?? null,
      );
    } catch (cause) {
      this.logger.warn(
        `request.receiver_changed_notice for ${request.id} not sent: ${cause instanceof Error ? cause.message : String(cause)}`,
      );
    }
  }

  /**
   * A `completed` request with no `request.accepted` on record. With no matrix
   * nobody was ever going to check it (imported rows, 14 Dec 2026): accept it
   * now. With one, the check never opened, so closing would skip it.
   */
  private async acceptBeforeClose(
    prisma: Prisma.TransactionClient,
    before: RequestWithType,
    actor: Principal,
    hasMatrix: boolean,
  ): Promise<void> {
    if (await this.acceptedAsDelivered(prisma, before.id)) return;

    if (hasMatrix) {
      throw new AppError(
        'REQ_STATE_INVALID',
        'ประเภทนี้ต้องตรวจผลงานตามตารางอนุมัติ แต่ยังไม่มีเคสตรวจของคำขอนี้ จึงปิดไม่ได้ — แจ้งผู้ดูแลระบบ',
        [{ field: 'status', reason: 'approval_case_missing' }],
      );
    }

    await this.recordEvent(prisma, {
      requestId: before.id,
      type: 'request.accepted',
      actor,
      fromStatus: 'completed',
      toStatus: 'completed',
      data: { reason: 'no_approval_matrix', accepted_at: 'close' },
    });
    await this.sla.stop(prisma, before.id, 'met');
  }

  /** Accepted since it last came back: a `reopen` cancels the earlier acceptance. */
  private async acceptedAsDelivered(
    prisma: Prisma.TransactionClient,
    requestId: string,
  ): Promise<boolean> {
    const last = await prisma.requestEvent.findFirst({
      where: {
        requestId,
        type: { in: ['request.accepted', 'request.reopened'] },
      },
      orderBy: { seq: 'desc' },
      select: { type: true },
    });
    return last?.type === 'request.accepted';
  }

  /**
   * The requester accepts the result — `approved → closed`.
   *
   * Only the person who asked can close: `completed` is the doing team saying
   * the work is done, and `closed` is the asking side agreeing. Letting the
   * same side do both would make the second signature meaningless.
   */
  async close(id: string, actor: Principal, dto: CloseRequestDto = {}) {
    const before = await this.require(id, actor);

    if (before.requesterId !== actor.userId) {
      throw new AppError('FORBIDDEN', 'ปิดคำขอได้เฉพาะผู้ยื่นคำขอ');
    }
    assertNotFlowV2(before);

    assertTransition(before.status, 'closed');

    // hasPublishedMatrix reads this service's own matrix table; the token is never forwarded.
    const hasMatrix =
      before.status === 'completed' &&
      (await this.approvals.hasPublishedMatrix(
        AFTER_WORK.subjectOf(before.typeCode),
        before.companyId,
        '',
      ));

    const closed = await this.transactions.execute(async (prisma) => {
      if (before.status === 'completed') {
        await this.acceptBeforeClose(prisma, before, actor, hasMatrix);
      }

      // Still where it was read: a second tab may have sent it back (`reopen`).
      const updated = await prisma.request
        .update({
          where: { id, status: before.status },
          data: {
            status: 'closed',
            closedAt: new Date(),
            updatedBy: actor.userId,
          },
        })
        .catch((error: unknown) => {
          throw movedMeanwhile(error, 'status');
        });

      await this.recordEvent(prisma, {
        requestId: id,
        type: 'request.closed',
        actor,
        fromStatus: before.status,
        toStatus: 'closed',
        ...(dto.note ? { data: { note: dto.note } } : {}),
      });

      await this.audit.record(
        {
          eventType: 'request.closed',
          companyId: before.companyId,
          ...auditActor(actor),
          resourceType: 'request',
          resourceId: id,
          before: { status: before.status },
          after: { status: 'closed' },
        },
        { prisma },
      );

      return updated;
    });
    await this.announceProgress(id, 'closed', actor, dto.note);
    return closed;
  }

  /**
   * Closes finished work its requester never answered (user decision 28 ธ.ค.
   * 2569, ข้อ 3), with everything their own close does and `request.auto_closed`
   * on the timeline as the system's step. Called by `RequestFollowUpService`,
   * never by a route.
   *
   * `seen` is the request as the sweep read it: anything that moved since
   * answers `false` and is left alone. A step that still needs an answer, or a
   * module holding the request, throws like it does to the requester.
   */
  async closeUnanswered(
    id: string,
    seen: Pick<RequestWithType, 'status' | 'currentStepCode' | 'completedAt'>,
    waitedDays: number,
  ): Promise<boolean> {
    const before = await this.requests.findWithType(id);
    const moved =
      before?.status !== seen.status ||
      before.currentStepCode !== seen.currentStepCode ||
      before.completedAt?.getTime() !== seen.completedAt?.getTime();
    if (!before || moved) return false;
    if (!followsSlaRules(before)) {
      throw new AppError(
        'REQ_STATE_INVALID',
        'คำขอนี้ยื่นก่อนกติกาปิดอัตโนมัติ ระบบไม่ปิดให้',
      );
    }
    assertTransition(before.status, 'closed');

    const actor = systemActor(before.companyId);
    const flow = await this.flowV2Of(before);
    const step = flow ? stepOf(flow, before.currentStepCode) : null;
    if (flow && step) {
      if (!isLastStep(flow, step.code) || !asksNothing(step)) {
        throw new AppError(
          'REQ_STEP_INVALID',
          'ขั้นนี้ยังต้องให้ผู้ขอดำเนินการ ระบบไม่ปิดให้',
          [{ field: 'step', reason: step.code }],
        );
      }
      await this.assertStepDoneV2(before, flow, step);
      await this.runGuards('advance', before, {
        from: step.code,
        to: END_STEP,
        backward: false,
      });
    }
    // Reads this service's own matrix table, as `close` does.
    const hasMatrix =
      before.status === 'completed' &&
      (await this.approvals.hasPublishedMatrix(
        AFTER_WORK.subjectOf(before.typeCode),
        before.companyId,
        '',
      ));

    const closed = await this.transactions.execute(async (prisma) => {
      // First, and conditional: it locks the row, so a requester closing or
      // sending the work back at this moment, or a second pod, wins or waits.
      const taken = await prisma.request.updateMany({
        where: {
          id,
          companyId: before.companyId,
          status: before.status,
          currentStepCode: before.currentStepCode,
          completedAt: before.completedAt,
        },
        data: step
          ? { updatedBy: actor.userId }
          : {
              status: 'closed',
              closedAt: new Date(),
              updatedBy: actor.userId,
            },
      });
      if (taken.count !== 1) return false;

      if (step) {
        await this.flows.finishV2(prisma, before, step, actor);
        await this.sla.stop(prisma, id, 'met');
      } else if (before.status === 'completed') {
        await this.acceptBeforeClose(prisma, before, actor, hasMatrix);
      }

      await this.recordEvent(prisma, {
        requestId: id,
        type: 'request.auto_closed',
        actor,
        fromStatus: before.status,
        toStatus: 'closed',
        data: { reason: 'requester_silent', waited_days: waitedDays },
      });
      await this.audit.record(
        {
          eventType: 'request.closed',
          companyId: before.companyId,
          ...auditActor(actor),
          resourceType: 'request',
          resourceId: id,
          before: { status: before.status },
          after: { status: 'closed', reason: 'requester_silent' },
        },
        { prisma },
      );
      return true;
    });
    if (!closed) return false;

    if (step) await this.flows.announceV2(id, before);
    await this.announceProgress(id, 'auto_closed', null, String(waitedDays));
    return true;
  }

  /**
   * The requester says finished work is not finished — `completed → in_progress`.
   *
   * It goes straight back to the person responsible, who carries on without
   * accepting it again; the work data stays. Only while nobody has judged the
   * result: a type with an after-work matrix is sent back by its approver
   * (user decision 23 ธ.ค. 2569).
   */
  async reopen(id: string, dto: ReopenRequestDto, actor: Principal) {
    return this.announcingHandOver(
      id,
      actor,
      'reopen',
      () => this.reopenAction(id, dto, actor),
      dto.reason,
    );
  }

  private async reopenAction(
    id: string,
    dto: ReopenRequestDto,
    actor: Principal,
  ) {
    const before = await this.require(id, actor);

    if (before.requesterId !== actor.userId) {
      throw new AppError('FORBIDDEN', 'ส่งกลับให้แก้งานได้เฉพาะผู้ยื่นคำขอ');
    }
    assertNotFlowV2(before);

    // `pending_approval → in_progress` is legal too, and it is the approver's.
    if (before.status !== 'completed') {
      throw new AppError(
        'REQ_STATE_INVALID',
        'ส่งกลับให้แก้งานได้เฉพาะคำขอที่เสร็จสิ้นและยังไม่ปิด',
        [{ field: 'status', reason: `${before.status} → in_progress` }],
      );
    }
    assertTransition(before.status, 'in_progress');

    const reason = dto.reason.trim();
    if (!reason) {
      throw new AppError('VALIDATION_FAILED', 'กรุณาระบุเหตุผล', [
        { field: 'reason', reason: 'required' },
      ]);
    }
    if (!holderUserIdOf(before)) {
      throw new AppError(
        'REQ_STATE_INVALID',
        'คำขอนี้ไม่มีผู้รับผิดชอบ จึงส่งกลับไม่ได้',
        [{ field: 'assignee_user_id', reason: 'missing' }],
      );
    }

    const hasMatrix = await this.approvals.hasPublishedMatrix(
      AFTER_WORK.subjectOf(before.typeCode),
      before.companyId,
      '',
    );

    return this.transactions.execute(async (prisma) => {
      // Between "done" and its approval case opening the status reads `completed` too.
      if (hasMatrix && !(await this.acceptedAsDelivered(prisma, id))) {
        throw new AppError(
          'REQ_STATE_INVALID',
          'ประเภทนี้ตรวจผลงานโดยผู้อนุมัติ — ผู้อนุมัติเป็นคนส่งกลับ',
          [{ field: 'status', reason: 'approval_required' }],
        );
      }

      const updated = await prisma.request
        .update({
          where: { id, status: 'completed' },
          data: {
            status: 'in_progress',
            completedAt: null,
            updatedBy: actor.userId,
          },
        })
        .catch((error: unknown) => {
          throw movedMeanwhile(error, 'status');
        });

      await this.recordEvent(prisma, {
        requestId: id,
        type: 'request.reopened',
        actor,
        fromStatus: before.status,
        toStatus: 'in_progress',
        data: {
          reason,
          completedAt: before.completedAt?.toISOString() ?? null,
        },
      });

      if (before.flowVersionId && before.currentStepCode) {
        const flow = await this.flows.load(before.flowVersionId, prisma);
        await this.flows.reenter(
          prisma,
          id,
          stepOf(flow, before.currentStepCode),
          actor,
        );
      }

      await this.sla.reopen(prisma, id);

      await this.audit.record(
        {
          eventType: 'request.reopened',
          companyId: before.companyId,
          ...auditActor(actor),
          resourceType: 'request',
          resourceId: id,
          before: { status: before.status, completedAt: before.completedAt },
          after: { status: 'in_progress', reason },
        },
        { prisma },
      );

      return updated;
    });
  }

  // --- REQ-08: closing the work ------------------------------------------

  /**
   * The doing team says the work is finished — and the ticket branches.
   *
   * The receiving team completes, not the requester: REQ-08 tracks work across
   * teams, and letting the person who raised it declare completion would make
   * the SLA measure their patience rather than the team's response.
   *
   * **A published matrix means the result gets checked.** Types that have one
   * go to `pending_approval`; the eighteen Pattern C types that have none are
   * accepted as delivered. This is the only place that branch is decided —
   * nothing else may set either status.
   *
   * What was raised under it does not decide anything: a sub-request still
   * running is warned about on screen, never waited for (24 ธ.ค. 2569).
   */
  async complete(
    id: string,
    actor: Principal,
    authorization: string,
    dto: CompleteRequestDto = {},
  ) {
    return this.announcingHandOver(id, actor, 'complete', () =>
      this.completeAction(id, actor, authorization, dto),
    );
  }

  private async completeAction(
    id: string,
    actor: Principal,
    authorization: string,
    dto: CompleteRequestDto,
  ) {
    const before = await this.require(id, actor);

    // The work is finished by whoever did it. An approver signs it off later;
    // a bystander does neither.
    this.assertMayAct(before, actor, 'complete', 'แจ้งงานเสร็จ');
    assertNotFlowV2(before);
    await this.runGuards('complete', before);

    assertTransition(before.status, 'completed');

    const flow = before.flowVersionId
      ? await this.flows.load(before.flowVersionId)
      : null;
    if (flow) this.assertCurrentStepFinishes(before, flow);

    /*
      H2.2 ข้อ 3 — the receiver's own form, checked here rather than at submit.

      Read from the **snapshot** where there is one, for the same reason every
      other rule does: a type edited while this request was being worked on
      must not change what finishing it requires (REQ-01).
    */
    const receiverSchema =
      snapshotOf(before).receiverFormSchema ??
      before.requestType.receiverFormSchema;

    const receiverFormData = {
      ...((before.receiverFormData as Record<string, unknown>) ?? {}),
      ...(dto.receiver_form_data ?? {}),
    };

    assertReceiverFormComplete(receiverSchema, receiverFormData);
    await this.assertCheckerFound(before, authorization);

    const updatedRequest = await this.transactions.execute(async (prisma) => {
      const updated = await prisma.request
        .update({
          where: { id, ...heldAsRead(before) },
          data: {
            status: 'completed',
            completedAt: new Date(),
            receiverFormData: receiverFormData as Prisma.InputJsonValue,
            updatedBy: actor.userId,
          },
        })
        .catch((error: unknown) => {
          throw movedMeanwhile(error, 'status');
        });

      await this.recordEvent(prisma, {
        requestId: id,
        type: 'request.completed',
        actor,
        fromStatus: before.status,
        toStatus: 'completed',
      });

      if (flow && before.currentStepCode) {
        await this.flows.leave(
          prisma,
          id,
          before.currentStepCode,
          'completed',
          actor,
        );
      }

      // Paused, not stopped: a send-back after the check resumes it, and
      // acceptance stops it with met/breached judged from the time used.
      // A fixed deadline is judged here: the check is not the worker's time.
      if (followsSlaRules(before)) {
        await this.sla.landedOn(prisma, id, 'completed');
      } else {
        await this.sla.pause(prisma, id);
      }

      await this.audit.record(
        {
          eventType: 'request.completed',
          companyId: before.companyId,
          ...auditActor(actor),
          resourceType: 'request',
          resourceId: id,
          before: { status: before.status },
          after: { status: 'completed' },
        },
        { prisma },
      );

      return updated;
    });

    // §11.8 — after the commit, so a subscriber reads the state it was told of.
    await this.domainEvents.emit({
      name: DOMAIN_EVENTS.requestCompleted,
      payload: {
        company_id: before.companyId,
        request_id: id,
        request_no: before.requestNo,
        type_code: before.typeCode,
        requester_id: before.requesterId,
      },
    });

    return this.routeForApproval(
      before,
      actor,
      authorization,
      updatedRequest,
      AFTER_WORK,
    );
  }

  /**
   * Finished work that has to be checked needs somebody to check it, asked
   * before anything is written (28 ธ.ค. 2569). Found afterwards, the request
   * was left `completed` with no case: it could not be closed, sent back,
   * handed on, cancelled or finished again.
   */
  private async assertCheckerFound(
    before: RequestWithType,
    authorization: string,
  ): Promise<void> {
    try {
      await this.approvals.assertRoutable({
        subjectType: AFTER_WORK.subjectOf(before.typeCode),
        requesterId: before.requesterId,
        chartOwnerId: AFTER_WORK.chartOwnerOf(before),
        companyId: before.companyId,
        authorization,
        // What `routeForApproval` opens the case with: a level's condition decides who is asked.
        answers: answersOf(answersWithNeededBy(before), before.stepFormData),
      });
    } catch (error) {
      if (
        !(error instanceof AppError) ||
        error.code !== 'ORG_SUPERVISOR_MISSING'
      ) {
        throw error;
      }
      throw new AppError(
        error.code,
        'แจ้งงานเสร็จไม่ได้ เพราะไม่พบผู้ตรวจผลงาน — ผังทีมของผู้รับผิดชอบยังไม่มีหัวหน้า กรุณาติดต่อผู้ดูแลระบบ',
        error.details,
      );
    }
  }

  /**
   * After completion: check the result, or accept it as delivered.
   *
   * A published matrix for `(company, request:<TYPE>)` is the whole test.
   * Eighteen of OSD's forty types are Pattern C — *"คำขอนี้ไม่มีชั้นอนุมัติ"* —
   * and for those the absence of a matrix is the configuration, not a gap.
   *
   * The case is opened outside the transaction because the chain resolves
   * across a service boundary; if that fails the request stays `completed`,
   * which is recoverable — the work is done and the check can be retried —
   * unlike a request marked checked that nobody ever checked.
   */
  private async routeForApproval(
    before: RequestWithType,
    actor: Principal,
    authorization: string,
    completed: { id: string },
    stage: ApprovalStage = AFTER_WORK,
  ) {
    const id = completed.id;

    const hasMatrix = await this.approvals.hasPublishedMatrix(
      stage.subjectOf(before.typeCode),
      before.companyId,
      authorization,
    );

    if (!hasMatrix) {
      return this.acceptWithoutCheck(before, actor, completed, stage);
    }

    const approvalCase = await this.approvals.openCase(
      {
        subject_type: stage.subjectOf(before.typeCode),
        subject_id: before.requestNo ?? id,
        requester_user_id: before.requesterId,
        /*
          Whose chart the `หัวหน้าทีม` levels climb.

          Before the work it is the requester's — they are asking permission of
          their own line of management. After it, it is whoever actually did
          the work, because that is whose result is being checked: a request
          raised by Sales and delivered by Marketing was routing to Sales'
          managers to sign off Marketing's output.
        */
        chart_owner_user_id: stage.chartOwnerOf(before),
        // Step answers too, so a level condition can read what a step recorded.
        payload: answersOf(answersWithNeededBy(before), before.stepFormData),
      },
      actor,
      authorization,
    );

    // Every level skipped by its condition: the case is on record, the work moves on.
    if (approvalCase.status !== 'pending') {
      await this.transactions.execute((prisma) =>
        prisma.approvalCase.update({
          where: { id: approvalCase.id },
          data: { requestId: id },
        }),
      );
      return this.acceptWithoutCheck(
        before,
        actor,
        completed,
        stage,
        'all_levels_skipped',
      );
    }

    const routed = await this.transactions.execute(async (prisma) => {
      await prisma.approvalCase.update({
        where: { id: approvalCase.id },
        data: { requestId: id },
      });

      // Leaving a step: handed on or parked while the case was opening, that
      // stands, and the case just opened is void.
      if (
        stage.name === 'step' &&
        !(await this.stillAsRead(prisma, before, actor))
      ) {
        await this.approvals.closeOpenCases(prisma, id, 'voided', actor);
        return null;
      }

      const updated = await prisma.request.update({
        where: { id },
        data: { status: 'pending_approval', updatedBy: actor.userId },
      });

      // Waiting on a step's exit approval is the approver's time, not the team's.
      if (stage.name === 'step') await this.sla.pause(prisma, id);

      await this.recordEvent(prisma, {
        requestId: id,
        type: 'request.routed',
        actor,
        fromStatus: before.status,
        toStatus: 'pending_approval',
        data: {
          caseId: approvalCase.id,
          steps: approvalCase.steps.length,
          stage: stage.name,
        },
      });

      return updated;
    });
    if (!routed) throw changedMeanwhile('status');
    return routed;
  }

  /**
   * Nothing to check at this stage (no ladder, or every level skipped): the
   * pre-work and step stages hand on; after the work, the result is accepted.
   */
  private async acceptWithoutCheck(
    before: RequestWithType,
    actor: Principal,
    completed: { id: string },
    stage: ApprovalStage,
    reason: 'no_approval_matrix' | 'all_levels_skipped' = 'no_approval_matrix',
  ) {
    const id = completed.id;
    // Nothing to check at this stage. The pre-work stage simply hands the
    // ticket on, which is what every type without a `:pre` matrix does —
    // that is, all of them until somebody publishes one.
    if (!stage.recordsAcceptance) return completed;

    // No matrix: nobody approves, so the status stays `completed` for the
    // requester to close. A skipped ladder has a case on record, so it reads `approved`.
    const toStatus = reason === 'no_approval_matrix' ? 'completed' : 'approved';

    const accepted = await this.transactions.execute(async (prisma) => {
      const updated =
        toStatus === 'approved'
          ? await prisma.request.update({
              where: { id },
              data: { status: 'approved', updatedBy: actor.userId },
            })
          : completed;

      await this.recordEvent(prisma, {
        requestId: id,
        // No approver was involved — the type has no matrix, so accepting
        // the delivered result is the system's own step, not a person's.
        // `close` from `completed` requires this event.
        type: 'request.accepted',
        actor,
        fromStatus: 'completed',
        toStatus,
        data: { reason },
      });

      await this.sla.stop(prisma, id, 'met');

      return updated;
    });

    // §11.8 — after the commit. Same event an approver's final sign-off
    // emits, so a consumer waiting on the outcome need not know that this
    // type has no matrix.
    await this.domainEvents.emit({
      name: DOMAIN_EVENTS.requestApproved,
      payload: {
        company_id: before.companyId,
        request_id: id,
        request_no: before.requestNo,
        type_code: before.typeCode,
        requester_id: before.requesterId,
      },
    });

    return accepted;
  }

  /**
   * The gate every requester write shares (form and files): the request exists, is
   * visible to this caller, is theirs, and is a draft, returned, live
   * (`REQUESTER_LIVE_EDIT`) or waiting for an approver to judge what they asked for.
   */
  async requireEditableOwn(id: string, actor: Principal, action: string) {
    return this.assertEditableOwn(await this.require(id, actor), actor, action);
  }

  private async assertEditableOwn(
    found: RequestWithType,
    actor: Principal,
    action: string,
  ): Promise<RequestWithType> {
    const judged = (await this.pendingRoundOf(found))?.judged;
    if (judged?.side !== 'requester') {
      const flowV2 = await this.flowV2Of(found);
      if (flowV2)
        return this.requireRequesterStepHolder(found, flowV2, actor, action);

      if (
        !['draft', 'returned', ...REQUESTER_LIVE_EDIT].includes(found.status)
      ) {
        throw new AppError(
          'REQ_STATE_INVALID',
          `${action}ไม่ได้ระหว่างตรวจผลงานหรือหลังงานเสร็จ`,
          [{ field: 'status', reason: found.status }],
        );
      }
    }

    if (found.requesterId !== actor.userId) {
      throw new AppError('FORBIDDEN', `${action}ได้เฉพาะคำขอของตนเอง`);
    }

    return found;
  }

  /** v2: files belong to whichever requester step is current, held by its holder. */
  private requireRequesterStepHolder(
    found: RequestWithType,
    flow: Flow,
    actor: Principal,
    action: string,
  ): RequestWithType {
    const step = found.currentStepCode
      ? stepOf(flow, found.currentStepCode)
      : null;
    if (!step || roleOf(scopeOf(step)) !== 'requester') {
      throw new AppError(
        'REQ_STATE_INVALID',
        `${action}ได้เฉพาะขั้นที่ผู้ขอเป็นผู้ดำเนินการ`,
        [{ field: 'status', reason: found.status }],
      );
    }
    if ((found.stepHolderUserId ?? found.requesterId) !== actor.userId) {
      throw new AppError('FORBIDDEN', `${action}ได้เฉพาะผู้ถือขั้นนี้`);
    }
    return found;
  }

  /** The request's own form, reference and documents hold everything its type requires. */
  private async assertFormSubmittable(request: RequestWithType): Promise<void> {
    assertSubmittable({
      formSchema: request.requestType.formSchema,
      requiredDocs: request.requestType.requiredDocs,
      formData: request.formData as Record<string, unknown>,
      refRequired: request.requestType.refRequired,
      refId: request.refId,
      neededByDate: neededByOf(request),
      attachmentCodes: request.attachments
        .filter((attachment) => !attachment.deletedAt)
        .map((attachment) => attachment.docCode ?? ''),
    });
    await this.optionSources?.assertValid(
      request.companyId,
      request.requestType.formSchema,
      request.formData,
    );
  }

  /** Document codes a file may be filed under: the type's, plus a v2 step's own. */
  async attachableDocs(found: RequestWithType): Promise<unknown[]> {
    const typeDocs = Array.isArray(found.requestType.requiredDocs)
      ? found.requestType.requiredDocs
      : [];
    const flowV2 = await this.flowV2Of(found);
    // While an approval waits, the documents are those of the step it judges.
    const code =
      (await this.pendingRoundOf(found))?.judged.stepCode ??
      found.currentStepCode;
    if (!flowV2 || !code) return typeDocs;
    return [...typeDocs, ...(stepOf(flowV2, code).requiredDocs ?? [])];
  }

  /**
   * REQ-02/03 + SUP-01 — the submit.
   *
   * Everything below happens in **one transaction** on purpose: a request that
   * holds a number but no clock never escalates, and that failure is invisible
   * in a system whose job is making sure nothing is silently stuck.
   *
   * **No approval chain is resolved here any more.** Approval is a check on
   * finished work, so it is `complete` that opens a case. What submit needs
   * instead is a *receiver* — the person this ticket is being handed to — and
   * that is what it refuses without.
   */
  // `authorization` is kept in the signature although submit no longer calls
  // another service: `createForIntegration` submits on someone's behalf and
  // passes its own token through, and dropping the parameter would move that
  // decision into every caller.
  async submit(
    id: string,
    actor: Principal,
    authorization: string,
    options: Parameters<RequestsService['submitAction']>[3] = {},
  ) {
    return this.announcingHandOver(id, actor, 'submit', () =>
      this.submitAction(id, actor, authorization, options),
    );
  }

  /** Public only so `submit` can name its options type; call `submit`. */
  async submitAction(
    id: string,
    actor: Principal,
    authorization: string,
    /**
     * `forRequester` — a machine submitting on the named requester's behalf
     * (the integration and customer-channel paths, which create the draft
     * themselves just before). Only the owner check is skipped; every rule of
     * the submit still applies. Before this existed the integration path
     * failed here every time: a service account is never the requester.
     */
    options: {
      forRequester?: boolean;
      /**
       * CD-282 — when the matter actually reached us, if before this submit:
       * AI CARE takes a customer's report and only later opens the case, and
       * the service level counts from the report. `submittedAt` and the SLA
       * clock start then; never in the future, at most 7 days back.
       */
      receivedAt?: Date;
    } = {},
  ) {
    let before = this.withOpenReceiver(await this.require(id, actor));
    const receivedAt = receivedWithin(options.receivedAt);

    // v2: submitting is advancing off the requester's step.
    const flowV2 = await this.flowV2Of(before);
    if (flowV2) {
      return this.advanceV2(
        before,
        flowV2,
        null,
        actor,
        options.forRequester === true,
        receivedAt,
      );
    }

    if (!options.forRequester && before.requesterId !== actor.userId) {
      throw new AppError('FORBIDDEN', 'ยื่นได้เฉพาะคำขอของตนเอง');
    }

    assertTransition(before.status, 'submitted');

    // REQ-03 first: nothing is reserved until the request is actually valid,
    // so a rejected submit leaves no gap in the number sequence.
    await this.assertFormSubmittable(before);

    await this.assertNeededBy(before, before.requestType.formSchema);

    // CD-67 — a case type must carry a severity before its clocks start.
    if (!before.severity) {
      assertSeverityGiven(
        await this.sla.isCaseType(before.companyId, before.typeCode),
        before.severity,
      );
    }

    /**
     * A ticket has to be handed to somebody.
     *
     * Checked before anything is written, for the same reason routing used to
     * be: a request that consumed a number and started its clock but sits in
     * no one's queue is invisible, and invisible is the failure mode this
     * whole system exists to prevent.
     */
    before = await this.backToHolder(before, actor);
    before = await this.withTeamReceiver(before, actor);
    await this.assertReceivable(before);

    // A :pre ladder that cannot resolve must fail here, before the number and clock.
    await this.approvals.assertRoutable({
      subjectType: BEFORE_WORK.subjectOf(before.typeCode),
      requesterId: before.requesterId,
      chartOwnerId: BEFORE_WORK.chartOwnerOf(before),
      companyId: before.companyId,
      authorization,
    });

    const requestNo = await this.requestNoFor(before);
    const typeSnapshot = await this.typeSnapshotFor(before);

    // Running work keeps the flow it was submitted under; a resubmit keeps its pin.
    // A draft raised before a v2 flow was published stays on the fixed lifecycle.
    const latest = before.flowVersionId
      ? null
      : await this.flows.latestFor(before.companyId, before.requestTypeId);
    const flow = latest?.schemaVersion === 1 ? latest : null;

    const submitted = await this.transactions.execute(async (prisma) => {
      const now = receivedAt ?? new Date();

      const updated = await prisma.request.update({
        where: { id },
        data: {
          requestNo,
          status: 'submitted',
          submittedAt: now,
          ...neededByColumn(before),
          ...(flow ? { flowVersionId: flow.id } : {}),
          // §7: running work keeps the rules it started under.
          typeSnapshot,
          ...(before.requestNo ? {} : { slaRules: SLA_RULES }),
          updatedBy: actor.userId,
        },
        include: { requestType: true, attachments: true },
      });

      await this.recordEvent(prisma, {
        requestId: id,
        type: 'request.submitted',
        actor,
        fromStatus: before.status,
        toStatus: 'submitted',
        data: { requestNo },
      });

      // SUP-01: the clock is created paused and runs once somebody accepts it;
      // a resubmit leaves it paused until the work is received again — unless it
      // counts from submit or to a date (`resubmitted`, 28 ธ.ค. 2569).
      if (!before.requestNo) {
        await this.sla.start(prisma, updated, now);
      } else if (followsSlaRules(before)) {
        await this.sla.resubmitted(prisma, updated, now);
      }

      await this.audit.record(
        {
          eventType: 'request.submitted',
          companyId: before.companyId,
          ...auditActor(actor),
          resourceType: 'request',
          resourceId: id,
          before: { status: before.status },
          after: { status: 'submitted', requestNo },
        },
        { prisma },
      );

      return updated;
    });

    // §11.8 — published after the commit, so a subscriber that reads the
    // database sees the state it was told about.
    await this.domainEvents.emit({
      name: before.requestNo
        ? DOMAIN_EVENTS.requestResubmitted
        : DOMAIN_EVENTS.requestSubmitted,
      payload: {
        company_id: before.companyId,
        request_id: id,
        request_no: submitted.requestNo,
        type_code: before.typeCode,
        requester_id: before.requesterId,
      },
    });

    /*
      §7.1's order, for a type that asks for it.

      A type with a published `request:<CODE>:pre` ladder is approved *before*
      its receiver ever sees it — permission to ask. Without one, `submit`
      leaves the request at `submitted` exactly as it always has, which is
      every type that exists today.

      After the number, the snapshot and the clock, all of which happen on
      submit whichever way this branches: REQ-02 issues a number once, and an
      approved pre-work case moves the status without touching it.
    */
    await this.routeForApproval(
      before,
      actor,
      authorization,
      submitted,
      BEFORE_WORK,
    );

    return this.requests.findDetail(id) as Promise<RequestDetail>;
  }

  /**
   * วันที่ต้องการ at a submit (user decision 28 ธ.ค. 2569): there when the form
   * insists on it, and not already over. A resubmit is asked the second only when
   * the date changed since — a request returned past its own day may go back with
   * it, and still counts as late.
   */
  private async assertNeededBy(
    before: RequestWithType,
    formSchema: unknown,
  ): Promise<void> {
    const date = neededByOf(before);
    if (!date) {
      if (!requiresNeededBy(formSchema)) return;
      throw new AppError('REQ_FIELD_MISSING', 'กรอกข้อมูลบังคับไม่ครบ', [
        { field: NEEDED_BY_FIELD, reason: NEEDED_BY_TITLE },
      ]);
    }

    const { slaCoverage } = before.requestType;
    const now = new Date();
    // Not over even at the day's first minute: nothing to look up.
    if (!isPastDay(date, now, slaCoverage, 0)) return;
    const workdayEnd = await this.requests.workdayEndMinuteOf(before.companyId);
    if (!isPastDay(date, now, slaCoverage, workdayEnd)) return;

    const edits = before.requestNo
      ? await this.requests.editsSinceSubmit(before.id)
      : null;
    if (edits && !neededByChangedIn(edits, date)) return;
    throw pastNeededBy();
  }

  /** REQ-02: issued once, at the first submit; a resubmit keeps its number. */
  private async requestNoFor(before: RequestWithType): Promise<string> {
    // Outside the transaction and after every assert — docs/architecture/run-number.md.
    return (
      before.requestNo ??
      (await this.runNumbers.issueUnused(
        {
          companyId: before.companyId,
          docType: 'REQUEST',
          scopeKey: before.typeCode,
          master: { 'M:REQUEST_TYPE': before.typeCode },
          idempotencyKey: `run-number:REQUEST:${before.id}:${before.typeCode}`,
        },
        (code) => this.requests.requestNoTaken(code),
      ))
    );
  }

  /** §7: the rules a request keeps once submitted, whatever later edits do to its type. */
  private async typeSnapshotFor(before: RequestWithType) {
    const subRequestTypes = await this.namedSubRequestTypes(
      before.requestType.subRequestTypes,
    );
    return {
      code: before.requestType.code,
      name: before.requestType.name,
      description: before.requestType.description,
      formSchema: before.requestType.formSchema,
      // The receiver's form is snapshotted for the same reason as the
      // requester's: a type edited mid-flight must not change what
      // finishing this request requires (REQ-01).
      receiverFormSchema: before.requestType.receiverFormSchema,
      requiredDocs: before.requestType.requiredDocs,
      returnReasonCodes: before.requestType.returnReasonCodes,
      approvalPolicy: before.requestType.approvalPolicy,
      slaHours: before.requestType.slaHours,
      // What the type suggested as ทีมผู้รับ at this moment. The request
      // carries its own `receiverOrgUnitId`; keeping the default beside
      // it is what makes "did the requester send this somewhere else?"
      // answerable later, after the type has been edited.
      receiverOrgUnitId: before.requestType.receiverOrgUnitId,
      // Whether a team-only request queued or was auto-assigned at submit.
      receiveMode: before.requestType.receiveMode,
      subRequestTypes,
    };
  }

  // --- REQ-04/05: return and cancel --------------------------------------

  /** REQ-04: bounced back to the requester, with a countable reason. */
  async returnToRequester(id: string, dto: ReturnRequestDto, actor: Principal) {
    return this.announcingHandOver(
      id,
      actor,
      'return',
      () => this.returnToRequesterAction(id, dto, actor),
      dto.note,
    );
  }

  private async returnToRequesterAction(
    id: string,
    dto: ReturnRequestDto,
    actor: Principal,
  ) {
    const before = await this.require(id, actor);

    /*
      Added 3 ก.ย. 2569, and it is a **narrowing**: until now this endpoint
      checked only `request.return` and that the request was in the caller's
      company, so any holder of that permission could send back anybody's
      ticket. Every neighbouring verb — receive, hold, complete, cancel — has
      always asked who you are to this request; this one was missed.

      Found while giving the external API a list of actions it may offer: the
      list is built from these same rules, and advertising `return` to every
      permission holder would have spread the hole to the chatbot.
    */
    this.assertMayAct(before, actor, 'return', 'ตีกลับคำขอ');
    assertNotFlowV2(before);

    const reasonCode = assertKnownReturnReason(
      snapshotOf(before).returnReasonCodes ??
        before.requestType.returnReasonCodes,
      dto.reason_code,
      dto.note,
    );
    assertTransition(before.status, 'returned');

    // Handed on and never accepted: it is still the last real holder's, and comes back to them.
    const unaccepted = awaitsAcceptance(before)
      ? await this.undoneHandOver(before)
      : null;

    const returned = await this.transactions.execute(async (prisma) => {
      const updated = await prisma.request
        .update({
          where: { id, ...heldAsRead(before) },
          data: {
            status: 'returned',
            ...unaccepted?.holder,
            ...NO_HANDOVER,
            holdUntil: null,
            updatedBy: actor.userId,
          },
        })
        .catch((error: unknown) => {
          throw movedMeanwhile(error, 'status');
        });

      const event = await this.recordEvent(prisma, {
        requestId: id,
        type: 'request.returned',
        actor,
        fromStatus: before.status,
        toStatus: 'returned',
        data: {
          reasonCode,
          note: dto.note ?? null,
        },
      });

      if (before.status === 'pending_approval') {
        await this.approvals.closeOpenCases(prisma, id, 'voided', actor);
      }

      // The coded row is what bounce reports count; a type without a list has
      // nothing to count, and its remark already sits on the event.
      if (reasonCode) {
        await prisma.requestReturnReason.create({
          data: {
            requestId: id,
            eventId: event.id,
            code: reasonCode,
            note: dto.note ?? null,
            createdBy: actor.userId,
          },
        });
      }

      // SUP-01: the clock stops while the ball is in the requester's court —
      // time they spend fixing it is not time the approver kept them waiting.
      await this.sla.pause(prisma, id);

      await this.audit.record(
        {
          eventType: 'request.returned',
          companyId: before.companyId,
          ...auditActor(actor),
          resourceType: 'request',
          resourceId: id,
          before: {
            status: before.status,
            ...(unaccepted ? { assigneeUserId: before.assigneeUserId } : {}),
          },
          after: { status: 'returned', reasonCode, ...unaccepted?.holder },
        },
        { prisma },
      );
      if (unaccepted) {
        await this.moveSubRequests(
          prisma,
          before,
          unaccepted.subs,
          dto.note,
          actor,
        );
      }

      return updated;
    });
    if (unaccepted) await this.announceMovedSubRequests(unaccepted.subs, actor);
    return returned;
  }

  /**
   * REQ-05: cancelled with a reason, never deleted.
   *
   * With sub-requests still open under it, whoever cancels says what becomes of
   * them (user decision 24 ธ.ค. 2569): everything at every level goes with it,
   * or all of it carries on. Refused without an answer — here and not only on
   * the screen, so an integration cannot leave them behind unknowingly.
   */
  async cancel(id: string, dto: CancelRequestDto, actor: Principal) {
    const before = await this.require(id, actor);

    /*
      The requester withdraws their own ask; a group head can withdraw one
      raised into or by their part of the chart. Nobody else — a cancelled
      request is one that will never be done, and that is not a bystander's
      call to make.
    */
    this.assertMayAct(before, actor, 'cancel', 'ยกเลิกคำขอ');
    await this.runGuards('cancel', before);

    // The requester, or anyone senior enough to see it — scope already
    // answered that by letting them load it.
    assertTransition(before.status, 'cancelled');

    const subs = await this.openSubRequestsOf(before);
    if (subs.cancellable.length && !dto.sub_requests) {
      throw new AppError(
        'REQ_SUB_CHOICE_REQUIRED',
        'มีคำขอย่อยที่ยังไม่จบ — เลือกก่อนว่าจะยกเลิกด้วยหรือให้ทำต่อ',
        subs.cancellable.map((sub) => ({
          field: 'sub_requests',
          reason: labelOf(sub),
        })),
      );
    }
    const alongside = dto.sub_requests === 'cancel' ? subs.cancellable : [];
    const subReason = `ยกเลิกตาม ${before.requestNo ?? before.requestType.name}: ${dto.reason}`;

    const { updated, cancelled, moved } = await this.transactions.execute(
      async (prisma) => {
        const updated = await this.writeCancel(
          prisma,
          before,
          dto.reason,
          actor,
        ).catch((error: unknown) => {
          throw movedMeanwhile(error, 'status');
        });

        const cancelled: OpenSubRequest[] = [];
        const moved: OpenSubRequest[] = [];
        for (const sub of alongside) {
          // Finished or handed back while the dialog was open: it stays.
          const gone = await this.writeCancel(
            prisma,
            sub,
            subReason,
            actor,
            id,
          ).then(
            () => true,
            (error: unknown) => {
              if (movedMeanwhile(error) === error) throw error;
              return false;
            },
          );
          (gone ? cancelled : moved).push(sub);
        }
        return { updated, cancelled, moved };
      },
    );

    await this.announceCancel(before, dto.reason, actor, [
      // A draft was never in anyone else's hands.
      ...(before.status === 'draft'
        ? []
        : [before.receiverUserId, before.assigneeUserId]),
    ]);
    for (const sub of cancelled) {
      await this.announceCancel(sub, subReason, actor, [
        sub.requesterId,
        ...(sub.status === 'draft'
          ? []
          : [sub.receiverUserId, sub.assigneeUserId]),
      ]);
    }

    return {
      ...updated,
      sub_requests: {
        cancelled: cancelled.map(labelOf),
        skipped:
          dto.sub_requests === 'cancel'
            ? [
                ...subs.kept,
                ...moved.map((sub) => ({ sub, reason: 'สถานะเปลี่ยนไปแล้ว' })),
              ].map(({ sub, reason }) => ({ request: labelOf(sub), reason }))
            : [],
      },
    };
  }

  /** Everything open under a main request: what goes when it is cancelled, and what stays, with why. */
  private async openSubRequestsOf(main: RequestWithType) {
    const open = await this.requests.findOpenDescendants(main, OPEN_STATUSES);
    const cancellable: OpenSubRequest[] = [];
    const kept: { sub: OpenSubRequest; reason: string }[] = [];

    for (const sub of open) {
      const reason = await this.cancelRefusal(sub);
      if (reason === null) cancellable.push(sub);
      else kept.push({ sub, reason });
    }
    return { cancellable, kept };
  }

  /** One request's cancellation, inside the caller's transaction. */
  private async writeCancel(
    prisma: Prisma.TransactionClient,
    request: CancellableRequest,
    reason: string,
    actor: Principal,
    /** The main request it is cancelled along with. */
    withMainId?: string,
  ) {
    const { id } = request;
    const along = withMainId ? { cancelled_with: withMainId } : {};

    const updated = await prisma.request.update({
      // Still where it was read: somebody may have finished it meanwhile.
      where: { id, status: request.status },
      data: {
        status: 'cancelled',
        cancelledAt: new Date(),
        cancelReason: reason,
        ...NO_HANDOVER,
        holdUntil: null,
        updatedBy: actor.userId,
      },
    });

    await this.recordEvent(prisma, {
      requestId: id,
      type: 'request.cancelled',
      actor,
      fromStatus: request.status,
      toStatus: 'cancelled',
      data: { reason, ...along },
    });

    if (request.status === 'pending_approval') {
      await this.approvals.closeOpenCases(prisma, id, 'cancelled', actor);
    }

    if (request.currentStepCode) {
      await this.flows.leave(
        prisma,
        id,
        request.currentStepCode,
        'cancelled',
        actor,
      );
    }

    await this.sla.stop(prisma, id, 'cancelled');

    await this.audit.record(
      {
        eventType: 'request.cancelled',
        companyId: request.companyId,
        ...auditActor(actor),
        resourceType: 'request',
        resourceId: id,
        before: { status: request.status },
        after: { status: 'cancelled', reason, ...along },
      },
      { prisma },
    );

    return updated;
  }

  /** After the commit, so a subscriber reads the state it was told of (§11.8). */
  private async announceCancel(
    request: CancellableRequest,
    reason: string,
    actor: Principal,
    people: readonly (string | null)[],
  ): Promise<void> {
    if (request.status === 'pending_approval') {
      await this.notifications.approvalWithdrawn(request.id, request.companyId);
    }
    if (people.length) {
      await this.notifications.requestCancelled(
        {
          id: request.id,
          companyId: request.companyId,
          requestNo: request.requestNo,
          typeName: request.requestType.name,
        },
        people,
        {
          userId: actor.userId,
          displayName: actor.displayName || actor.username,
        },
        reason,
      );
    }

    await this.domainEvents.emit({
      name: DOMAIN_EVENTS.requestCancelled,
      payload: {
        company_id: request.companyId,
        request_id: request.id,
        request_no: request.requestNo,
        type_code: request.typeCode,
        requester_id: request.requesterId,
      },
    });
  }

  // --- Configurable flow: steps inside in_progress ------------------------

  /**
   * Moves the work to `to_step`: forward along the exit its answers select
   * (through the step's exit ladder when it has one), or back along a backward exit.
   */
  async advance(
    id: string,
    dto: AdvanceRequestDto,
    actor: Principal,
    authorization: string,
  ) {
    return this.announcingHandOver(id, actor, 'advance', () =>
      this.advanceAction(id, dto, actor, authorization),
    );
  }

  private async advanceAction(
    id: string,
    dto: AdvanceRequestDto,
    actor: Principal,
    authorization: string,
  ) {
    const before = await this.require(id, actor);

    const flowV2 = await this.flowV2Of(before);
    if (flowV2) return this.advanceV2(before, flowV2, dto.to_step, actor);

    this.assertMayAct(before, actor, 'advance', 'ไปขั้นถัดไป');

    if (before.status !== 'in_progress' || !before.flowVersionId) {
      throw new AppError(
        'REQ_STEP_INVALID',
        'คำขอนี้ไม่ได้อยู่ในขั้นตอนที่เดินต่อได้',
      );
    }

    const flow = await this.flows.load(before.flowVersionId);
    const current = stepOf(flow, before.currentStepCode);

    if (backwardOptions(flow, current.code).includes(dto.to_step)) {
      await this.transactions.execute(async (prisma) => {
        await this.assertStepAsRead(prisma, before, actor);
        await this.flows.move(
          prisma,
          before,
          flow,
          current.code,
          dto.to_step,
          'backward',
          actor,
        );
      });
      return this.findOne(id, actor);
    }

    const next = nextForward(
      flow,
      current.code,
      answersOf(answersWithNeededBy(before), before.stepFormData),
    );
    if (!next || next !== dto.to_step) {
      throw new AppError(
        'REQ_STEP_INVALID',
        isLastStep(flow, current.code)
          ? 'ขั้นสุดท้าย — ใช้ "ทำเสร็จแล้ว"'
          : 'ไปขั้นนี้จากขั้นปัจจุบันไม่ได้',
        [{ field: 'to_step', reason: next ?? '' }],
      );
    }

    this.assertStepLeavable(before, flow);

    const stage = stepExit(current.code);
    const needsApproval =
      current.requiresApproval &&
      (await this.approvals.hasPublishedMatrix(
        stage.subjectOf(before.typeCode),
        before.companyId,
        authorization,
      ));

    // A ladder whose every level was skipped leaves the request in progress: move on.
    const routed = needsApproval
      ? await this.routeForApproval(before, actor, authorization, before, stage)
      : null;
    if (routed && 'status' in routed && routed.status === 'pending_approval') {
      return this.findOne(id, actor);
    }

    await this.transactions.execute(async (prisma) => {
      await this.assertStepAsRead(prisma, before, actor);
      await this.flows.move(
        prisma,
        before,
        flow,
        current.code,
        next,
        'forward',
        actor,
      );
    });

    return this.findOne(id, actor);
  }

  /**
   * Leaving a worker's step: still on it, and still held by whom it was read
   * with. Entering the next step may name another person, which would overwrite
   * a hand-over made at the same moment. Holds the row until the move commits.
   */
  private async assertStepAsRead(
    prisma: Prisma.TransactionClient,
    before: RequestWithType,
    actor: Principal,
  ): Promise<void> {
    if (!(await this.stillAsRead(prisma, before, actor))) {
      throw changedMeanwhile('status');
    }
  }

  private async stillAsRead(
    prisma: Prisma.TransactionClient,
    before: RequestWithType,
    actor: Principal,
  ): Promise<boolean> {
    const { count } = await prisma.request.updateMany({
      where: {
        id: before.id,
        companyId: before.companyId,
        ...heldAsRead(before),
        currentStepCode: before.currentStepCode,
      },
      data: { updatedBy: actor.userId },
    });
    return count === 1;
  }

  /** Saves draft answers to the current step's form; nothing is checked until the step is left. */
  async saveStepForm(id: string, dto: StepFormDto, actor: Principal) {
    const before = await this.require(id, actor);
    this.assertMayAct(before, actor, 'advance', 'บันทึกฟอร์มขั้นนี้');

    const pending = await this.pendingRoundOf(before);
    if (
      pending?.judged.side === 'worker' &&
      pending.judged.stepCode &&
      before.flowVersionId
    ) {
      const flow = await this.flows.load(before.flowVersionId);
      const step = stepOf(flow, pending.judged.stepCode);
      return this.saveJudgedStepForm(before, pending, flow, step, dto, actor);
    }

    const flowV2 = await this.flowV2Of(before);
    if (flowV2) return this.saveStepFormV2(before, flowV2, dto, actor);

    if (before.status !== 'in_progress' || !before.currentStepCode) {
      throw new AppError(
        'REQ_STEP_INVALID',
        'คำขอนี้ไม่ได้อยู่ในขั้นตอนที่แก้ฟอร์มได้',
      );
    }

    const stepFormData = asRecord(before.stepFormData);
    const merged = {
      ...stepFormData,
      [before.currentStepCode]: {
        ...asRecord(stepFormData[before.currentStepCode]),
        ...dto.data,
      },
    };

    await this.transactions.execute(async (prisma) => {
      await prisma.request.update({
        where: { id },
        data: {
          stepFormData: merged as Prisma.InputJsonValue,
          updatedBy: actor.userId,
        },
      });
      await this.audit.record(
        {
          eventType: 'request.step_form.saved',
          companyId: before.companyId,
          ...auditActor(actor),
          resourceType: 'request',
          resourceId: id,
          after: { step: before.currentStepCode },
        },
        { prisma },
      );
    });

    return this.findOne(id, actor);
  }

  /**
   * The step an approver is checking, corrected by whoever did it: it must still
   * pass its exit rules, and the check starts over.
   */
  private async saveJudgedStepForm(
    before: RequestWithType,
    pending: PendingRound,
    flow: Flow,
    step: FlowStep,
    dto: StepFormDto,
    actor: Principal,
  ) {
    const stepFormData = asRecord(before.stepFormData);
    const old = asRecord(stepFormData[step.code]);
    const merged = { ...old, ...dto.data };
    const answers =
      flow.schemaVersion === 2
        ? applyComputedFields(step.formSchema, merged)
        : merged;
    const changes = formChanges(step.formSchema, old, answers);
    if (!changes.length) return this.findOne(before.id, actor);
    assertStepExitable(step, answers);

    const edited = {
      ...before,
      stepFormData: {
        ...stepFormData,
        [step.code]: answers,
      } as Prisma.JsonObject,
    };
    const round = await this.planRound(pending, edited);
    const { opened } = await this.withRound(round, actor, async (prisma) => {
      await prisma.request
        .update({
          where: { id: before.id, status: before.status },
          data: {
            stepFormData: edited.stepFormData,
            updatedBy: actor.userId,
          },
        })
        .catch((error: unknown) => {
          throw movedMeanwhile(error, 'status');
        });
      await this.recordEdit(prisma, before, actor, 'receiver', {
        fields: changes,
        ...restartOf(round),
      });
    });
    if (round) {
      await this.announceRound(
        round,
        opened,
        actor,
        changes.map((change) => change.title).join(', '),
      );
    }
    return this.findOne(before.id, actor);
  }

  /** The current step's exit rules, against its answers. */
  private assertStepLeavable(request: RequestWithType, flow: Flow): void {
    const step = stepOf(flow, request.currentStepCode);
    assertStepExitable(
      step,
      asRecord(asRecord(request.stepFormData)[step.code]),
    );
  }

  /** `complete` on a flow request finishes only from a last step whose exit rules hold. */
  private assertCurrentStepFinishes(request: RequestWithType, flow: Flow) {
    if (
      !request.currentStepCode ||
      !isLastStep(flow, request.currentStepCode)
    ) {
      throw new AppError(
        'REQ_STEP_INVALID',
        'ยังไม่ถึงขั้นสุดท้าย — ไปขั้นถัดไปก่อน',
        [{ field: 'step', reason: request.currentStepCode ?? '' }],
      );
    }
    this.assertStepLeavable(request, flow);
  }

  // --- Flow v2: steps own the whole path ----------------------------------

  /** The pinned flow when it is v2; null for v1 and the fixed lifecycle. */
  private async flowV2Of(request: RequestWithType): Promise<Flow | null> {
    if (!request.flowVersionId || request.flowVersion?.schemaVersion !== 2) {
      return null;
    }
    return this.flows.load(request.flowVersionId);
  }

  /**
   * v2 `advance`, and `submit` (advancing off a requester step). Forward goes
   * along the exit the answers select once the step's rules hold; the last step
   * closes the request. Backward exits skip the checks.
   */
  private async advanceV2(
    before: RequestWithType,
    flow: Flow,
    toStep: string | null,
    actor: Principal,
    /** Submitting a machine-created draft for its requester (see `submit`). */
    forRequester = false,
    /** CD-282 — when the matter reached us (see `submit`). */
    receivedAt?: Date,
  ): Promise<RequestDetail> {
    if (!ADVANCEABLE_V2.includes(before.status)) {
      throw new AppError('REQ_STEP_INVALID', stuckReasonV2(before.status), [
        { field: 'status', reason: before.status },
      ]);
    }
    if (!(forRequester && before.status === 'draft')) {
      this.assertMayAct(before, actor, 'advance', 'ไปขั้นถัดไป');
    }

    const current = stepOf(flow, before.currentStepCode);
    const backward =
      toStep !== null && backwardOptions(flow, current.code).includes(toStep);
    const next = backward
      ? toStep
      : nextForward(
          flow,
          current.code,
          answersOf(answersWithNeededBy(before), before.stepFormData),
        );

    // A `submitted` step goes forward only by `receive`; `advance` may only send it back.
    if (!backward && before.status === 'submitted') {
      throw new AppError('REQ_STEP_INVALID', stuckReasonV2(before.status), [
        { field: 'to_step', reason: toStep ?? '' },
      ]);
    }
    if (!backward && toStep !== null && toStep !== (next ?? END_STEP)) {
      throw new AppError('REQ_STEP_INVALID', 'ไปขั้นนี้จากขั้นปัจจุบันไม่ได้', [
        { field: 'to_step', reason: next ?? END_STEP },
      ]);
    }
    if (!backward) await this.assertStepDoneV2(before, flow, current);
    await this.runGuards('advance', before, {
      from: current.code,
      to: next ?? END_STEP,
      backward,
    });

    const target = next ? stepOf(flow, next) : null;
    const submitting =
      target !== null && isSubmitMove(before.status, scopeOf(target));
    if (submitting && scopeOf(target) === 'submitted') {
      before = await this.withTeamReceiver(
        this.withOpenReceiver(before),
        actor,
      );
      await this.assertReceivable(before);
    }
    if (submitting) {
      await this.assertNeededBy(before, firstStep(flow).formSchema);
    }
    // CD-67 — a case type must carry a severity before its clocks start.
    if (submitting && !before.severity) {
      assertSeverityGiven(
        await this.sla.isCaseType(before.companyId, before.typeCode),
        before.severity,
      );
    }
    const requestNo = submitting ? await this.requestNoFor(before) : null;
    const typeSnapshot =
      submitting && !before.requestNo
        ? await this.typeSnapshotFor(before)
        : null;

    const opened = await this.transactions.execute(async (prisma) => {
      let request: V2Request = before;

      // `approved` too: the system closes an unanswered last step (`closeUnanswered`).
      if (MOVED_BY_OTHERS.includes(before.status) || !target) {
        await this.assertStepAsRead(prisma, before, actor);
      }
      if (requestNo) {
        request = await this.recordSubmitV2(
          prisma,
          before,
          requestNo,
          typeSnapshot,
          actor,
          receivedAt,
        );
      }

      if (!target) {
        await this.flows.finishV2(prisma, request, current, actor);
        await this.sla.stop(prisma, before.id, 'met');
        // The fixed lifecycle's close writes both; a v2 close wrote neither, so
        // the timeline ended on "จบขั้น" and the audit log never saw it close.
        await this.recordEvent(prisma, {
          requestId: before.id,
          type: 'request.closed',
          actor,
          fromStatus: before.status,
          toStatus: 'closed',
        });
        await this.audit.record(
          {
            eventType: 'request.closed',
            companyId: before.companyId,
            ...auditActor(actor),
            resourceType: 'request',
            resourceId: before.id,
            before: { status: before.status },
            after: { status: 'closed' },
          },
          { prisma },
        );
        return null;
      }

      const approval = await this.flows.moveV2(
        prisma,
        request,
        flow,
        current.code,
        target.code,
        backward ? 'backward' : 'forward',
        actor,
      );
      // D7: a v2 clock runs through every step once work has reached a worker.
      if (scopeOf(target) === 'in_progress') {
        await this.sla.resume(prisma, before.id);
      } else if (followsSlaRules(before)) {
        await this.sla.landedOn(prisma, before.id, scopeOf(target));
      }
      return approval;
    });

    if (requestNo) await this.emitSubmitted(before, requestNo);
    await this.flows.announceV2(before.id, before);
    if (opened) await this.approvals.openStepCaseV2(before.id, actor);
    if (!target) await this.announceProgress(before.id, 'closed', actor);

    return this.findOne(before.id, actor);
  }

  /** What leaving `step` requires: its form and documents, or a worker step's checklist. */
  private async assertStepDoneV2(
    request: RequestWithType,
    flow: Flow,
    step: FlowStep,
  ): Promise<void> {
    const role = roleOf(scopeOf(step));

    if (role === 'worker') {
      this.assertStepLeavable(request, flow);
      return;
    }
    if (role !== 'requester') return;

    const isFirst = firstStep(flow).code === step.code;
    assertSubmittable({
      formSchema: step.formSchema,
      requiredDocs: step.requiredDocs ?? [],
      // The first step's answers are the request's own `formData`.
      formData: isFirst
        ? (request.formData as Record<string, unknown>)
        : asRecord(asRecord(request.stepFormData)[step.code]),
      ...(isFirst ? { neededByDate: neededByOf(request) } : {}),
      refRequired: isFirst && request.requestType.refRequired,
      refId: request.refId,
      attachmentCodes: request.attachments
        .filter((attachment) => !attachment.deletedAt)
        .map((attachment) => attachment.docCode ?? ''),
    });
    await this.optionSources?.assertValid(
      request.companyId,
      step.formSchema,
      isFirst ? request.formData : asRecord(request.stepFormData)[step.code],
    );
  }

  /** The number, snapshot and clock a submit writes, inside the move's transaction. */
  private async recordSubmitV2(
    prisma: Prisma.TransactionClient,
    before: RequestWithType,
    requestNo: string,
    typeSnapshot: Prisma.InputJsonValue | null,
    actor: Principal,
    receivedAt?: Date,
  ): Promise<V2Request> {
    const now = receivedAt ?? new Date();
    const updated = await prisma.request.update({
      where: { id: before.id },
      data: {
        requestNo,
        submittedAt: now,
        ...neededByColumn(before),
        ...(typeSnapshot ? { typeSnapshot } : {}),
        ...(before.requestNo ? {} : { slaRules: SLA_RULES }),
        updatedBy: actor.userId,
      },
      include: { requestType: true },
    });

    await this.recordEvent(prisma, {
      requestId: before.id,
      type: 'request.submitted',
      actor,
      fromStatus: before.status,
      data: { requestNo },
    });
    // SUP-01: created paused; the first worker step starts it.
    if (!before.requestNo) await this.sla.start(prisma, updated, now);
    else if (followsSlaRules(before)) {
      await this.sla.resubmitted(prisma, updated, now);
    }

    await this.audit.record(
      {
        eventType: 'request.submitted',
        companyId: before.companyId,
        ...auditActor(actor),
        resourceType: 'request',
        resourceId: before.id,
        before: { status: before.status },
        after: { requestNo },
      },
      { prisma },
    );
    return updated;
  }

  private async emitSubmitted(before: RequestWithType, requestNo: string) {
    await this.domainEvents.emit({
      name: before.requestNo
        ? DOMAIN_EVENTS.requestResubmitted
        : DOMAIN_EVENTS.requestSubmitted,
      payload: {
        company_id: before.companyId,
        request_id: before.id,
        request_no: requestNo,
        type_code: before.typeCode,
        requester_id: before.requesterId,
      },
    });
  }

  /** v2 `receive`: the receiver takes a `submitted` step and the work moves on. */
  private async receiveV2(
    before: RequestWithType,
    flow: Flow,
    actor: Principal,
  ) {
    if (before.status !== 'submitted') {
      throw new AppError('REQ_STATE_INVALID', 'คำขอนี้ไม่ได้รอรับเรื่อง', [
        { field: 'status', reason: before.status },
      ]);
    }
    const current = stepOf(flow, before.currentStepCode);
    const next = nextForward(
      flow,
      current.code,
      answersOf(answersWithNeededBy(before), before.stepFormData),
    );
    if (!next) {
      throw new AppError('REQ_STEP_INVALID', 'ขั้นนี้ไม่มีขั้นถัดไป');
    }

    const opened = await this.transactions.execute(async (prisma) => {
      // A head moving it to somebody else at this moment wins, as without a flow.
      await this.assertStepAsRead(prisma, before, actor);
      // Whoever accepts is responsible until they hand it on.
      const request = { ...before, assigneeUserId: actor.userId };
      await this.recordEvent(prisma, {
        requestId: before.id,
        type: 'RECEIVED',
        actor,
        fromStatus: before.status,
      });
      const approval = await this.flows.moveV2(
        prisma,
        request,
        flow,
        current.code,
        next,
        'forward',
        actor,
      );
      await this.sla.resume(prisma, before.id);
      // CD-67 — accepting is the receiving side's first response.
      await this.sla.markResponded(before.id, new Date(), prisma);
      await this.audit.record(
        {
          eventType: 'request.received',
          companyId: before.companyId,
          ...auditActor(actor),
          resourceType: 'request',
          resourceId: before.id,
          before: { status: before.status, step: current.code },
          after: { step: next, assigneeUserId: request.assigneeUserId },
        },
        { prisma },
      );
      return approval;
    });

    await this.flows.announceV2(before.id, before);
    if (opened) await this.approvals.openStepCaseV2(before.id, actor);
    return this.require(before.id, actor);
  }

  /** v2 hand-on: the holder of any step but an approval passes it to someone else. */
  private async handOnV2(
    before: RequestWithType,
    dto: AssignRequestDto,
    actor: Principal,
    team: Awaited<ReturnType<RequestsService['teamForAssign']>>,
    subs: SubRequestMove,
  ) {
    if (before.status === 'pending_approval') {
      throw new AppError(
        'REQ_STEP_INVALID',
        'ขั้นอนุมัติมอบต่อด้วยการมอบอำนาจอนุมัติ',
      );
    }
    // A requester step has its own stand-in column; the rest is the one holder.
    const requesterStep = REQUESTER_STEP_STATUSES.includes(before.status);
    const from = requesterStep
      ? before.stepHolderUserId
      : holderUserIdOf(before);
    const handOver = requesterStep
      ? {}
      : handOverTo(before, dto.assignee_user_id, actor);
    const holder = requesterStep
      ? { stepHolderUserId: dto.assignee_user_id }
      : {
          ...holderColumnsFor(before.status, dto.assignee_user_id),
          ...handOver,
          ...team?.data,
        };
    const held = requesterStep
      ? { stepHolderUserId: before.stepHolderUserId }
      : holderColumnsOf(before);

    const handedOn = await this.transactions.execute(async (prisma) => {
      const updated = await prisma.request
        .update({
          where: { id: before.id, ...held, ...heldAsRead(before) },
          data: { ...holder, updatedBy: actor.userId },
        })
        .catch((error: unknown) => {
          throw movedMeanwhile(error);
        });
      if (before.status === 'in_progress') {
        await this.sla.resume(prisma, before.id);
      }
      // CD-67 — handing on the receiving side's step counts as responding.
      if (
        (before.status === 'submitted' || before.status === 'in_progress') &&
        respondsByHandOver(before)
      ) {
        await this.sla.markResponded(before.id, new Date(), prisma);
      }
      if (!requesterStep && followsSlaRules(before)) {
        await this.sla.handedOver(prisma, before.id);
      }
      await this.recordEvent(prisma, {
        requestId: before.id,
        type: from ? 'HANDOVER' : 'ASSIGNED',
        actor,
        data: {
          from,
          to: dto.assignee_user_id,
          step: before.currentStepCode,
          note: dto.note ?? null,
          ...team?.log,
        },
      });
      await this.audit.record(
        {
          eventType: 'request.assigned',
          companyId: before.companyId,
          ...auditActor(actor),
          resourceType: 'request',
          resourceId: before.id,
          before: { ...held, ...team?.before },
          after: { ...held, ...holder },
        },
        { prisma },
      );
      await this.moveSubRequests(
        prisma,
        before,
        subs,
        dto.note,
        actor,
        handOver.handoverAt,
      );
      return updated;
    });
    await this.announceMovedSubRequests(subs, actor);
    return handedOn;
  }

  /** v2: the first step's answers are `formData`; later steps keep theirs per step. */
  private async saveStepFormV2(
    before: RequestWithType,
    flow: Flow,
    dto: StepFormDto,
    actor: Principal,
  ) {
    // A `submitted` step has no form; it is advanceable only to be sent back.
    if (
      !ADVANCEABLE_V2.includes(before.status) ||
      before.status === 'submitted' ||
      !before.currentStepCode
    ) {
      throw new AppError(
        'REQ_STEP_INVALID',
        'คำขอนี้ไม่ได้อยู่ในขั้นตอนที่แก้ฟอร์มได้',
      );
    }
    const code = before.currentStepCode;
    const schema = stepOf(flow, code).formSchema;
    const stepFormData = asRecord(before.stepFormData);
    const own =
      firstStep(flow).code === code
        ? neededByEdit(before, undefined, dto.data)
        : null;
    // CD-80 — computed fields are the system's, never the caller's.
    const data: Prisma.RequestUpdateInput = own
      ? {
          formData: applyComputedFields(
            schema,
            own.form ?? {},
          ) as Prisma.InputJsonValue,
          ...(own.change ? { neededByDate: own.change.neededByDate } : {}),
        }
      : {
          stepFormData: {
            ...stepFormData,
            [code]: applyComputedFields(schema, {
              ...asRecord(stepFormData[code]),
              ...dto.data,
            }),
          } as Prisma.InputJsonValue,
        };

    await this.transactions.execute(async (prisma) => {
      await prisma.request.update({
        where: { id: before.id },
        data: { ...data, updatedBy: actor.userId },
      });
      await this.audit.record(
        {
          eventType: 'request.step_form.saved',
          companyId: before.companyId,
          ...auditActor(actor),
          resourceType: 'request',
          resourceId: before.id,
          after: { step: code },
        },
        { prisma },
      );
      if (own?.change) {
        await this.recordNeededByEdit(prisma, before, actor, [
          own.change.field,
        ]);
      }
    });

    return this.findOne(before.id, actor);
  }

  // --- §7.1 amendment: hold and resume ------------------------------------

  /**
   * Parks work that is waiting on an external factor. Only `in_progress` can
   * be held (§7.1 amendment) — a request awaiting approval is somebody's
   * queue, not an external wait.
   */
  async hold(id: string, dto: HoldRequestDto, actor: Principal) {
    const before = await this.require(id, actor);

    this.assertMayAct(before, actor, 'hold', 'พักงาน');

    assertTransition(before.status, 'on_hold');
    const holdUntil = followUpDate(dto.follow_up_date);

    const held = await this.transactions.execute(async (prisma) => {
      const updated = await prisma.request
        .update({
          where: { id, ...heldAsRead(before) },
          data: { status: 'on_hold', holdUntil, updatedBy: actor.userId },
        })
        .catch((error: unknown) => {
          throw movedMeanwhile(error, 'status');
        });

      await this.recordEvent(prisma, {
        requestId: id,
        type: 'request.held',
        actor,
        fromStatus: before.status,
        toStatus: 'on_hold',
        data: { reason: dto.reason, follow_up_date: dto.follow_up_date },
      });

      // SUP-01: the wait is on an external factor, not the receiving team —
      // same reasoning as the pause on return.
      await this.sla.pause(prisma, id);

      await this.audit.record(
        {
          eventType: 'request.held',
          companyId: before.companyId,
          ...auditActor(actor),
          resourceType: 'request',
          resourceId: id,
          before: { status: before.status },
          after: {
            status: 'on_hold',
            reason: dto.reason,
            followUpDate: dto.follow_up_date,
          },
        },
        { prisma },
      );

      return updated;
    });
    await this.announceProgress(id, 'held', actor, dto.reason);
    return held;
  }

  /** Resumes held work; the clock owes the same remaining hours as before. */
  async resume(id: string, dto: ResumeRequestDto, actor: Principal) {
    const before = await this.require(id, actor);

    this.assertMayAct(before, actor, 'resume', 'กลับมาดำเนินการ');

    // `submitted → in_progress` is also a legal transition, so the state
    // machine alone would let /resume double as a start button. It only
    // undoes a hold.
    if (before.status !== 'on_hold') {
      throw new AppError(
        'REQ_STATE_INVALID',
        'ไม่สามารถเปลี่ยนสถานะคำขอจากสถานะปัจจุบันได้',
        [{ field: 'status', reason: `${before.status} → in_progress` }],
      );
    }
    assertTransition(before.status, 'in_progress');

    const resumed = await this.transactions.execute(async (prisma) => {
      const updated = await prisma.request
        .update({
          where: { id, ...heldAsRead(before) },
          data: {
            status: 'in_progress',
            holdUntil: null,
            updatedBy: actor.userId,
          },
        })
        .catch((error: unknown) => {
          throw movedMeanwhile(error, 'status');
        });

      await this.recordEvent(prisma, {
        requestId: id,
        type: 'request.resumed',
        actor,
        fromStatus: before.status,
        toStatus: 'in_progress',
        data: { note: dto.note ?? null },
      });

      await this.sla.resume(prisma, id);

      await this.audit.record(
        {
          eventType: 'request.resumed',
          companyId: before.companyId,
          ...auditActor(actor),
          resourceType: 'request',
          resourceId: id,
          before: { status: before.status },
          after: { status: 'in_progress' },
        },
        { prisma },
      );

      return updated;
    });
    await this.announceProgress(id, 'resumed', actor, dto.note);
    return resumed;
  }

  // --- REQ-08: reads ------------------------------------------------------

  async list(actor: Principal, query: ListRequestsQueryDto) {
    const { skip, take } = toSkipTake(query);
    /*
      One delegation lookup per list, rather than none.

      The "อนุมัติ" tab counted only steps naming the caller directly, so a
      person covering for an approver read `0` on a queue they were working
      from `/approvals`. Delegations are resolved now, not at submit (APV-03),
      so the answer cannot come off the cached principal.
    */
    const covering = await this.approvals.coveringFor(actor);
    const where = this.scopedWhere(actor, query, covering);

    const [rows, total] = await Promise.all([
      this.requests.search(where, { skip, take }),
      this.requests.countWhere(where),
    ]);

    const judged = await Promise.all(
      rows.map((row) => this.withSlaFigures(row)),
    );
    return paginated(
      judged.map((row) => this.withAvailableActions(row, actor, covering)),
      query,
      total,
    );
  }

  /**
   * Adds the figures a stopped clock's badge reads: `overrunMs` for a late
   * finish, `paused` (budget, remaining, started) for a clock on hold — not one
   * with a fixed deadline — so neither counts against today. Only `breached` and
   * `paused` rows cost a lookup.
   */
  private async withSlaFigures<
    T extends ClockSubject & {
      slaClock: {
        state: string;
        accumulatedMs: number;
        startedAt: Date;
        pausedAt: Date | null;
        dueAt: Date;
        dueFixed: boolean | null;
      } | null;
    },
  >(row: T): Promise<T> {
    if (!row.slaClock) return row;
    const [overrunMs, paused] = await Promise.all([
      this.sla.overrunMs(row, row.slaClock),
      this.sla.pausedBudget(row, row.slaClock),
    ]);
    return { ...row, slaClock: { ...row.slaClock, overrunMs, paused } };
  }

  /**
   * What this caller may do with this row, as the list renders it.
   *
   * `availableActions` is the same table `assertMayAct` consults, so a button
   * the list offers is a button the handler behind it will honour. Deriving the
   * list on the frontend instead was how `งานทั้งหมด` ended up read-only: with
   * no trustworthy answer available, offering nothing was the only safe choice.
   *
   * Computed per row rather than queried — it is a pure function of fields the
   * list already loaded, so this adds no round trips.
   */
  private withAvailableActions(
    row: RequestListRow,
    actor: Principal,
    covering: readonly string[],
  ): RequestListRow & { available_actions: string[] } {
    return {
      ...row,
      available_actions: this.actionNamesFor(row, actor, covering),
    };
  }

  /** The detail screen's read: `findOne` plus the buttons, from the same table as the list. */
  async detailFor(id: string, actor: Principal) {
    const found = await this.withSlaFigures(await this.findOne(id, actor));
    const covering = await this.approvals.coveringFor(actor);

    return {
      ...found,
      available_actions: this.actionNamesFor(found, actor, covering),
      flow_moves: await this.flowMovesOf(found),
      edit_rules: await this.editRulesFor(found, actor),
    };
  }

  /** What the detail screen's edit button and modal need, from the same rules `update` runs. */
  private async editRulesFor(found: RequestWithType, actor: Principal) {
    const canEdit = await this.assertEditableOwn(found, actor, 'แก้ไข').then(
      () => true,
      (error: unknown) => {
        if (error instanceof AppError) return false;
        throw error;
      },
    );
    const receiverCanEdit = await this.assertWorkEditable(
      found,
      actor,
      'บันทึกผลงาน',
    ).then(
      () => true,
      (error: unknown) => {
        if (error instanceof AppError) return false;
        throw error;
      },
    );
    const pending = await this.pendingRoundOf(found);
    return {
      requester_can_edit: canEdit,
      receiver_can_edit: receiverCanEdit,
      /** The step whose form the waiting approver is checking, while it is the worker's. */
      judged_step_code:
        pending?.judged.side === 'worker' ? pending.judged.stepCode : null,
      /** Somebody already approved: an edit now sends it back to the first level. */
      edit_restarts_approval:
        pending !== null &&
        (canEdit || receiverCanEdit) &&
        (await this.approvals.editRestarts(
          found,
          pending.open,
          answersOf(answersWithNeededBy(found), found.stepFormData),
        )),
      locked_fields:
        canEdit && (pending || REQUESTER_LIVE_EDIT.includes(found.status))
          ? await this.lockedFieldsFor(found)
          : {},
    };
  }

  /**
   * The other side has seen the edits made so far: clears the "edited after you
   * received it" banner. Requester edits are acknowledged by the team, and back.
   */
  async acknowledgeEdits(id: string, actor: Principal) {
    const found = await this.require(id, actor);
    const side: EditSide | null =
      actor.userId === found.requesterId
        ? 'requester'
        : holderUserIdOf(found) === actor.userId
          ? 'receiver'
          : null;
    if (!side) {
      throw new AppError('FORBIDDEN', 'รับทราบได้เฉพาะผู้ขอหรือผู้รับงาน');
    }

    await this.transactions.execute(async (prisma) => {
      await this.recordEvent(prisma, {
        requestId: found.id,
        type: 'request.edit_acknowledged',
        actor,
        data: { side },
      });
      await this.audit.record(
        {
          eventType: 'request.edit_acknowledged',
          companyId: found.companyId,
          ...auditActor(actor),
          resourceType: 'request',
          resourceId: found.id,
          after: { side },
        },
        { prisma },
      );
    });
    return { acknowledged: true, side };
  }

  /** Where `advance` may go from here, so the screen and the external API can label it. */
  async flowMovesOf(request: RequestWithType) {
    if (!request.flowVersionId || !request.currentStepCode) return null;

    const flow = await this.flows.load(request.flowVersionId);
    const step = stepOf(flow, request.currentStepCode);
    const scope = flow.schemaVersion === 2 ? scopeOf(step) : null;
    return {
      schema_version: flow.schemaVersion ?? 1,
      // v2: the status this step sits under and who acts on it (null while awaiting approval).
      scope,
      holder_user_id: scope ? holderOf(scope, request) : null,
      current: request.currentStepCode,
      forward: nextForward(
        flow,
        request.currentStepCode,
        answersOf(answersWithNeededBy(request), request.stepFormData),
      ),
      backward: backwardOptions(flow, request.currentStepCode),
      is_last: isLastStep(flow, request.currentStepCode),
      requires_approval: stepOf(flow, request.currentStepCode).requiresApproval,
      checklist: await this.namedSubRequestTypes(
        stepOf(flow, request.currentStepCode).subRequestTypes,
      ),
    };
  }

  private actionNamesFor(
    row: ActionableRequest & CaseCarrier,
    actor: Principal,
    covering: readonly string[],
  ): string[] {
    const step = currentStepOf(row);

    /*
      The same test `authorise` runs, including the delegation and the
      pre-`candidateUserIds` fallback. A narrower one here would put an
      อนุมัติ button on a row that answers `APV_NOT_YOUR_TURN`, and a wider
      one would hide a decision somebody actually owes.
    */
    const deciders = [actor.userId, ...covering];

    const isDecider =
      step !== null &&
      step.status === 'pending' &&
      (step.candidateUserIds.length
        ? step.candidateUserIds.some((id) => deciders.includes(id))
        : step.approverUserId !== null &&
          deciders.includes(step.approverUserId));

    return availableActions(row, actor, isDecider).map((spec) => spec.action);
  }

  async findOne(id: string, actor: Principal): Promise<RequestDetail> {
    const found = await this.requests.findDetail(id);

    // SCOPE-03: outside scope answers 404, never 403 — existence is not
    // disclosed across a boundary.
    if (!found || !(await this.visibleTo(found, actor))) {
      throw new AppError('NOT_FOUND', 'ไม่พบคำขอที่ระบุ');
    }

    return found;
  }

  async events(id: string, actor: Principal) {
    const found = await this.findOne(id, actor);
    return found.events;
  }

  // --- H2.2: comments -----------------------------------------------------

  /**
   * Leaves a note on a request.
   *
   * Gated on being able to *see* the request, not on a separate permission:
   * the people who can open a request are exactly the people with something to
   * say about it, and a second rule would have to be kept in step with the
   * first for no benefit.
   *
   * `findOne` is what enforces that, and it answers 404 rather than 403 for a
   * request outside the caller's reach (SCOPE-03) — so commenting cannot be
   * used to discover that one exists.
   */
  async addComment(id: string, dto: AddCommentDto, actor: Principal) {
    const found = await this.findOne(id, actor);
    const { status } = found;

    // A finished request takes no more comments (user decision 14 ธ.ค. 2569); `ACTIONS` offers `comment` on live statuses only.
    if (TERMINAL_STATUSES.includes(status)) {
      throw new AppError(
        'REQ_STATE_INVALID',
        'คำขอนี้จบแล้ว แสดงความเห็นเพิ่มไม่ได้',
        [{ field: 'status', reason: status }],
      );
    }

    const comment = await this.comments.create({
      data: { requestId: id, authorId: actor.userId, body: dto.body },
      include: { author: { select: { displayName: true, employeeId: true } } },
    });

    // CD-67 — a reply from anyone but the requester is a response on a case.
    if ((found as { requesterId: string }).requesterId !== actor.userId) {
      await this.sla.markResponded(id);
    }
    await this.announceProgress(id, 'commented', actor, dto.body);
    return comment;
  }

  // --- H2.2: the request tree ----------------------------------------------

  /**
   * This request, everything spawned under it, and the one above it.
   *
   * One query for the subtree — `ancestorIds` holds the whole lineage, so
   * "everything under this" is an index lookup rather than a walk. The parent
   * comes back separately and shallowly: a child shows *who it came from*, not
   * that parent's own contents, which belong to whoever is working on it.
   *
   * Visibility is the request's own: somebody who can open this request can see
   * what was raised from it. That is the point of the panel — a chain nobody
   * can follow is a chain that gets worked on twice.
   */
  async tree(id: string, actor: Principal) {
    const found = await this.findOne(id, actor);

    const [descendants, parent] = await Promise.all([
      this.requests.findMany({
        where: { ancestorIds: { has: id } },
        select: REQUEST_TREE_SELECT,
        orderBy: { createdAt: 'asc' },
      }),
      found.parentRequestId
        ? this.requests.findUnique({
            where: { id: found.parentRequestId },
            select: { id: true, requestNo: true, typeCode: true, status: true },
          })
        : null,
    ]);

    return { parent, descendants };
  }

  // --- internals ----------------------------------------------------------

  /**
   * The one filter behind every list, single read and count (SCOPE-02).
   *
   * No longer private, so the external summary endpoint can count the rows this
   * builds rather than describe them a second time. That is the only reason to
   * call it: a caller that composes its own `where` is how a total and the page
   * beneath it start disagreeing, which is the defect SCOPE-02 names.
   */
  scopedWhere(
    actor: Principal,
    // Partial because `visibleTo` reuses this with no filters at all — the
    // visibility half is what it needs, not the search box.
    query: Partial<ListRequestsQueryDto>,
    /** Delegators this caller covers for, from `approvals.coveringFor`. */
    covering: readonly string[] = [],
  ): Prisma.RequestWhereInput {
    /*
      One filter layer for every list, single read and count (SCOPE-02). The
      scope levels it used to read are gone; `visibleRequestsWhere` decides
      from involvement and from the groups this person leads, and still pins
      the company on every branch (SCOPE-03).

      `view` no longer needs to widen it. It used to OR an extra predicate on
      because scope `own` could not see a ticket handed to you or a case you
      approve; those are part of the base rule now, so the views below only
      narrow.
    */
    const subject = accessSubject(actor, covering);

    const scoped = visibleRequestsWhere(subject) as Prisma.RequestWhereInput;

    /*
      Composed with `AND` rather than merged into one object.

      Three of these contribute an `OR`, and spreading them into a single
      literal silently dropped all but the last — searching inside the
      "รับเรื่อง" tab quietly became a search across everything, because the
      search box's `OR` overwrote the tab's.
    */
    const narrowing: Prisma.RequestWhereInput[] = [];

    if (query.view === 'involved') {
      narrowing.push(involvedRequestsWhere(subject));
    }

    if (query.view === 'created') {
      narrowing.push({ requesterId: actor.userId });
    }

    /*
      `incoming` is "handed to me", not "handed to me and not finished yet".

      It used to AND `status in CARRIER_QUEUE_STATUSES`, which made the tab a
      filter on the *status of the work* rather than on what the caller may
      reach. A receiver whose tickets had all been closed saw `รับเรื่อง · 0`
      beside `สร้าง · 3` and read it as data loss — reported as a defect on
      4 ก.ย. 2569, with `uat.chavisat`'s three `MK-01` tickets all sitting at
      `closed`/`cancelled`.

      Every tab narrows by *access* now; the status box above narrows by
      status, and it is the control that was always meant to do it.
    */
    if (query.view === 'incoming') {
      narrowing.push({
        OR: [
          { receiverUserId: actor.userId },
          { assigneeUserId: actor.userId },
        ],
      });
    }

    if (query.view === 'approver') {
      narrowing.push(inApprovalRouteWhere(subject));
    }

    /*
      The queue the `approver` tab used to be. Kept as its own view rather than
      folded back into that one: the tab lists everything this person's name is
      on, and the badge beside it counts what is actually waiting. Two numbers,
      two questions — the badge is what tells somebody they owe a decision.
    */
    if (query.view === 'awaiting') {
      narrowing.push(awaitingDecisionWhere(subject));
    }

    /*
      17 ธ.ค. 2569 — "รอทีมรับ": waiting in the queue of a team this person is
      in, or heads. The same branch the base rule admits them through, so the
      tab and the rows it opens cannot disagree.
    */
    if (query.view === 'team_pool') {
      narrowing.push({
        OR: teamQueueBranches({
          memberUnitIds: [
            ...(subject.memberUnitIds ?? []),
            ...subject.ledUnitIds,
          ],
        }),
      });
    }

    /*
      `led` — "งานทั้งหมด" — adds nothing at all: the base rule already covers
      involvement, the groups this person leads and the groups granted to
      them, which is exactly what the screen means. Kept as an accepted value
      so existing links do not 422.
    */

    if (query.status) {
      narrowing.push({ status: query.status as RequestStatus });
    }

    /*
      "งานค้าง" — the same set `open_total` counts, so the number on the
      dashboard and the rows under it cannot disagree.

      ANDed like every other filter rather than replacing `status`: asking for
      both an exact status and open-only is a contradiction the caller can
      express, and answering it with nothing is the honest result. The screens
      send one or the other.
    */
    if (isOpenOnlyRequested(query.open)) {
      narrowing.push({ status: { in: [...OPEN_STATUSES] } });
    }

    if (query.type_code) narrowing.push({ typeCode: query.type_code });
    if (query.severity) narrowing.push({ severity: query.severity });

    // REQ-06 / C360 — the 360° page's "คำขอ" tab: everything raised against
    // one entity, still inside the caller's scope.
    if (query.ref_type) narrowing.push({ refType: query.ref_type });
    if (query.ref_id) narrowing.push({ refId: query.ref_id });

    if (query.q) {
      // 14 Dec 2026: the people on it too — requester, receiver, assignee by
      // name, email, username or staff number. Still inside `scoped`.
      const person = personMatchWhere(query.q);
      narrowing.push({
        OR: [
          { requestNo: { contains: query.q, mode: 'insensitive' } },
          { refId: { contains: query.q, mode: 'insensitive' } },
          { requester: { is: person } },
          { receiver: { is: person } },
          { assignee: { is: person } },
        ],
      });
    }

    if (isOverdueRequested(query.overdue)) {
      narrowing.push({ slaClock: { is: overdueClockWhere() } });
    }

    return { AND: [scoped, ...narrowing] };
  }

  private async visibleTo(
    found: RequestDetail,
    actor: Principal,
  ): Promise<boolean> {
    if (found.companyId !== actor.activeCompanyId) return false;
    if (found.requesterId === actor.userId) return true;

    /*
      One question, asked of the one filter. Being an approver on the chain
      (SCOPE-06) used to need a second query as a fallback past the scope
      levels; it is a branch of the base rule now, so a second query would
      only be a second chance to disagree with the first.
    */
    const covering = await this.approvals.coveringFor(actor);

    const match = await this.requests.countWhere({
      AND: [this.scopedWhere(actor, {}, covering), { id: found.id }],
    });

    if (match > 0) return true;

    /*
      Somebody who held this and handed it on may still open it (user decision
      23 ธ.ค. 2569): they lose the work, not the record of it. Read off the
      timeline already loaded, so it opens the request without widening the
      list filter — which stays the one rule for lists and counts.
    */
    return found.events.some(
      (event) =>
        event.moved?.from?.id === actor.userId ||
        // Sent back as "not mine", which clears them off the request.
        (event.type === 'request.returned' && event.actorId === actor.userId),
    );
  }

  /**
   * Whether this person may move this particular ticket.
   *
   * **This is the gate, now that the role is not.** Until 2 ก.ย. 2569 the only
   * thing standing between an employee and somebody else's request was the
   * `request.work` permission, held by one role. Authority over the request
   * menu now follows the org chart and involvement instead — which is only safe
   * if the involvement is actually checked, so it is checked here.
   *
   * `require` above proves the request exists in your company and nothing more.
   * That is deliberately a weaker question: reading is decided by
   * `visibleRequestsWhere`, and acting is decided by this.
   *
   * One helper rather than the same three lines in five places, because five
   * copies of a rule is five chances for one of them to drift.
   */
  private assertMayAct(
    request: RequestWithType,
    actor: Principal,
    /**
     * The action being attempted, named as `ACTIONS` names it.
     *
     * The authority it needs **and** the permission a scope grant must carry to
     * reach it both come from that one table, which the external API's "what
     * can I do with this?" endpoint reads too. Restating either here is how a
     * list of offered choices starts disagreeing with the handler behind
     * them — and by then the caller has already told somebody it would work.
     *
     * `carrier_or_lead` / `requester_or_lead` reach group heads. Scope grants
     * reach those and, since 7 ก.ย. 2569, `carrier` as well — but only when the
     * grant names this action's permission *and* the caller's own roles hold
     * it. Never through the plain `scopedUnitIds`: a grant that only lets a
     * group read another group's work must not let them move it.
     */
    action: RequestAction,
    label: string,
  ): void {
    const spec = specFor(action);

    if (
      hasAuthority(spec.authority, request, actor, false, spec.scopePermission)
    ) {
      return;
    }

    throw new AppError(
      'FORBIDDEN',
      `${label}ได้เฉพาะผู้ที่เกี่ยวข้องกับคำขอนี้`,
    );
  }

  /**
   * Runs an action, then tells whoever the work passed to (never the actor).
   * A failed notice is logged: the action itself has already committed.
   */
  private async announcingHandOver<T>(
    id: string,
    actor: Principal,
    action: HandOverAction,
    work: () => Promise<T>,
    reason?: string | null,
  ): Promise<T> {
    const before = await this.requests.findWithType(id);
    const result = await work();
    try {
      await this.notifications.requestHandedOver(
        id,
        before,
        {
          userId: actor.userId,
          displayName: actor.displayName || actor.username,
        },
        action,
        reason,
      );
    } catch (cause) {
      this.logger.warn(
        `request.handed_over for ${id} not sent: ${cause instanceof Error ? cause.message : String(cause)}`,
      );
    }
    return result;
  }

  /** Tells the other side what just happened. A failed notice is logged: the action has committed. */
  private async announceProgress(
    id: string,
    progress: RequestProgress,
    actor: Principal | null,
    text?: string | null,
  ): Promise<void> {
    try {
      await this.notifications.requestProgress(
        id,
        progress,
        actor && {
          userId: actor.userId,
          displayName: actor.displayName || actor.username,
        },
        text,
      );
    } catch (cause) {
      this.logger.warn(
        `request.${progress}_notice for ${id} not sent: ${cause instanceof Error ? cause.message : String(cause)}`,
      );
    }
  }

  private async require(
    id: string,
    actor: Principal,
  ): Promise<RequestWithType> {
    const found = await this.requests.findWithType(id);

    if (!found || found.companyId !== actor.activeCompanyId) {
      throw new AppError('NOT_FOUND', 'ไม่พบคำขอที่ระบุ');
    }

    return found;
  }

  private async requireType(typeCode: string, companyId: string) {
    const type = await this.types.findFirst({
      where: {
        code: typeCode,
        active: true,
        companies: { some: { companyId, active: true } },
      },
    });

    if (!type) {
      throw new AppError('NOT_FOUND', 'ไม่พบประเภทคำขอที่ระบุ', [
        { field: 'type_code', reason: typeCode },
      ]);
    }

    return type;
  }

  /**
   * REQ-07: one append-only entry per status change, numbered by
   * {@link nextRequestEventSeq} so the order is stable under concurrency.
   */
  private async recordEvent(
    prisma: Prisma.TransactionClient,
    entry: {
      requestId: string;
      type: string;
      actor: Principal;
      fromStatus?: RequestStatus;
      toStatus?: RequestStatus;
      data?: Prisma.InputJsonValue;
    },
  ) {
    const seq = await nextRequestEventSeq(prisma, entry.requestId);

    return prisma.requestEvent.create({
      data: {
        requestId: entry.requestId,
        seq,
        type: entry.type,
        actorId: entry.actor.isServiceAccount ? null : entry.actor.userId,
        actorLabel: entry.actor.displayName || entry.actor.username,
        fromStatus: entry.fromStatus ?? null,
        toStatus: entry.toStatus ?? null,
        data: entry.data,
      },
    });
  }
}

/**
 * The checklist a request runs under: its snapshot once submitted (a snapshot
 * taken before the column existed means none), the live type before that.
 */
function subRequestTypesOf(request: RequestWithType): SubRequestTypeRule[] {
  return asSubRequestTypes(
    request.typeSnapshot
      ? snapshotOf(request).subRequestTypes
      : request.requestType.subRequestTypes,
  );
}

function asSubRequestTypes(value: unknown): SubRequestTypeRule[] {
  // Written only through `SubRequestTypeDto`, so an array has that shape.
  return Array.isArray(value) ? (value as SubRequestTypeRule[]) : [];
}

/** The `typeSnapshot` a running request carries, if it has one yet. */
function snapshotOf(request: RequestWithType): Record<string, unknown> {
  return typeof request.typeSnapshot === 'object' && request.typeSnapshot
    ? (request.typeSnapshot as Record<string, unknown>)
    : {};
}

/**
 * The step an approval case is currently sitting on, or null.
 *
 * `search` loads the newest case with its steps in `stepNo` order, so this is
 * a lookup rather than a query. Returns null for a request with no case at all
 * — eighteen of the forty request types carry no approval step, and those rows
 * must not be treated as though a decision were owed on them.
 */
/**
 * A clock that is late — by either of the two ways a clock can be late.
 *
 * `breachedAt` is written by the SLA sweep, which runs on a 60-second interval
 * and can be switched off entirely (`slaSweepIntervalMs <= 0`, which tests and
 * one-off scripts do). Filtering on it alone meant "เฉพาะเกินกำหนด" answered
 * *nothing is late* in any environment without a sweeper, and missed the first
 * minute of every breach in the ones that have it.
 *
 * The second branch asks the question directly. It is not a replacement for the
 * first: a clock the sweep marked late keeps `breachedAt` while it is parked.
 *
 * Open clocks only (`running`, `paused`), as `slaStatusOf` defines `overdue`: a
 * request that finished late is `late`, counted by the SLA report, not in a
 * queue of work still owed (Phase 3, 14 Dec 2026). `SlaClock` is indexed on
 * `[state, dueAt]`, so both branches are range scans.
 *
 * A fixed deadline (วันที่ต้องการ, 28 ธ.ค. 2569) is late by its date alone: also
 * while paused, and not for a breach before the requester moved the date out.
 * `dueFixed: null` is spelled out because `NOT` skips nulls in SQL.
 */
/** A person whose name, email, username or HR staff number contains `term`. */
export function personMatchWhere(term: string): Prisma.UserWhereInput {
  const contains = { contains: term, mode: 'insensitive' as const };
  return {
    OR: [
      { displayName: contains },
      { email: contains },
      { username: contains },
      { employeeId: contains },
    ],
  };
}

export function overdueClockWhere(): Prisma.SlaClockWhereInput {
  return {
    OR: [
      {
        state: { in: ['running', 'paused'] },
        breachedAt: { not: null },
        OR: [{ dueFixed: null }, { dueFixed: false }],
      },
      { state: 'running', dueAt: { lt: new Date() } },
      { state: 'paused', dueFixed: true, dueAt: { lt: new Date() } },
    ],
  };
}

/**
 * Whether the caller asked for the overdue filter.
 *
 * The web app declares `overdue` as a string and sends `"true"`; the external
 * API declares it as a boolean and sends `true`. Both reach the same `where`,
 * so both have to be understood here — reading only one is how the filter
 * silently did nothing for one of its two callers.
 */
function isOverdueRequested(value: unknown): boolean {
  return value === true || value === 'true';
}

/** Same two representations as `overdue`, for the same two callers. */
function isOpenOnlyRequested(value: unknown): boolean {
  return value === true || value === 'true';
}

/** The slice of a loaded request `currentStepOf` reads — list rows and the detail both carry it. */
interface CaseCarrier {
  approvalCases: {
    currentStep: number;
    steps: {
      stepNo: number;
      status: string;
      candidateUserIds: string[];
      approverUserId: string | null;
    }[];
  }[];
}

function currentStepOf(row: CaseCarrier) {
  const activeCase = row.approvalCases[0];

  if (!activeCase) return null;

  return (
    activeCase.steps.find((step) => step.stepNo === activeCase.currentStep) ??
    null
  );
}

/** v2: the exit of a last step, as the admin screen and `to_step` name it. */
const END_STEP = 'END';

/** Statuses a v2 step holder moves on with `advance`; the rest move by receive or decide. */
const ADVANCEABLE_V2: readonly RequestStatus[] = [
  'draft',
  'submitted',
  'returned',
  'in_progress',
  'approved',
];

function stuckReasonV2(status: RequestStatus): string {
  if (status === 'submitted') return 'ขั้นนี้รอผู้รับเรื่องกด "รับเรื่อง"';
  if (status === 'pending_approval') return 'ขั้นนี้รอผู้อนุมัติตัดสิน';
  return 'คำขอนี้ไม่ได้อยู่ในขั้นตอนที่เดินต่อได้';
}

/** v2 steps another person or the system may move at the same moment. */
const MOVED_BY_OTHERS: readonly RequestStatus[] = ['in_progress', 'approved'];

/** Statuses whose v2 steps the requester, or their stand-in, holds. */
const REQUESTER_STEP_STATUSES: readonly RequestStatus[] = [
  'draft',
  'returned',
  'approved',
];

/**
 * What handing the work to `userId` writes (23 ธ.ค. 2569). They become
 * responsible at once; before anyone has accepted it they are also the receiver,
 * because only the receiver can accept. Once accepted, `receiverUserId` stays as
 * the record of who took it in.
 */
function holderColumnsFor(status: RequestStatus, userId: string) {
  return status === 'submitted'
    ? { receiverUserId: userId, assigneeUserId: userId }
    : { assigneeUserId: userId };
}

/**
 * CD-67 — whether handing the work on answers for the receiving side. Before
 * anyone has accepted it, not since 28 ธ.ค. 2569 (ข้อ 13): only รับเรื่อง does.
 */
function respondsByHandOver(
  request: Pick<RequestWithType, 'status' | 'slaRules'>,
): boolean {
  return request.status !== 'submitted' || !followsSlaRules(request);
}

function holderColumnsOf(
  request: Pick<RequestWithType, 'receiverUserId' | 'assigneeUserId'>,
) {
  return {
    receiverUserId: request.receiverUserId,
    assigneeUserId: request.assigneeUserId,
  };
}

/**
 * What handing work to `userId` writes about its acceptance (user decision 28
 * ธ.ค. 2569). Under way, they press รับเรื่อง first; `handoverFromUserId` stays
 * the last person who really held it when it is moved again before that.
 *
 * Nothing before the first รับเรื่อง, which is the acceptance, and nobody is
 * asked to accept what they took for themselves.
 */
function handOverTo(
  before: RequestWithType,
  userId: string,
  actor: Principal,
): Partial<ReturnType<typeof handOverColumnsOf>> {
  if (!HANDOVER_STATUSES.includes(before.status)) return {};
  if (userId === actor.userId) return NO_HANDOVER;
  return {
    handoverAt: new Date(),
    handoverFromUserId: awaitsAcceptance(before)
      ? before.handoverFromUserId
      : holderUserIdOf(before),
    handoverByUserId: actor.userId,
  };
}

function handOverColumnsOf(
  request: Pick<
    RequestWithType,
    'handoverAt' | 'handoverFromUserId' | 'handoverByUserId'
  >,
) {
  return {
    handoverAt: request.handoverAt,
    handoverFromUserId: request.handoverFromUserId,
    handoverByUserId: request.handoverByUserId,
  };
}

/**
 * The `where` of a move: only if it still stands, and is held, as it was read.
 * `handoverAt` tells one hand-over to a person from the next one to them.
 */
function heldAsRead(
  request: Pick<
    RequestWithType,
    'status' | 'receiverUserId' | 'assigneeUserId' | 'handoverAt'
  >,
) {
  return {
    status: request.status,
    ...holderColumnsOf(request),
    handoverAt: request.handoverAt,
  };
}

/** A conditional move that matched no row: somebody else moved it first. */
function movedMeanwhile(
  error: unknown,
  field: ChangedField = 'assignee_user_id',
): unknown {
  if (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === 'P2025'
  ) {
    return changedMeanwhile(field);
  }
  return error;
}

type ChangedField = 'assignee_user_id' | 'status' | 'sub_request_ids';

function changedMeanwhile(field: ChangedField): AppError {
  return new AppError('CONFLICT', 'คำขอนี้เปลี่ยนไปแล้ว — โหลดหน้าใหม่', [
    { field, reason: 'changed' },
  ]);
}

/** The fixed verbs a v2 flow replaces with its own steps. */
function assertNotFlowV2(request: RequestWithType): void {
  if (request.flowVersion?.schemaVersion === 2) {
    throw new AppError(
      'REQ_STEP_INVALID',
      'คำขอนี้เดินตามขั้นตอน — ใช้ "ไปขั้นถัดไป"',
    );
  }
}

/** CD-282 — a `receivedAt` worth using: past, and at most 7 days back. */
export function receivedWithin(
  at: Date | undefined,
  now = new Date(),
): Date | undefined {
  if (!at || Number.isNaN(at.getTime())) return undefined;
  if (at.getTime() >= now.getTime()) return undefined;
  const floor = now.getTime() - 7 * 24 * 3600_000;
  return at.getTime() < floor ? new Date(floor) : at;
}

/** CD-66 — the status token is stored only as this hash. */
export function hashStatusToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

/** After submit only answers change: who receives it is `assign`'s, not an edit. */
function assertAnswersOnly(dto: UpdateRequestDto): void {
  const others = (
    [
      'severity',
      'ref_type',
      'ref_id',
      'receiver_user_id',
      'receiver_org_unit_id',
      'needed_by_date',
    ] as const
  ).filter((key) => dto[key] !== undefined);
  if (!others.length) return;
  throw new AppError(
    'VALIDATION_FAILED',
    'หลังส่งแล้วแก้ได้เฉพาะคำตอบในฟอร์ม',
    others.map((field) => ({ field, reason: 'locked_after_submit' })),
  );
}

/**
 * What a submit writes for a request whose date is still only in its form — a
 * draft or a return from before the column. The form itself is left as it is.
 */
function neededByColumn(request: RequestWithType): { neededByDate?: Date } {
  const date = request.neededByDate ? null : neededByOf(request);
  return date ? { neededByDate: date } : {};
}

/** The columns besides `formData` that a draft or returned edit may change. */
function settingChanges(
  before: RequestWithType,
  after: {
    severity: unknown;
    refType: unknown;
    refId: unknown;
    receiverUserId: unknown;
    receiverOrgUnitId: unknown;
  },
): FieldChange[] {
  const columns = [
    ['severity', 'severity'],
    ['ref_type', 'refType'],
    ['ref_id', 'refId'],
    ['receiver_user_id', 'receiverUserId'],
    ['receiver_org_unit_id', 'receiverOrgUnitId'],
  ] as const;
  return columns
    .filter(([, column]) => before[column] !== after[column])
    .map(([field, column]) => ({
      field,
      title: field,
      before: before[column],
      after: after[column],
    }));
}

/** The approval a request waits on, and whose data it judges. */
interface PendingRound {
  readonly open: OpenRound;
  readonly judged: JudgedData;
}

/** What an edit does to that approval; `plan` null = told about, not asked again. */
export interface RoundEdit {
  readonly open: OpenRound;
  readonly plan: NewRound | null;
}

/** On the timeline: somebody had already approved and is asked again. */
export function restartOf(round: RoundEdit | null): {
  approval_restarted?: true;
} {
  return round?.plan?.restarted ? { approval_restarted: true } : {};
}

/** An update guarded by `updatedAt` that matched no row lost the race. */
function staleOr(error: unknown): unknown {
  if (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === 'P2025'
  ) {
    return new AppError(
      'REQ_STALE',
      'มีคนบันทึกคำขอนี้หลังจากที่คุณเปิดดู โหลดใหม่แล้วแก้อีกครั้ง',
    );
  }
  return error;
}
