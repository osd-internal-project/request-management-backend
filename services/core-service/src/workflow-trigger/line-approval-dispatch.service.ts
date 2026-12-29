import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AuditWriter } from '@request-management/share';
import { DomainEventsService } from '../events/domain-events.service';
import { DOMAIN_EVENTS, type ApprovalEventPayload } from '../events/event-catalog';
import { toFormFields } from '../requests/form-schema';
import { answersWithNeededBy } from '../requests/needed-by-date';
import { LineApprovalRepository } from './line-approval.repository';
import { WorkflowStartRepository } from './workflow-trigger.repository';
import {
  LINE_APPROVAL_EVENT,
  lineSummaryText,
  startOf,
  type TriggerVariables,
} from './workflow-trigger-rules';

/** Why one approver got no LINE card — kept in audit so an admin can tell. */
export type LineSkipReason =
  | 'trigger_inactive'
  | 'line_not_linked'
  | 'line_turned_off'
  | 'no_email';

/** One person a card goes to: an approver of the step, or someone covering for them. */
interface Recipient {
  userId: string;
  /** The approver this person stands in for, when it is a delegate. */
  onBehalfOf: string | null;
}

/**
 * อนุมัติผ่าน LINE (18 ธ.ค. 2569 — docs/plans/line-approval-via-workflow.md).
 *
 * A step waiting for a decision whose level ticked "ส่งอนุมัติผ่าน LINE" starts
 * that level's `approval.line` workflow once per approver (and per active
 * delegate) who has linked LINE in this company and left LINE approval on. The
 * workflow pushes the card, waits for the press, and decides through the
 * external API as that person — core only says who and what, never decides.
 *
 * Anyone who does not qualify still has the in-app, email and Teams notice
 * every approver gets; the reason they got no card goes to audit.
 *
 * Queued into `workflow_starts` like every other trigger, so the same sweep,
 * retry ladder and admin history apply. One start per step per person
 * (`@@unique([triggerId, resourceType, resourceId])`), so a repeated event
 * sends no second card.
 */
@Injectable()
export class LineApprovalDispatchService implements OnModuleInit {
  private readonly logger = new Logger(LineApprovalDispatchService.name);

  constructor(
    private readonly rows: LineApprovalRepository,
    private readonly starts: WorkflowStartRepository,
    private readonly events: DomainEventsService,
    private readonly audit: AuditWriter,
    private readonly config: ConfigService,
  ) {}

  onModuleInit(): void {
    this.events.on(DOMAIN_EVENTS.approvalStepPending, (event) =>
      this.enqueue(event.payload as ApprovalEventPayload)
        .then(() => undefined)
        .catch((error: Error) =>
          this.logger.warn(
            `LINE approval for case ${(event.payload as ApprovalEventPayload).case_id} not queued: ${error.message}`,
          ),
        ),
    );
  }

