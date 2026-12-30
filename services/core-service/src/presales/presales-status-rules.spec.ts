import {
  PRESALES_ACTIONS,
  PRESALES_STATUSES,
  availableActions,
  canSetPhase,
  isOpen,
  presalesStatusOf,
} from './presales-status-rules';

const facts = (
  requestStatus: string,
  gate: string | null = null,
  workPhase: string | null = null,
  assigned = false,
) => ({ requestStatus, gate, workPhase, assigned });

const of = (...args: Parameters<typeof facts>) =>
  presalesStatusOf(facts(...args));

describe('CD-298 presalesStatusOf', () => {
  it('has the fourteen statuses of the spec, each reachable', () => {
    expect(PRESALES_STATUSES).toHaveLength(14);
    const reached = new Set([
      of('draft'),
      of('submitted'),
      of('in_progress', null, null, true),
      of('in_progress', 'IN_PROGRESS'),
      of('in_progress', 'IN_PROGRESS', 'WAITING_INFO'),
      of('in_progress', 'IN_PROGRESS', 'SURVEY'),
      of('in_progress', 'IN_PROGRESS', 'DESIGNING'),
      of('in_progress', 'IN_PROGRESS', 'PRODUCT_MAPPING'),
      of('in_progress', 'IN_PROGRESS', 'BOM_DRAFT'),
      of('in_progress', 'TECHNICAL_REVIEW'),
      of('in_progress', 'APPROVAL'),
      of('in_progress', 'REVISION'),
      of('completed'),
      of('cancelled'),
    ]);
    expect([...reached].sort()).toEqual([...PRESALES_STATUSES].sort());
  });

  it('until the workflow opens the work, the request is SUBMITTED, or ASSIGNED once it has an assignee', () => {
    expect(of('submitted')).toBe('SUBMITTED');
    expect(of('in_progress')).toBe('SUBMITTED');
    expect(of('in_progress', null, 'DESIGNING', true)).toBe('ASSIGNED');
    expect(of('submitted', 'ASSIGNED')).toBe('ASSIGNED');
  });

  it('the request being final or back with the requester outranks the gate', () => {
    expect(of('draft', 'APPROVAL')).toBe('DRAFT');
    expect(of('returned', 'TECHNICAL_REVIEW')).toBe('REVISION');
    expect(of('closed', 'REVISION')).toBe('COMPLETED');
    expect(of('approved', 'APPROVAL')).toBe('COMPLETED');
    expect(of('rejected', 'ASSIGNED')).toBe('CANCELLED');
    expect(of('pending_approval', 'IN_PROGRESS', 'SURVEY')).toBe('APPROVAL');
  });

  it('a gate hides the phase, and the phase comes back when the gate reopens the work', () => {
    expect(of('in_progress', 'TECHNICAL_REVIEW', 'BOM_DRAFT')).toBe(
      'TECHNICAL_REVIEW',
    );
    expect(of('in_progress', 'IN_PROGRESS', 'BOM_DRAFT')).toBe('BOM_DRAFT');
  });

  it('work with no phase picked yet reads as ANALYSIS; parked work as WAITING_INFO', () => {
    expect(of('in_progress', 'IN_PROGRESS', null)).toBe('ANALYSIS');
    expect(of('in_progress', 'IN_PROGRESS', 'nonsense')).toBe('ANALYSIS');
    expect(of('on_hold', 'IN_PROGRESS', 'DESIGNING')).toBe('WAITING_INFO');
  });
});

describe('CD-298 who may move what', () => {
  it('the engineer sets a phase only once the workflow has opened the work', () => {
    expect(canSetPhase(facts('in_progress', 'IN_PROGRESS'))).toBe(true);
    expect(canSetPhase(facts('in_progress', null, null, true))).toBe(false);
    expect(canSetPhase(facts('in_progress', 'TECHNICAL_REVIEW'))).toBe(false);
    expect(canSetPhase(facts('on_hold', 'IN_PROGRESS'))).toBe(false);
  });

  it('a gate is recorded only on a request that is still open', () => {
    expect(
      [
        'submitted',
        'in_progress',
        'on_hold',
        'returned',
        'pending_approval',
      ].every(isOpen),
    ).toBe(true);
    expect(
      [
        'draft',
        'completed',
        'approved',
        'closed',
        'cancelled',
        'rejected',
      ].some(isOpen),
    ).toBe(false);
  });
});

