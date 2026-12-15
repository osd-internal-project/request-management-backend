import type { Principal } from '@request-management/share';
import { PresalesStatusService } from './presales-status.service';

const REQUEST_ID = '11111111-1111-4111-8111-111111111111';

const robot = {
  userId: 'svc-workflow',
  username: 'osd-workflow',
  email: null,
  isServiceAccount: true,
  activeCompanyId: 'osd',
  permissions: [],
} as unknown as Principal;
const person = (userId: string, permissions: string[]) =>
  ({
    userId,
    username: userId,
    email: `${userId}@osd.co.th`,
    isServiceAccount: false,
    activeCompanyId: 'osd',
    permissions,
  }) as unknown as Principal;
const engineer = person('u-eng', ['presales.solution.manage']);
const lead = person('u-lead', ['presales.solution.manage']);
const sales = person('u-sales', ['crm.deal.read']);

interface State {
  requestStatus: string;
  gate: string | null;
  workPhase: string | null;
  indexed: boolean;
  pendingAction: string | null;
  pendingActionAt: Date | null;
  triggers: { typeCodes: string[] }[];
  startedInstance: { instanceId: string } | null;
}

interface RowData {
  gate?: string;
  workPhase?: string;
  pendingAction?: string | null;
  pendingActionAt?: Date | null;
}

interface EventData {
  kind: string;
  toValue: string;
  eventId?: string | null;
}

function build(over: Partial<State> = {}) {
  const state: State = {
    requestStatus: 'in_progress',
    gate: null,
    workPhase: null,
    indexed: true,
    pendingAction: null,
    pendingActionAt: null,
    triggers: [{ typeCodes: [] }],
    startedInstance: null,
    ...over,
  };
  const written: EventData[] = [];
  const order: string[] = [];

  const row = () => ({
    id: 'pr1',
    companyId: 'osd',
    requestId: REQUEST_ID,
    opportunityCode: 'OPP-OSD-000001',
    title: 'Firewall สาขาใหม่',
    projectTypeCode: 'SECURITY',
    projectTypeName: 'Security',
    priority: 'HIGH',
    requiredDate: null,
    gate: state.gate,
    workPhase: state.workPhase,
    workflowInstanceId: null,
    pendingAction: state.pendingAction,
    pendingActionAt: state.pendingActionAt,
    request: {
      requestNo: 'REQ-OSD-SOL-26120001',
      status: state.requestStatus,
      requesterId: 'u-sales',
      receiverUserId: 'u-lead',
      assigneeUserId: 'u-eng',
    },
  });

  const requests = {
    findFirst: jest.fn(
      ({
        where,
      }: {
        where: { companyId: string; id?: string; requestNo?: string };
      }) =>
        Promise.resolve(
          where.companyId === 'osd' &&
            (where.id === REQUEST_ID ||
              where.requestNo === 'REQ-OSD-SOL-26120001')
            ? { id: REQUEST_ID }
            : null,
        ),
    ),
  };
  const rows = {
    findFirst: jest.fn(() => Promise.resolve(state.indexed ? row() : null)),
    update: jest.fn(({ data }: { data: RowData }, option: unknown) => {
      order.push(option ? 'row:tx' : 'row');
      if (data.gate !== undefined) state.gate = data.gate;
      if (data.workPhase !== undefined) state.workPhase = data.workPhase;
      if (data.pendingAction !== undefined) {
        state.pendingAction = data.pendingAction;
        state.pendingActionAt = data.pendingActionAt ?? null;
      }
      return Promise.resolve(row());
    }),
  };
  const events = {
    findFirst: jest.fn(({ where }: { where: { eventId: string } }) =>
      Promise.resolve(written.find((e) => e.eventId === where.eventId) ?? null),
    ),
    findMany: jest.fn(() => Promise.resolve(written)),
    create: jest.fn(({ data }: { data: EventData }, option: unknown) => {
      order.push(option ? 'event:tx' : 'event');
      written.push(data);
      return Promise.resolve({ ...data, id: `ev-${written.length}` });
    }),
  };
  const index = {
    sync: jest.fn(() => {
      state.indexed = true;
      return Promise.resolve(true);
    }),
  };
  const audit = {
    record: jest.fn((_entry: unknown, option: unknown) => {
      order.push(option ? 'audit:tx' : 'audit');
      return Promise.resolve();
    }),
  };
  const transactions = {
    execute: jest.fn((fn: (prisma: unknown) => unknown) => fn({ tx: true })),
  };
  const triggers = {
    findMany: jest.fn(() => Promise.resolve(state.triggers)),
  };
  const starts = {
    findFirst: jest.fn((_args: { where: { resourceId: string } }) =>
      Promise.resolve(state.startedInstance),
    ),
  };
  const domainEvents = {
    emit: jest.fn((_event: { payload: unknown }) => {
      order.push('emit');
      return Promise.resolve();
    }),
  };
  const service = new PresalesStatusService(
    rows as never,
    events as never,
    requests as never,
    index as never,
    audit as never,
    transactions as never,
    triggers as never,
    starts as never,
    domainEvents as never,
  );
  return {
    service,
    state,
    written,
    order,
    events,
    index,
    domainEvents,
    starts,
  };
}

