import { RequestStatus } from '@prisma/client';
import { SCOPE_PERMISSIONS } from '@request-management/share';
import {
  ACTIONS,
  availableActions,
  HANDOVER_STATUSES,
  hasAuthority,
  toRequestAction,
  worksOn,
  type ActionableRequest,
  type ScopeActor,
} from './available-actions';
import { REQUEST_TRANSITIONS } from './request-state-machine';

const REQUESTER = 'user-requester';
const RECEIVER = 'user-receiver';
const ASSIGNEE = 'user-assignee';
const HEAD = 'user-head';
const STRANGER = 'user-stranger';
const DEPT = 'unit-dept';

/** The permissions the actions under test declare, named once. */
const RETURN = 'request.return';
const CANCEL = 'request.cancel.any';
const COMPLETE = 'request.work';

function request(
  overrides: Partial<ActionableRequest> = {},
): ActionableRequest {
  return {
    status: 'in_progress',
    requesterId: REQUESTER,
    receiverUserId: RECEIVER,
    assigneeUserId: ASSIGNEE,
    handoverAt: null,
    requesterOrgUnitId: DEPT,
    receiverOrgUnitId: null,
    ...overrides,
  };
}

type Actor = ScopeActor;

function actor(userId: string, overrides: Partial<Actor> = {}): Actor {
  return {
    userId,
    ledUnitIds: [],
    /*
      Everything a scope grant could name. A grant is an intersection with what
      the actor's roles hold, so an actor with no permissions would make every
      grant in these tests a no-op for reasons the test was not about.
    */
    permissions: [...SCOPE_PERMISSIONS],
    scopedActUnitIds: [],
    scopedActUserIds: [],
    scopedByPermission: {},
    ...overrides,
  };
}

const head = actor(HEAD, { ledUnitIds: [DEPT] });

function names(list: { action: string }[]): string[] {
  return list.map((entry) => entry.action);
}

/**
 * The test this file exists for.
 *
 * `ACTIONS` names a landing status for each operation, and the state machine
 * names which statuses may follow which. Two tables describing one flow drift
 * the moment somebody edits one of them — so the drift is what is asserted
 * against, on every row, rather than on the handful the use case walks.
 */
describe('the action table cannot drift from the state machine', () => {
  it.each(ACTIONS.map((spec) => [spec.action, spec] as const))(
    '%s lands only where the transitions allow',
    (_action, spec) => {
      for (const from of spec.from) {
        for (const to of spec.to) {
          expect(REQUEST_TRANSITIONS[from]).toContain(to);
        }
      }
    },
  );

  it('offers nothing once a request is finished, but a sub-request under a closed one', () => {
    const offered = (status: RequestStatus) =>
      names(availableActions(request({ status }), actor(REQUESTER)));

    expect(offered('closed')).toEqual(['create_child']);
    expect(offered('cancelled')).toEqual([]);
    expect(offered('rejected')).toEqual([]);
  });

  it('names every action exactly once', () => {
    expect(new Set(names([...ACTIONS])).size).toBe(ACTIONS.length);
  });

  it('recognises only actions the flow declares', () => {
    expect(toRequestAction('receive')).toBe('receive');
    expect(toRequestAction('delete_everything')).toBeNull();
  });
});

/**
 * Each of these mirrors the check the handler in `requests.service.ts` makes.
 * They are the reason a caller can trust the list: an action offered here is
 * one that will not answer `FORBIDDEN`.
 */