describe('CD-298 gate buttons', () => {
  const nobody = {
    canManage: false,
    canDecide: false,
    isRequester: false,
    isAssignee: false,
  };
  const engineer = { ...nobody, canManage: true, isAssignee: true };
  const lead = { ...nobody, canManage: true };
  const approver = { ...nobody, canDecide: true };
  const sales = { ...nobody, isRequester: true };

  it('the engineer starts, sends for review, and resumes after a return', () => {
    expect(
      availableActions(facts('in_progress', null, null, true), engineer),
    ).toEqual(['START_WORK']);
    expect(
      availableActions(
        facts('in_progress', 'IN_PROGRESS', 'BOM_DRAFT'),
        engineer,
      ),
    ).toEqual(['SUBMIT_REVIEW']);
    expect(
      availableActions(facts('in_progress', 'REVISION'), engineer),
    ).toEqual(['RESUME_WORK']);
  });

  it("the engineer's side waits while work handed on is not accepted (28 ธ.ค. 2569)", () => {
    const waiting = (gate: string | null) => ({
      ...facts('in_progress', gate, null, true),
      awaitsAcceptance: true,
    });
    for (const gate of [null, 'IN_PROGRESS', 'REVISION']) {
      expect(availableActions(waiting(gate), engineer)).toEqual([]);
    }
    expect(canSetPhase(waiting('IN_PROGRESS'))).toBe(false);
    // Judging the work, and asking for a change, are not the holder's.
    expect(availableActions(waiting('APPROVAL'), approver)).toEqual([
      'APPROVE',
      'APPROVE_RETURN',
    ]);
    expect(availableActions(waiting('IN_PROGRESS'), sales)).toEqual([
      'REQUEST_REVISION',
    ]);
  });

  it('nobody reviews or approves their own work', () => {
    const review = facts('in_progress', 'TECHNICAL_REVIEW');
    expect(availableActions(review, engineer)).toEqual([]);
    expect(availableActions(review, lead)).toEqual([
      'REVIEW_PASS',
      'REVIEW_RETURN',
    ]);
    const approval = facts('in_progress', 'APPROVAL');
    expect(availableActions(approval, lead)).toEqual([]);
    expect(availableActions(approval, approver)).toEqual([
      'APPROVE',
      'APPROVE_RETURN',
    ]);
    expect(
      availableActions(approval, { ...approver, isAssignee: true }),
    ).toEqual([]);
  });

  it('the requester may ask for a revision from assignment until approval, even while parked', () => {
    for (const f of [
      facts('in_progress', null, null, true),
      facts('in_progress', 'IN_PROGRESS', 'SURVEY'),
      facts('on_hold', 'IN_PROGRESS', 'SURVEY'),
      facts('in_progress', 'TECHNICAL_REVIEW'),
      facts('in_progress', 'APPROVAL'),
    ]) {
      expect(availableActions(f, sales)).toEqual(['REQUEST_REVISION']);
    }
    expect(availableActions(facts('in_progress', 'REVISION'), sales)).toEqual(
      [],
    );
    expect(availableActions(facts('in_progress'), sales)).toEqual([]);
  });

  it('once approved, the gate reads APPROVAL and the approver has nothing left to press', () => {
    const approved = facts('in_progress', 'APPROVED');
    expect(presalesStatusOf(approved)).toBe('APPROVAL');
    expect(availableActions(approved, approver)).toEqual([]);
    expect(availableActions(approved, sales)).toEqual(['REQUEST_REVISION']);
  });

  it('no button while the request itself is not being worked', () => {
    const everyone = {
      canManage: true,
      canDecide: true,
      isRequester: true,
      isAssignee: false,
    };
    for (const status of [
      'draft',
      'submitted',
      'returned',
      'pending_approval',
      'completed',
      'closed',
      'cancelled',
    ]) {
      expect(availableActions(facts(status, 'APPROVAL'), everyone)).toEqual([]);
    }
    // parked work: only the requester's revision
    expect(
      availableActions(facts('on_hold', 'IN_PROGRESS', 'SURVEY'), everyone),
    ).toEqual(['REQUEST_REVISION']);
  });

  it('every button is reachable by somebody', () => {
    const all = {
      canManage: true,
      canDecide: true,
      isRequester: true,
      isAssignee: false,
    };
    const seen = new Set(
      [
        facts('in_progress', null, null, true),
        facts('in_progress', 'IN_PROGRESS'),
        facts('in_progress', 'TECHNICAL_REVIEW'),
        facts('in_progress', 'APPROVAL'),
        facts('in_progress', 'REVISION'),
      ].flatMap((f) => availableActions(f, all)),
    );
    expect([...seen].sort()).toEqual([...PRESALES_ACTIONS].sort());
  });
});