describe('CD-298 gates recorded for OSD Workflow', () => {
  it('records the gate the workflow decided, with history and audit in one transaction', async () => {
    const { service, state, order, events } = build({
      gate: 'IN_PROGRESS',
      workPhase: 'BOM_DRAFT',
    });
    const result = await service.applyGate(
      'REQ-OSD-SOL-26120001',
      {
        gate: 'TECHNICAL_REVIEW',
        instance_id: 'i-1',
        actor_email: 'lead@osd.co.th',
      },
      robot,
    );
    expect(result).toMatchObject({
      changed: true,
      status: 'TECHNICAL_REVIEW',
      gate: 'TECHNICAL_REVIEW',
    });
    expect(state.gate).toBe('TECHNICAL_REVIEW');
    expect(order).toEqual(['row:tx', 'event:tx', 'audit:tx']);
    expect(events.create.mock.calls[0][0].data).toMatchObject({
      kind: 'gate',
      fromValue: 'IN_PROGRESS',
      toValue: 'TECHNICAL_REVIEW',
      source: 'workflow',
      actorUserId: null,
      actorLabel: 'lead@osd.co.th',
      workflowInstanceId: 'i-1',
    });
  });

  it('does not judge the move — any gate may follow any other while the request is open', async () => {
    const { service } = build({ gate: 'APPROVAL' });
    await expect(
      service.applyGate(REQUEST_ID, { gate: 'ASSIGNED' }, robot),
    ).resolves.toMatchObject({ changed: true, status: 'ASSIGNED' });
  });

  it('a retried step with the same event_id writes nothing twice', async () => {
    const { service, written } = build();
    const dto = { gate: 'REVISION' as const, event_id: 'i-1:review:1' };
    await service.applyGate(REQUEST_ID, dto, robot);
    await expect(
      service.applyGate(REQUEST_ID, dto, robot),
    ).resolves.toMatchObject({ changed: false });
    expect(written).toHaveLength(1);
  });

  it.each(['draft', 'completed', 'closed', 'cancelled'])(
    'refuses a gate on a request that is %s',
    async (requestStatus) => {
      const { service, written } = build({ requestStatus });
      await expect(
        service.applyGate(REQUEST_ID, { gate: 'IN_PROGRESS' }, robot),
      ).rejects.toMatchObject({ code: 'CONFLICT' });
      expect(written).toHaveLength(0);
    },
  );

  it('keeps the run we started for the press when the workflow does not name its own', async () => {
    const { service, state, written, starts } = build();
    state.startedInstance = { instanceId: 'run-from-start' };
    // OSD Workflow sends "-" for an input it has no value for
    await service.applyGate(
      REQUEST_ID,
      { gate: 'IN_PROGRESS', instance_id: '-', event_id: 'press-1' },
      robot,
    );
    expect(starts.findFirst.mock.calls[0][0].where).toMatchObject({
      resourceType: 'presales_action',
      resourceId: 'press-1',
    });
    expect(JSON.stringify(written)).toContain('run-from-start');
  });

  it('answers 404 for a request of another company (SCOPE-03)', async () => {
    const { service } = build();
    const outsider = { ...robot, activeCompanyId: 'other' } as Principal;
    await expect(service.facts(REQUEST_ID, outsider)).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
  });

  it('indexes a request submitted before the index existed, then answers', async () => {
    const { service, index } = build({
      indexed: false,
      requestStatus: 'submitted',
    });
    await expect(service.facts(REQUEST_ID, robot)).resolves.toMatchObject({
      status: 'ASSIGNED',
    });
    expect(index.sync).toHaveBeenCalledWith(REQUEST_ID, 'osd');
  });
});