describe('authority matches the handler, role by role', () => {
  it('lets only the named receiver accept a ticket', () => {
    const submitted = request({ status: 'submitted' });

    expect(names(availableActions(submitted, actor(RECEIVER)))).toContain(
      'receive',
    );
    // Narrower than `carrier` on purpose — accepting is not delegable, and
    // `receive` in the service compares `receiverUserId` alone.
    expect(names(availableActions(submitted, actor(ASSIGNEE)))).not.toContain(
      'receive',
    );
    expect(names(availableActions(submitted, head))).not.toContain('receive');
  });

  it('lets the one person holding the work finish it, not the requester', () => {
    expect(names(availableActions(request(), actor(ASSIGNEE)))).toContain(
      'complete',
    );
    // Nobody made responsible yet: the receiver holds it.
    expect(
      names(
        availableActions(request({ assigneeUserId: null }), actor(RECEIVER)),
      ),
    ).toContain('complete');

    expect(names(availableActions(request(), actor(REQUESTER)))).not.toContain(
      'complete',
    );
  });

  it('leaves the receiver who handed the work on nothing to move (23 ธ.ค. 2569)', () => {
    for (const status of [
      'in_progress',
      'on_hold',
      'completed',
    ] as RequestStatus[]) {
      const offered = names(
        availableActions(request({ status }), actor(RECEIVER)),
      );
      expect(offered).toEqual(['comment']);
    }
  });

  it('a grant over a person follows the work they hold, not work they handed on', () => {
    const over = (userId: string) =>
      actor(STRANGER, {
        scopedByPermission: {
          [COMPLETE]: { unitIds: [], userIds: [userId] },
        },
      });

    expect(names(availableActions(request(), over(ASSIGNEE)))).toContain(
      'complete',
    );
    expect(names(availableActions(request(), over(RECEIVER)))).not.toContain(
      'complete',
    );
  });

  it('lets the requester and a group head withdraw, and nobody else', () => {
    expect(names(availableActions(request(), actor(REQUESTER)))).toContain(
      'cancel',
    );
    expect(names(availableActions(request(), head))).toContain('cancel');
    expect(names(availableActions(request(), actor(STRANGER)))).not.toContain(
      'cancel',
    );
  });

  it('lets only the requester close an accepted result', () => {
    const approved = request({ status: 'approved' });

    expect(names(availableActions(approved, actor(REQUESTER)))).toContain(
      'close',
    );
    expect(names(availableActions(approved, actor(RECEIVER)))).not.toContain(
      'close',
    );
  });

  describe('reopen — the requester sends finished work back (23 ธ.ค. 2569)', () => {
    const offered = (
      overrides: Parameters<typeof request>[0],
      who: string = REQUESTER,
    ) => names(availableActions(request(overrides), actor(who)));

    it("is the requester's alone", () => {
      expect(offered({ status: 'completed' })).toContain('reopen');
      expect(offered({ status: 'completed' }, ASSIGNEE)).not.toContain(
        'reopen',
      );
      expect(offered({ status: 'completed' }, RECEIVER)).not.toContain(
        'reopen',
      );
    });

    it('starts from completed only', () => {
      for (const status of Object.values(RequestStatus)) {
        expect(offered({ status }).includes('reopen')).toBe(
          status === 'completed',
        );
      }
    });

    it('needs somebody to go back to', () => {
      expect(
        offered({
          status: 'completed',
          assigneeUserId: null,
          receiverUserId: null,
        }),
      ).not.toContain('reopen');
    });

    it('is not offered on a v2 flow, which has its own way back', () => {
      expect(
        offered({
          status: 'completed',
          flowVersionId: 'fv-2',
          flowVersion: { schemaVersion: 2 },
        }),
      ).not.toContain('reopen');
    });
  });

  it('lets the requester close a completed result that needed no approval', () => {
    const completed = request({ status: 'completed' });

    expect(names(availableActions(completed, actor(REQUESTER)))).toContain(
      'close',
    );
    expect(names(availableActions(completed, actor(RECEIVER)))).not.toContain(
      'close',
    );
  });

  /*
    An approved request is finished being worked on but is not closed: the
    requester may still close it, and nothing else moves it — not even cancel
    (user decision 14 ธ.ค. 2569). The list is the flow's answer, not a fixed menu.
  */
  it('offers only what is still reachable once the result is accepted', () => {
    expect(
      names(
        availableActions(request({ status: 'approved' }), actor(REQUESTER)),
      ),
    ).toEqual(['close', 'comment', 'create_child']);
  });

  /*
    "rollback" in the chatbot use case. Reachable by the team holding the
    ticket and by a head above it — the same rule `returnToRequester` gained
    on 3 ก.ย. 2569, when it turned out to have had none.
  */
  it('lets the carrier or a head send a ticket back, but not a stranger', () => {
    expect(names(availableActions(request(), actor(ASSIGNEE)))).toContain(
      'return',
    );
    expect(names(availableActions(request(), head))).toContain('return');
    expect(names(availableActions(request(), actor(STRANGER)))).not.toContain(
      'return',
    );
  });

  it('reaches a group through a scope grant only when it names the permission', () => {
    const granted = actor(STRANGER, {
      scopedByPermission: {
        'request.return': { unitIds: [DEPT], userIds: [] },
      },
    });
    const readOnly = actor(STRANGER, { scopedByPermission: {} });

    expect(
      hasAuthority('carrier_or_lead', request(), granted, false, RETURN),
    ).toBe(true);
    expect(
      hasAuthority('carrier_or_lead', request(), readOnly, false, RETURN),
    ).toBe(false);
  });

  /**
   * The whole point of naming permissions per grant (7 ก.ย. 2569): the same
   * grant may carry one action and not another, which one `canAct` boolean
   * could not say.
   */
  it('refuses an action the grant does not name, on a group it does reach', () => {
    const returnOnly = actor(STRANGER, {
      scopedByPermission: {
        'request.return': { unitIds: [DEPT], userIds: [] },
      },
    });

    expect(
      hasAuthority('carrier_or_lead', request(), returnOnly, false, RETURN),
    ).toBe(true);
    expect(
      hasAuthority('requester_or_lead', request(), returnOnly, false, CANCEL),
    ).toBe(false);
  });

  /**
   * A grant is an intersection with the holder's own roles, never a gift —
   * otherwise it would be a second way to give someone a right their roles lack.
   */
  it('refuses a grant naming a permission the actor role does not hold', () => {
    const granted = actor(STRANGER, {
      permissions: [],
      scopedByPermission: {
        'request.return': { unitIds: [DEPT], userIds: [] },
      },
    });

    expect(
      hasAuthority('carrier_or_lead', request(), granted, false, RETURN),
    ).toBe(false);
  });

  /**
   * New on 7 ก.ย. 2569 — "that team may work on our tickets". Kept out of
   * `leads()` on purpose: a head of the group could return and cancel before
   * this existed and still cannot complete, so nobody gained an action they
   * were not granted.
   */
  it('lets a grant carry the carrier actions, and never gives them to a head', () => {
    const worker = actor(STRANGER, {
      scopedByPermission: {
        'request.work': { unitIds: [DEPT], userIds: [] },
      },
    });

    expect(hasAuthority('carrier', request(), worker, false, COMPLETE)).toBe(
      true,
    );
    expect(hasAuthority('carrier', request(), head, false, COMPLETE)).toBe(
      false,
    );
    expect(names(availableActions(request(), head))).not.toContain('complete');
  });

  /**
   * A principal built by the previous release carries no `scopedByPermission`.
   * Returning and cancelling are what its `canAct` reached, so those two fall
   * back to it and the rest fall back to nothing — reading the old boolean as
   * "may complete" would hand out authority nobody held the day before.
   */
  it('honours a pre-upgrade principal for exactly what canAct used to reach', () => {
    const older = {
      ...actor(STRANGER, { scopedActUnitIds: [DEPT] }),
      scopedByPermission: undefined,
    } as unknown as ScopeActor;

    expect(
      hasAuthority('carrier_or_lead', request(), older, false, RETURN),
    ).toBe(true);
    expect(hasAuthority('carrier', request(), older, false, COMPLETE)).toBe(
      false,
    );
  });

  /*
    A grant written to one person (4 ก.ย. 2569) reaches that person work
    wherever it sits, which is the point of writing it to a person rather than
    to their group.
  */
  it('reaches a person through a scope grant only when it names the permission', () => {
    const granted = actor(STRANGER, {
      scopedByPermission: {
        'request.return': { unitIds: [], userIds: [ASSIGNEE] },
      },
    });
    const readOnly = actor(STRANGER, { scopedByPermission: {} });

    expect(
      hasAuthority('carrier_or_lead', request(), granted, false, RETURN),
    ).toBe(true);
    expect(
      hasAuthority('carrier_or_lead', request(), readOnly, false, RETURN),
    ).toBe(false);
  });

  it('reaches the requester side of a grant to a person too', () => {
    const granted = actor(STRANGER, {
      scopedByPermission: {
        'request.cancel.any': { unitIds: [], userIds: [REQUESTER] },
      },
    });

    expect(
      hasAuthority('requester_or_lead', request(), granted, false, CANCEL),
    ).toBe(true);
  });

  /*
    The whole reason `scopedUserIds` and `scopedActUserIds` are two lists: a
    grant is read-only by default, and reading somebody ticket must never be
    enough to move it.
  */
  it('never lets a grant to a person reach somebody it does not name', () => {
    const elsewhere = actor(STRANGER, { scopedActUserIds: ['user-nobody'] });

    expect(hasAuthority('carrier_or_lead', request(), elsewhere)).toBe(false);
    expect(hasAuthority('requester_or_lead', request(), elsewhere)).toBe(false);
  });

  it('leaves a stranger with only what needs no authority', () => {
    expect(names(availableActions(request(), actor(STRANGER)))).toEqual([
      'comment',
    ]);
  });
});

