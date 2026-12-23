import {
  actingHolderOf,
  handOverRecipients,
  type HandOverFacts,
} from './request-hand-over';

const facts = (overrides: Partial<HandOverFacts> = {}): HandOverFacts => ({
  status: 'draft',
  requesterId: 'requester',
  receiverUserId: 'receiver',
  assigneeUserId: null,
  stepHolderUserId: null,
  ...overrides,
});

describe('request hand-over: who is told when the work changes hands', () => {
  it('moment 1 — submit with no approval first: the receiver', () => {
    expect(
      handOverRecipients(facts(), facts({ status: 'submitted' }), 'requester'),
    ).toEqual(['receiver']);
  });

  it('moment 2 — submit into approval: nobody here, approvers have their own notice', () => {
    expect(
      handOverRecipients(
        facts(),
        facts({ status: 'pending_approval' }),
        'requester',
      ),
    ).toEqual([]);
  });

  it('moment 5 — the receiver takes it themselves: nobody', () => {
    expect(
      handOverRecipients(
        facts({ status: 'submitted' }),
        facts({ status: 'in_progress' }),
        'receiver',
      ),
    ).toEqual([]);
  });

  it('moment 6 — receiving enters a step held by someone else: that person', () => {
    expect(
      handOverRecipients(
        facts({ status: 'submitted' }),
        facts({ status: 'in_progress', assigneeUserId: 'worker' }),
        'receiver',
      ),
    ).toEqual(['worker']);
  });

  it('the requester sends finished work back: the person responsible', () => {
    expect(
      handOverRecipients(
        facts({ status: 'completed', assigneeUserId: 'worker' }),
        facts({ status: 'in_progress', assigneeUserId: 'worker' }),
        'requester',
      ),
    ).toEqual(['worker']);
  });

  it('moment 7 — assigning while still submitted: the new assignee, once', () => {
    expect(
      handOverRecipients(
        facts({ status: 'submitted' }),
        facts({ status: 'submitted', assigneeUserId: 'worker' }),
        'receiver',
      ),
    ).toEqual(['worker']);
  });

  it('moment 7 — handing on in progress: the new assignee, not the old', () => {
    expect(
      handOverRecipients(
        facts({ status: 'in_progress', assigneeUserId: 'worker' }),
        facts({ status: 'in_progress', assigneeUserId: 'worker-2' }),
        'worker',
      ),
    ).toEqual(['worker-2']);
  });

  it('moments 8 and 13 — a step move that keeps the same holder: nobody', () => {
    expect(
      handOverRecipients(
        facts({ status: 'in_progress', assigneeUserId: 'worker' }),
        facts({ status: 'in_progress', assigneeUserId: 'worker' }),
        'worker',
      ),
    ).toEqual([]);
  });

  it('moment 10 — sent back for fixing: the requester', () => {
    expect(
      handOverRecipients(
        facts({ status: 'in_progress', assigneeUserId: 'worker' }),
        facts({ status: 'returned', assigneeUserId: 'worker' }),
        'worker',
      ),
    ).toEqual(['requester']);
  });

  it('moment 11 — finished into a check: nobody here', () => {
    expect(
      handOverRecipients(
        facts({ status: 'in_progress' }),
        facts({ status: 'pending_approval' }),
        'receiver',
      ),
    ).toEqual([]);
  });

  it('moment 12 — finished with no check: the requester, who closes it', () => {
    expect(
      handOverRecipients(
        facts({ status: 'in_progress' }),
        facts({ status: 'completed' }),
        'receiver',
      ),
    ).toEqual(['requester']);
  });

  it('moment 13 — flow v2 lands on a step the requester holds through a named person', () => {
    expect(
      handOverRecipients(
        facts({ status: 'in_progress' }),
        facts({ status: 'returned', stepHolderUserId: 'delegate' }),
        'receiver',
      ),
    ).toEqual(['delegate']);
  });

  it('flow v2 after an approval: whoever the next step belongs to', () => {
    expect(
      handOverRecipients(null, facts({ status: 'submitted' }), 'approver'),
    ).toEqual(['receiver']);
  });

  it('never the person who did it, even when the work lands on them', () => {
    expect(
      handOverRecipients(
        facts({ status: 'in_progress' }),
        facts({ status: 'completed' }),
        'requester',
      ),
    ).toEqual([]);
  });

  it.each(['closed', 'cancelled', 'rejected'])(
    'a request that is over (%s) hands to nobody',
    (status) => {
      expect(actingHolderOf(facts({ status }))).toBeNull();
      expect(handOverRecipients(facts(), facts({ status }), 'x')).toEqual([]);
    },
  );

  it('on hold stays with the worker', () => {
    expect(
      actingHolderOf(facts({ status: 'on_hold', assigneeUserId: 'worker' })),
    ).toBe('worker');
  });
});