describe('CD-298 work phase set by the engineer', () => {
  it('moves the phase and records who did it', async () => {
    const { service, events, order } = build({
      gate: 'IN_PROGRESS',
      workPhase: 'ANALYSIS',
    });
    await expect(
      service.setPhase(
        REQUEST_ID,
        { phase: 'DESIGNING', note: ' ได้ผังอาคารแล้ว ' },
        engineer,
      ),
    ).resolves.toMatchObject({ changed: true, status: 'DESIGNING' });
    expect(order).toEqual(['row:tx', 'event:tx', 'audit:tx']);
    expect(events.create.mock.calls[0][0].data).toMatchObject({
      kind: 'phase',
      fromValue: 'ANALYSIS',
      toValue: 'DESIGNING',
      note: 'ได้ผังอาคารแล้ว',
      source: 'user',
      actorUserId: 'u-eng',
    });
  });

  it.each([null, 'TECHNICAL_REVIEW', 'APPROVAL'])(
    'refuses while the gate is %s',
    async (gate) => {
      const { service, written } = build({ gate });
      await expect(
        service.setPhase(REQUEST_ID, { phase: 'BOM_DRAFT' }, engineer),
      ).rejects.toMatchObject({ code: 'CONFLICT' });
      expect(written).toHaveLength(0);
    },
  );

  it('setting the phase it already has changes nothing', async () => {
    const { service, written } = build({
      gate: 'IN_PROGRESS',
      workPhase: 'SURVEY',
    });
    await expect(
      service.setPhase(REQUEST_ID, { phase: 'SURVEY' }, engineer),
    ).resolves.toMatchObject({ changed: false });
    expect(written).toHaveLength(0);
  });

  it('tells the request page whether the phase can be changed, with the history', async () => {
    const { service } = build({ gate: 'IN_PROGRESS' });
    await service.setPhase(REQUEST_ID, { phase: 'SURVEY' }, engineer);
    await expect(
      service.forRequest(REQUEST_ID, engineer),
    ).resolves.toMatchObject({
      is_presales_request: true,
      status: 'SURVEY',
      can_set_phase: true,
      actions: [{ action: 'SUBMIT_REVIEW', note_required: false }],
      history: [expect.objectContaining({ kind: 'phase', toValue: 'SURVEY' })],
    });
    await expect(
      service.forRequest('22222222-2222-4222-8222-222222222222', engineer),
    ).resolves.toEqual({ is_presales_request: false });
  });
});

