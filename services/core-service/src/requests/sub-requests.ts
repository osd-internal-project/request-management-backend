import type { Prisma, RequestStatus } from '@prisma/client';
import { holderUserIdOf } from './available-actions';
import { canTransition } from './request-state-machine';

/**
 * A main request and what was raised under it (user decisions 24 ธ.ค. 2569).
 *
 * A sub-request never stops its main request: it is warned about when the main
 * is finished or closed, asked about when it is cancelled, and may be handed on
 * with it. Pure functions only — the service owns every write.
 */

/** Everything the three screens and the two writes need to know about one. */
export const OPEN_SUB_REQUEST_SELECT = {
  id: true,
  companyId: true,
  requestNo: true,
  typeCode: true,
  status: true,
  parentRequestId: true,
  parentStepCode: true,
  ancestorIds: true,
  currentStepCode: true,
  flowVersionId: true,
  requesterId: true,
  requesterOrgUnitId: true,
  receiverUserId: true,
  assigneeUserId: true,
  stepHolderUserId: true,
  handoverFromUserId: true,
  requestType: { select: { name: true } },
  flowVersion: { select: { schemaVersion: true } },
  requester: { select: { id: true, displayName: true } },
  receiver: { select: { id: true, displayName: true } },
  assignee: { select: { id: true, displayName: true } },
  // The disbursement keeps its own copy of the requester.
  disbursement: { select: { id: true } },
  approvalCases: {
    where: { status: 'pending' },
    select: {
      steps: {
        where: { status: { in: ['waiting', 'pending'] } },
        select: { approverUserId: true, candidateUserIds: true },
      },
    },
  },
} satisfies Prisma.RequestSelect;

export type OpenSubRequest = Prisma.RequestGetPayload<{
  select: typeof OPEN_SUB_REQUEST_SELECT;
}>;

/** What `cancel` and its notice read — a main request and a sub-request alike. */
export type CancellableRequest = Pick<
  OpenSubRequest,
  | 'id'
  | 'companyId'
  | 'requestNo'
  | 'typeCode'
  | 'status'
  | 'currentStepCode'
  | 'requesterId'
  | 'receiverUserId'
  | 'assigneeUserId'
> & { readonly requestType: { readonly name: string } };

/** Finished work is not cancelled with its main request — the state machine says so. */
export function mayCancel(status: RequestStatus): boolean {
  return canTransition(status, 'cancelled');
}

/** Everybody who still has a decision to make on it. */
export function approverIdsOf(sub: Pick<OpenSubRequest, 'approvalCases'>) {
  return [
    ...new Set(
      sub.approvalCases.flatMap((approvalCase) =>
        approvalCase.steps.flatMap((step) =>
          step.candidateUserIds.length
            ? step.candidateUserIds
            : step.approverUserId
              ? [step.approverUserId]
              : [],
        ),
      ),
    ),
  ];
}

/** Whoever is doing the work of it, before or after accepting it. */
export function workerIdsOf(
  sub: Pick<OpenSubRequest, 'receiverUserId' | 'assigneeUserId'>,
): string[] {
  return [
    ...new Set(
      [sub.receiverUserId, sub.assigneeUserId].filter(
        (id): id is string => id !== null,
      ),
    ),
  ];
}

/** Handed on with the main: raised directly under it, by whoever held it until now. */
export function goesWithMain(
  sub: Pick<OpenSubRequest, 'parentRequestId' | 'requesterId'>,
  mainId: string,
  holderId: string | null,
): boolean {
  return (
    holderId !== null &&
    sub.parentRequestId === mainId &&
    sub.requesterId === holderId
  );
}

/** Why this sub-request cannot be handed to `userId`, or null when it can. */
export function moveRefusal(
  sub: Pick<
    OpenSubRequest,
    'disbursement' | 'receiverUserId' | 'assigneeUserId' | 'approvalCases'
  >,
  userId: string,
): string | null {
  if (sub.disbursement) return 'มีใบเบิกแล้ว ผูกกับผู้ขอเดิม';
  if (workerIdsOf(sub).includes(userId)) return 'คนใหม่เป็นคนทำใบนี้อยู่';
  if (approverIdsOf(sub).includes(userId)) return 'คนใหม่เป็นผู้อนุมัติใบนี้';
  return null;
}

/** The number people know it by; a draft has none yet, so its type names it. */
export function labelOf(
  sub: Pick<OpenSubRequest, 'requestNo'> & {
    readonly requestType: { readonly name: string };
  },
): string {
  return sub.requestNo ?? `ร่าง · ${sub.requestType.name}`;
}

/** One open sub-request, as `GET /requests/:id/sub-requests/summary` answers it. */
export function toSummaryRow(
  sub: OpenSubRequest,
  main: {
    readonly id: string;
    readonly receiverUserId: string | null;
    readonly assigneeUserId: string | null;
  },
  cancelBlocked: string | null,
) {
  return {
    id: sub.id,
    requestNo: sub.requestNo,
    typeCode: sub.typeCode,
    typeName: sub.requestType.name,
    status: sub.status,
    parentRequestId: sub.parentRequestId,
    parentStepCode: sub.parentStepCode,
    /** 1 = raised directly under the main request. */
    depth: sub.ancestorIds.length - sub.ancestorIds.indexOf(main.id),
    requester: sub.requester,
    holder: sub.assignee ?? sub.receiver,
    /** Why it stays when the main is cancelled with everything under it. */
    cancelBlocked,
    /** Offered when the main request is handed on. */
    movable: goesWithMain(sub, main.id, holderUserIdOf(main)),
    hasDisbursement: sub.disbursement !== null,
    workerIds: workerIdsOf(sub),
    approverIds: approverIdsOf(sub),
  };
}
