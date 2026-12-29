/**
 * CD-298 — the fourteen statuses of a Pre-Sales request (spec v1.0 §2.1), in
 * two layers (decided in CD-296):
 *
 * - **gates** are decided by OSD Workflow. Four of them are the request's own
 *   status (draft, submitted, done, cancelled) and move through the request's
 *   actions; the rest are recorded here when the workflow says so. Core does
 *   not judge whether a gate may follow another — as with a Lead's stage.
 * - **work phases** sit inside IN_PROGRESS and are the engineer's to set.
 *
 * Pure functions; the service owns every write.
 */

/** What the workflow may record while the request is open. */
export const WORKFLOW_GATES = [
  'ASSIGNED',
  'IN_PROGRESS',
  'TECHNICAL_REVIEW',
  'APPROVAL',
  // Approved; the assignee now finishes the request with its own "complete".
  // Shown as APPROVAL — the spec has no fifteenth name — with a note.
  'APPROVED',
  'REVISION',
] as const;
export type WorkflowGate = (typeof WORKFLOW_GATES)[number];

export const WORK_PHASES = [
  'ANALYSIS',
  'WAITING_INFO',
  'SURVEY',
  'DESIGNING',
  'PRODUCT_MAPPING',
  'BOM_DRAFT',
] as const;
export type WorkPhase = (typeof WORK_PHASES)[number];

/** The spec's fourteen, in the order the screens list them. */
export const PRESALES_STATUSES = [
  'DRAFT',
  'SUBMITTED',
  'ASSIGNED',
  ...WORK_PHASES,
  'TECHNICAL_REVIEW',
  'APPROVAL',
  'REVISION',
  'COMPLETED',
  'CANCELLED',
] as const;
export type PresalesStatus = (typeof PRESALES_STATUSES)[number];

export function isWorkflowGate(value: unknown): value is WorkflowGate {
  return (WORKFLOW_GATES as readonly unknown[]).includes(value);
}

export function isWorkPhase(value: unknown): value is WorkPhase {
  return (WORK_PHASES as readonly unknown[]).includes(value);
}

/** Request statuses after which nothing about the Pre-Sales status may change. */
const DONE = ['completed', 'approved', 'closed'];
const DROPPED = ['cancelled', 'rejected'];

export function isOpen(requestStatus: string): boolean {
  return (
    requestStatus !== 'draft' &&
    !DONE.includes(requestStatus) &&
    !DROPPED.includes(requestStatus)
  );
}

export interface StatusFacts {
  readonly requestStatus: string;
  readonly gate: string | null;
  readonly workPhase: string | null;
  /** The request has a named person doing the work (the request's own `assign`). */
  readonly assigned: boolean;
  /** Handed on mid-work and not accepted yet: the engineer's side waits for that. */
  readonly awaitsAcceptance?: boolean;
}

/**
 * The one name a screen or report shows. The request's own status wins where
 * it is final or with the requester; after that the workflow's gate; inside
 * IN_PROGRESS, the engineer's phase (ANALYSIS until one is picked). Until the
 * workflow has opened the work, the request is SUBMITTED, or ASSIGNED once it
 * has an assignee — a fact of the request, like DRAFT and COMPLETED.
 */
export function presalesStatusOf(facts: StatusFacts): PresalesStatus {
  const { requestStatus, gate } = facts;
  if (requestStatus === 'draft') return 'DRAFT';
  if (DROPPED.includes(requestStatus)) return 'CANCELLED';
  if (DONE.includes(requestStatus)) return 'COMPLETED';
  // Back with the requester to fix and resubmit.
  if (requestStatus === 'returned') return 'REVISION';
  // The request's own approval ladder (a published matrix), wherever the workflow is.
  if (requestStatus === 'pending_approval') return 'APPROVAL';
  if (
    gate === 'TECHNICAL_REVIEW' ||
    gate === 'APPROVAL' ||
    gate === 'REVISION'
  ) {
    return gate;
  }
  if (gate === 'APPROVED') return 'APPROVAL';
  if (gate === 'IN_PROGRESS') {
    // Parked on an outside factor is the spec's "waiting for information".
    if (requestStatus === 'on_hold') return 'WAITING_INFO';
    return isWorkPhase(facts.workPhase) ? facts.workPhase : 'ANALYSIS';
  }
  return gate === 'ASSIGNED' || facts.assigned ? 'ASSIGNED' : 'SUBMITTED';
}