  /** Queue a card for each qualifying person on the case's current step; returns how many. */
  async enqueue(payload: ApprovalEventPayload): Promise<number> {
    const found = await this.rows.currentStep(payload.case_id, payload.company_id);
    const triggerId = found?.step.lineWorkflowTriggerId;
    if (!found || !triggerId || !found.request) return 0;
    const { approvalCase, step, request } = found;

    const trigger = await this.rows.trigger(triggerId, approvalCase.companyId);
    const candidates = (
      step.candidateUserIds.length
        ? step.candidateUserIds
        : step.approverUserId
          ? [step.approverUserId]
          : []
    ).filter((userId) => userId !== request.requesterId);
    if (!candidates.length) return 0;

    if (!trigger?.active) {
      await this.skipped(approvalCase.companyId, step.id, candidates, 'trigger_inactive');
      return 0;
    }

    const recipients = await this.recipientsOf(approvalCase.companyId, candidates);
    const people = await this.rows.people(
      approvalCase.companyId,
      recipients.map((recipient) => recipient.userId),
      [...candidates, request.requesterId],
    );

    const snapshot = asRecord(request.typeSnapshot);
    const fields = toFormFields(snapshot.formSchema);
    const base: Record<string, unknown> = {
      requestId: request.id,
      requestNo: request.requestNo,
      typeCode: request.typeCode,
      typeName: typeof snapshot.name === 'string' ? snapshot.name : request.typeCode,
      companyId: approvalCase.companyId,
      caseId: approvalCase.id,
      approvalStepId: step.id,
      stepNo: String(step.stepNo),
      stepCount: String(approvalCase.stepCount),
      requesterName: people.get(request.requesterId)?.displayName,
      summaryText: lineSummaryText(fields, answersWithNeededBy(request)),
      amountText: approvalCase.amount
        ? `${Number(approvalCase.amount).toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${approvalCase.currency ?? 'THB'}`
        : null,
      webUrl: this.webUrl(request.id),
    };

    const queued: { variables: TriggerVariables; resourceId: string }[] = [];
    for (const recipient of recipients) {
      const person = people.get(recipient.userId);
      if (recipient.userId === request.requesterId) continue;
      const reason = whyNot(person);
      if (reason) {
        await this.skipped(approvalCase.companyId, step.id, [recipient.userId], reason);
        continue;
      }
      const start = startOf({
        name: LINE_APPROVAL_EVENT as never,
        payload: {
          ...base,
          approverUserId: recipient.userId,
          approverEmail: person!.email,
          approverName: person!.displayName,
          approverLineUserId: person!.lineUserId,
          onBehalfOfName: recipient.onBehalfOf
            ? people.get(recipient.onBehalfOf)?.displayName
            : null,
        } as never,
      });
      if (start) queued.push({ variables: start.variables, resourceId: start.resourceId });
    }
    if (!queued.length) return 0;

    const { count } = await this.starts.createMany({
      data: queued.map((row) => ({
        triggerId,
        companyId: approvalCase.companyId,
        eventKey: LINE_APPROVAL_EVENT,
        resourceType: 'approval_step',
        resourceId: row.resourceId,
        variables: row.variables,
      })),
      // the same step announced twice must not send a second card
      skipDuplicates: true,
    });
    return count;
  }

  /** Every approver, then whoever actively covers for one of them (Q4: delegates get a card too). */
  private async recipientsOf(
    companyId: string,
    candidates: readonly string[],
  ): Promise<Recipient[]> {
    const covering = await this.rows.activeDelegations(companyId, candidates);
    const seen = new Set<string>();
    const out: Recipient[] = [];
    for (const userId of candidates) {
      if (seen.has(userId)) continue;
      seen.add(userId);
      out.push({ userId, onBehalfOf: null });
    }
    for (const row of covering) {
      if (seen.has(row.delegateUserId)) continue;
      seen.add(row.delegateUserId);
      out.push({ userId: row.delegateUserId, onBehalfOf: row.delegatorUserId });
    }
    return out;
  }

  /**
   * The request page. Both processes queue cards (a LINE decision on level 1,
   * taken through external-service, opens level 2 there), and only core has
   * `line.publicUrl`, so `PUBLIC_WEB_URL` is read as well. None set = no link.
   */
  private webUrl(requestId: string): string | null {
    const base = (
      this.config.get<string>('publicWebUrl') ||
      this.config.get<string>('line.publicUrl') ||
      process.env.PUBLIC_WEB_URL ||
      ''
    ).replace(/\/+$/, '');
    return base ? `${base}/pages/requests/${requestId}` : null;
  }

  private async skipped(
    companyId: string,
    stepId: string,
    userIds: readonly string[],
    reason: LineSkipReason,
  ): Promise<void> {
    for (const userId of userIds) {
      await this.audit.record({
        eventType: 'approval.line.skipped',
        companyId,
        actorId: null,
        resourceType: 'approval_step',
        resourceId: stepId,
        after: { userId, reason },
      });
    }
  }
}

/**
 * The person's two conditions (the step's own — ticked, trigger on — are checked
 * before). `isFriend` is not one: LINE reports it only when it changed during
 * the login, so a person who added the OA earlier reads `false`.
 */
export function whyNot(
  person:
    | { email: string | null; lineUserId: string | null; lineApprovalEnabled: boolean }
    | undefined,
): Exclude<LineSkipReason, 'trigger_inactive'> | null {
  if (!person?.lineUserId) return 'line_not_linked';
  if (!person.lineApprovalEnabled) return 'line_turned_off';
  if (!person.email) return 'no_email';
  return null;
}

function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}
