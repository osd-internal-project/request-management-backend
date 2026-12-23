import { holderOf, type ScopeStatus } from './request-flow-v2';

/** The request columns that decide who has to act on it now. */
export interface HandOverFacts {
  readonly status: string;
  readonly requesterId: string;
  readonly receiverUserId: string | null;
  readonly assigneeUserId: string | null;
  readonly stepHolderUserId: string | null;
  /** Read only to tell one team's queue from another's. */
  readonly receiverOrgUnitId?: string | null;
}

export type HandOverAction =
  | 'submit'
  | 'receive'
  | 'assign'
  | 'transfer'
  | 'change_receiver'
  | 'advance'
  | 'complete'
  | 'return'
  | 'reopen'
  | 'approval';

const SCOPE_OF: Record<string, ScopeStatus | null> = {
  draft: 'draft',
  returned: 'returned',
  submitted: 'submitted',
  in_progress: 'in_progress',
  on_hold: 'in_progress',
  // Finished work is back with whoever asked: they close it.
  completed: 'approved',
  approved: 'approved',
  pending_approval: null,
  rejected: null,
  cancelled: null,
  closed: null,
};

/** Who has to act now; null while it waits on approvers or once it is over. */
export function actingHolderOf(facts: HandOverFacts): string | null {
  const scope = SCOPE_OF[facts.status] ?? null;
  return scope ? holderOf(scope, facts) : null;
}

/**
 * Who to tell after a change: the new holder and a newly named assignee —
 * never the person who made the change, and nobody while it waits for
 * approval (the approvers get `approval.awaiting`).
 */
export function handOverRecipients(
  before: HandOverFacts | null,
  after: HandOverFacts,
  actorUserId: string,
): string[] {
  if (SCOPE_OF[after.status] == null) return [];

  const holder = actingHolderOf(after);
  const candidates = [
    before && actingHolderOf(before) === holder ? null : holder,
    before?.assigneeUserId === after.assigneeUserId
      ? null
      : after.assigneeUserId,
  ];
  return [
    ...new Set(
      candidates.filter(
        (userId): userId is string => !!userId && userId !== actorUserId,
      ),
    ),
  ];
}