/**
 * The point of building the list from the flow rather than for one use case:
 * a type with no approval ladder never shows approval actions, and a type with
 * one shows them without any code being written for it.
 */
describe('approval actions follow the configuration, not a hard-coded list', () => {
  it('never offers a decision on a request that is not being checked', () => {
    for (const status of Object.values(RequestStatus)) {
      if (status === 'pending_approval') continue;

      const offered = names(
        availableActions(request({ status }), actor(REQUESTER), true),
      );

      expect(offered).not.toContain('approve');
      expect(offered).not.toContain('reject');
      expect(offered).not.toContain('send_back');
    }
  });

  it('offers all three to a candidate on the pending step', () => {
    const checking = request({ status: 'pending_approval' });

    expect(names(availableActions(checking, actor(STRANGER), true))).toEqual([
      'approve',
      'reject',
      'send_back',
      'comment',
    ]);
  });

  it('offers none of them to somebody who is not a candidate', () => {
    const checking = request({ status: 'pending_approval' });

    expect(names(availableActions(checking, actor(STRANGER), false))).toEqual([
      'comment',
    ]);
  });
});

describe('who may raise a sub-request, and when (24 ธ.ค. 2569)', () => {
  const TEAM = 'unit-receiving';
  const offered = (
    who: Actor,
    overrides: Partial<ActionableRequest> = {},
  ): boolean =>
    names(
      availableActions(request({ receiverOrgUnitId: TEAM, ...overrides }), who),
    ).includes('create_child');

  it('is open at every status but cancelled and rejected', () => {
    for (const status of Object.values(RequestStatus)) {
      for (const who of [REQUESTER, ASSIGNEE]) {
        expect(offered(actor(who), { status })).toBe(
          !['cancelled', 'rejected'].includes(status),
        );
      }
    }
  });

  it('belongs to the requester, whoever is responsible now, and the receiving head', () => {
    expect(offered(actor(REQUESTER))).toBe(true);
    expect(offered(actor(ASSIGNEE))).toBe(true);
    expect(offered(actor('user-lead', { ledUnitIds: [TEAM] }))).toBe(true);
  });

  it('is not for somebody who handed it on, the asking head, a stranger or a grant', () => {
    expect(offered(actor(RECEIVER))).toBe(false);
    expect(offered(head)).toBe(false);
    expect(offered(actor(STRANGER))).toBe(false);
    expect(
      offered(
        actor(STRANGER, {
          scopedByPermission: { [COMPLETE]: { unitIds: [TEAM], userIds: [] } },
        }),
      ),
    ).toBe(false);
  });
});