/** The engineer moves between phases only once the workflow has opened the work. */
export function canSetPhase(facts: StatusFacts): boolean {
  return (
    facts.requestStatus === 'in_progress' &&
    facts.gate === 'IN_PROGRESS' &&
    !facts.awaitsAcceptance
  );
}

// --- gate buttons -------------------------------------------------------------

/**
 * The gate buttons on the request page. Pressing one does not move anything:
 * core records who asked and tells OSD Workflow, which decides the gate.
 * What core does keep is who may ask for what, and from where — a button
 * shown to the wrong person is a data fault, not a process decision.
 */
export const PRESALES_ACTIONS = [
  'START_WORK',
  'SUBMIT_REVIEW',
  'REVIEW_PASS',
  'REVIEW_RETURN',
  'APPROVE',
  'APPROVE_RETURN',
  'REQUEST_REVISION',
  'RESUME_WORK',
] as const;
export type PresalesAction = (typeof PRESALES_ACTIONS)[number];

type Asker = 'engineer' | 'reviewer' | 'approver' | 'requester';

interface ActionRule {
  /** The statuses the button shows at. */
  readonly from: readonly PresalesStatus[];
  readonly who: Asker;
  /** Sending work back, or asking for a change, says why. */
  readonly noteRequired: boolean;
}

const BEFORE_DONE: readonly PresalesStatus[] = [
  'ASSIGNED',
  ...WORK_PHASES,
  'TECHNICAL_REVIEW',
  'APPROVAL',
];

export const ACTION_RULES: Readonly<Record<PresalesAction, ActionRule>> = {
  START_WORK: { from: ['ASSIGNED'], who: 'engineer', noteRequired: false },
  SUBMIT_REVIEW: { from: WORK_PHASES, who: 'engineer', noteRequired: false },
  REVIEW_PASS: {
    from: ['TECHNICAL_REVIEW'],
    who: 'reviewer',
    noteRequired: false,
  },
  REVIEW_RETURN: {
    from: ['TECHNICAL_REVIEW'],
    who: 'reviewer',
    noteRequired: true,
  },
  APPROVE: { from: ['APPROVAL'], who: 'approver', noteRequired: false },
  APPROVE_RETURN: { from: ['APPROVAL'], who: 'approver', noteRequired: true },
  REQUEST_REVISION: { from: BEFORE_DONE, who: 'requester', noteRequired: true },
  RESUME_WORK: { from: ['REVISION'], who: 'engineer', noteRequired: false },
};

/** What the person pressing is, to this request. */
export interface AskerFacts {
  /** `presales.solution.manage` */
  readonly canManage: boolean;
  /** `approval.decide` */
  readonly canDecide: boolean;
  readonly isRequester: boolean;
  readonly isAssignee: boolean;
}

function isAsker(who: Asker, asker: AskerFacts): boolean {
  switch (who) {
    case 'engineer':
      return asker.canManage;
    // Nobody reviews or approves their own work.
    case 'reviewer':
      return asker.canManage && !asker.isAssignee;
    case 'approver':
      return asker.canDecide && !asker.isAssignee;
    case 'requester':
      return asker.isRequester;
  }
}

/** The buttons this person sees on this request right now. */
export function availableActions(
  facts: StatusFacts,
  asker: AskerFacts,
): PresalesAction[] {
  // Work the request itself has not opened, parked, or handed to its own
  // approval ladder is moved by the request's own buttons.
  const working =
    facts.requestStatus === 'in_progress' || facts.requestStatus === 'on_hold';
  if (!working) return [];
  const status = presalesStatusOf(facts);
  return PRESALES_ACTIONS.filter((action) => {
    const rule = ACTION_RULES[action];
    if (!rule.from.includes(status) || !isAsker(rule.who, asker)) return false;
    if (rule.who === 'engineer' && facts.awaitsAcceptance) return false;
    // Already approved: nothing left to decide, only to finish.
    if (rule.who === 'approver' && facts.gate === 'APPROVED') return false;
    return (
      facts.requestStatus === 'in_progress' || action === 'REQUEST_REVISION'
    );
  });
}

/** How long a press waits for the workflow before the button may be pressed again. */
export const PENDING_ACTION_MS = 2 * 60_000;