describe('CD-298 gate buttons pressed in CTD', () => {
  it('records the press, marks it pending and tells the workflow after the commit — the gate does not move', async () => {
    const { service, state, order, events, domainEvents } = build({
      gate: 'IN_PROGRESS',
      workPhase: 'BOM_DRAFT',
    });
    const result = await service.requestAction(
      REQUEST_ID,
      { action: 'SUBMIT_REVIEW' },
      engineer,
    );
    expect(result).toMatchObject({
      status: 'BOM_DRAFT',
      pending_action: 'SUBMIT_REVIEW',
      action_id: 'ev-1',
    });
    expect(state.gate).toBe('IN_PROGRESS');
    expect(order).toEqual(['row:tx', 'event:tx', 'audit:tx', 'emit']);
    expect(events.create.mock.calls[0][0].data).toMatchObject({
      kind: 'action',
      fromValue: 'BOM_DRAFT',
      toValue: 'SUBMIT_REVIEW',
      source: 'user',
      actorUserId: 'u-eng',
    });
    expect(domainEvents.emit).toHaveBeenCalledWith({
      name: 'presales.request.action_requested',
      payload: {
        company_id: 'osd',
        action_id: 'ev-1',
        action: 'SUBMIT_REVIEW',
        request_id: REQUEST_ID,
        request_no: 'REQ-OSD-SOL-26120001',
        actor_user_id: 'u-eng',
        actor_email: 'u-eng@osd.co.th',
        note: null,
      },
    });
  });

  it('the answer from the workflow clears the pending press', async () => {
    const { service, state } = build({ gate: 'IN_PROGRESS' });
    await service.requestAction(
      REQUEST_ID,
      { action: 'SUBMIT_REVIEW' },
      engineer,
    );
    await service.applyGate(
      REQUEST_ID,
      { gate: 'TECHNICAL_REVIEW', event_id: 'ev-1' },
      robot,
    );
    expect(state.pendingAction).toBeNull();
    await expect(service.forRequest(REQUEST_ID, lead)).resolves.toMatchObject({
      status: 'TECHNICAL_REVIEW',
      pending_action: null,
      actions: [
        { action: 'REVIEW_PASS', note_required: false },
        { action: 'REVIEW_RETURN', note_required: true },
      ],
    });
  });

  it('refuses a second press while the workflow has not answered, and allows it again after the wait', async () => {
    const { service, state, written } = build({ gate: 'IN_PROGRESS' });
    const press = () =>
      service.requestAction(REQUEST_ID, { action: 'SUBMIT_REVIEW' }, engineer);
    await press();
    await expect(press()).rejects.toMatchObject({ code: 'CONFLICT' });
    expect(written).toHaveLength(1);
    state.pendingActionAt = new Date(Date.now() - 3 * 60_000);
    await expect(press()).resolves.toMatchObject({
      pending_action: 'SUBMIT_REVIEW',
    });
  });

  it('refuses a button that is not this person’s, or not for this status', async () => {
    const { service, written } = build({ gate: 'TECHNICAL_REVIEW' });
    // the engineer does not review their own work
    await expect(
      service.requestAction(REQUEST_ID, { action: 'REVIEW_PASS' }, engineer),
    ).rejects.toMatchObject({ code: 'CONFLICT' });
    await expect(
      service.requestAction(REQUEST_ID, { action: 'APPROVE' }, lead),
    ).rejects.toMatchObject({ code: 'CONFLICT' });
    expect(written).toHaveLength(0);
  });

  it('sending back or asking for a revision needs a reason', async () => {
    const { service, domainEvents } = build({ gate: 'IN_PROGRESS' });
    await expect(
      service.requestAction(
        REQUEST_ID,
        { action: 'REQUEST_REVISION', note: '  ' },
        sales,
      ),
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    await service.requestAction(
      REQUEST_ID,
      { action: 'REQUEST_REVISION', note: 'ลูกค้าเพิ่มสาขา' },
      sales,
    );
    expect(domainEvents.emit.mock.calls[0][0].payload).toMatchObject({
      action: 'REQUEST_REVISION',
      note: 'ลูกค้าเพิ่มสาขา',
    });
  });

  it('refuses when no active workflow trigger listens for the button', async () => {
    const { service, written, domainEvents } = build({
      gate: 'IN_PROGRESS',
      triggers: [{ typeCodes: ['APPROVE'] }],
    });
    await expect(
      service.requestAction(REQUEST_ID, { action: 'SUBMIT_REVIEW' }, engineer),
    ).rejects.toMatchObject({
      code: 'CONFLICT',
      details: [{ field: 'action', reason: 'no_workflow' }],
    });
    expect(written).toHaveLength(0);
    expect(domainEvents.emit).not.toHaveBeenCalled();
  });
});