describe('work handed on mid-way waits to be accepted (28 ธ.ค. 2569)', () => {
  const TEAM = 'unit-receiving';
  const pending = (overrides: Partial<ActionableRequest> = {}) =>
    request({
      handoverAt: new Date('2026-12-28T04:00:00Z'),
      receiverOrgUnitId: TEAM,
      ...overrides,
    });
  const teamHead = actor('user-team-head', { ledUnitIds: [TEAM] });
  const flows: [string, Partial<ActionableRequest>][] = [
    ['no flow', {}],
    ['v1', { flowVersionId: 'fv-1', flowVersion: { schemaVersion: 1 } }],
    ['v2', { flowVersionId: 'fv-2', flowVersion: { schemaVersion: 2 } }],
  ];
  const cases = flows.flatMap(([flow, facts]) =>
    HANDOVER_STATUSES.map((status) => [flow, status, facts] as const),
  );

  it.each(cases)(
    '%s, %s: the new person answers it and does nothing else',
    (_flow, status, facts) => {
      expect(
        names(availableActions(pending({ status, ...facts }), actor(ASSIGNEE))),
      ).toEqual(['receive', 'decline', 'comment']);
    },
  );

  it.each(cases)(
    '%s, %s: once accepted the work is theirs again',
    (_flow, status, facts) => {
      const offered = names(
        availableActions(
          pending({ status, ...facts, handoverAt: null }),
          actor(ASSIGNEE),
        ),
      );
      expect(offered).toEqual(expect.arrayContaining(['assign', 'comment']));
      expect(offered).toContain(status === 'on_hold' ? 'resume' : 'hold');
      expect(offered).not.toContain('receive');
      expect(offered).not.toContain('decline');
    },
  );

  it.each(cases)(
    '%s, %s: the head may move it again, the requester may call it off',
    (_flow, status, facts) => {
      const offered = names(
        availableActions(pending({ status, ...facts }), teamHead),
      );
      expect(offered).toEqual(expect.arrayContaining(['transfer', 'cancel']));
      expect(offered).not.toContain('receive');
      expect(offered.includes('return')).toBe(
        status === 'in_progress' && facts.flowVersion?.schemaVersion !== 2,
      );
      expect(
        names(
          availableActions(pending({ status, ...facts }), actor(REQUESTER)),
        ),
      ).toEqual(['cancel', 'comment', 'create_child']);
    },
  );

  it('a scope grant does not get round it', () => {
    const worker = actor(STRANGER, {
      scopedByPermission: Object.fromEntries(
        ['request.work', 'request.hold', 'request.return'].map((code) => [
          code,
          { unitIds: [DEPT], userIds: [ASSIGNEE] },
        ]),
      ),
    });
    expect(names(availableActions(pending(), worker))).toEqual(['comment']);
  });

  it('`worksOn` is the assignee, once they accepted', () => {
    expect(worksOn(pending(), ASSIGNEE)).toBe(false);
    expect(worksOn(request(), ASSIGNEE)).toBe(true);
    expect(worksOn(request(), RECEIVER)).toBe(false);
    expect(worksOn(null, ASSIGNEE)).toBe(false);
  });
});

describe('a team queue and its head (17 ธ.ค. 2569)', () => {
  const TEAM = 'unit-team';
  const queued = request({
    status: 'submitted',
    receiverUserId: null,
    assigneeUserId: null,
    receiverOrgUnitId: TEAM,
  });
  const member = actor('user-member', {
    memberUnitIds: [TEAM, 'unit-company'],
  });
  const teamHead = actor('user-team-head', { ledUnitIds: [TEAM] });

  it('offers รับเรื่อง to every member while nobody is named', () => {
    expect(names(availableActions(queued, member))).toContain('receive');
    expect(names(availableActions(queued, teamHead))).toContain('receive');
  });

  it('offers it to nobody outside the team', () => {
    expect(names(availableActions(queued, actor(STRANGER)))).not.toContain(
      'receive',
    );
  });

  it('stops offering it to the team once somebody is named', () => {
    const named = { ...queued, receiverUserId: RECEIVER };

    expect(names(availableActions(named, member))).not.toContain('receive');
    expect(names(availableActions(named, actor(RECEIVER)))).toContain(
      'receive',
    );
  });

  it('offers transfer to the head of the receiving team and nobody else', () => {
    expect(names(availableActions(queued, teamHead))).toContain('transfer');
    expect(names(availableActions(queued, member))).not.toContain('transfer');
    // Heading the group the request came *from* is not heading the team.
    expect(names(availableActions(queued, head))).not.toContain('transfer');
  });

  it('offers transfer while the work is being done, not once it is over', () => {
    const working = {
      ...queued,
      status: 'in_progress' as RequestStatus,
      receiverUserId: RECEIVER,
    };

    expect(names(availableActions(working, teamHead))).toContain('transfer');
    expect(
      names(availableActions({ ...working, status: 'completed' }, teamHead)),
    ).not.toContain('transfer');
  });

  it('is never reached by a scope grant — leading the team is the authority', () => {
    const granted = actor(STRANGER, {
      scopedByPermission: {
        'request.work': { unitIds: [TEAM], userIds: [] },
      },
    });

    expect(hasAuthority('team_lead', queued, granted, false, null)).toBe(false);
  });
});
