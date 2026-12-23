import type { Principal } from '@request-management/share';
import { DOMAIN_EVENTS } from '../events/event-catalog';
import { FormBindingRegistry } from '../requests/form-binding.registry';
import { PresalesRequestsService } from './presales-requests.service';

const SCHEMA = {
  type: 'object',
  properties: {
    title: { type: 'string', 'x-bind': 'presales.title' },
    project_type: { type: 'string', 'x-bind': 'presales.project_type' },
    priority: { type: 'string', 'x-bind': 'presales.priority' },
    required_date: { type: 'string', 'x-bind': 'presales.required_date' },
  },
};

function request(over: Record<string, unknown> = {}) {
  return {
    id: 'r1',
    companyId: 'osd',
    requestNo: 'REQ-OSD-SOL-26120001',
    typeCode: 'SOL',
    refType: 'opportunity',
    refId: 'OPP-OSD-000001',
    formData: {
      title: 'Firewall สาขาใหม่',
      project_type: 'SECURITY - Security',
      priority: 'สูง',
      required_date: '2026-12-25',
    },
    typeSnapshot: { formSchema: SCHEMA },
    requestType: { formSchema: {}, name: 'ขอ Solution และประเมินต้นทุน' },
    ...over,
  };
}

type Handler = (event: { payload: unknown }) => Promise<void>;
interface Where {
  companyId?: string;
  id?: string;
}

function build(found: ReturnType<typeof request> | null = request()) {
  const rows = {
    upsert: jest.fn((args: { where: unknown; create: unknown }) =>
      Promise.resolve(args),
    ),
    findMany: jest.fn(() => Promise.resolve([])),
  };
  const requests = { findFirst: jest.fn(() => Promise.resolve(found)) };
  const configs = {
    findMany: jest.fn(({ where }: { where: Where }) =>
      Promise.resolve(
        where.companyId && where.companyId !== 'osd'
          ? []
          : [{ solutionRequestTypeCode: 'SOL' }],
      ),
    ),
  };
  const opportunities = {
    findFirst: jest.fn(({ where }: { where: Where }) =>
      Promise.resolve(
        where.id === 'deal-other'
          ? null
          : { companyId: 'osd', opportunityCode: 'OPP-OSD-000001' },
      ),
    ),
  };
  const handlers = new Map<string, Handler>();
  const events = {
    on: jest.fn((name: string, handler: Handler) =>
      handlers.set(name, handler),
    ),
  };
  const bindings = new FormBindingRegistry();
  const service = new PresalesRequestsService(
    rows as never,
    requests as never,
    configs as never,
    opportunities as never,
    events as never,
    bindings,
  );
  service.onModuleInit();
  return { service, rows, opportunities, handlers, bindings };
}

describe('CD-297 Pre-Sales request index', () => {
  it('indexes a submitted "ขอ Solution" request under its deal', async () => {
    const { service, rows } = build();
    await expect(service.sync('r1', 'osd')).resolves.toBe(true);
    expect(rows.upsert).toHaveBeenCalledWith({
      where: { requestId: 'r1' },
      create: expect.objectContaining({
        companyId: 'osd',
        requestId: 'r1',
        opportunityCode: 'OPP-OSD-000001',
        title: 'Firewall สาขาใหม่',
        projectTypeCode: 'SECURITY',
        priority: 'HIGH',
        requiredDate: new Date('2026-12-25T00:00:00.000Z'),
      }) as unknown,
      update: expect.not.objectContaining({ requestId: 'r1' }) as unknown,
    });
  });

  it('rewrites the same row when the request is resubmitted', async () => {
    const { handlers, rows } = build();
    await handlers.get(DOMAIN_EVENTS.requestSubmitted)!({
      payload: { request_id: 'r1', company_id: 'osd' },
    });
    await handlers.get(DOMAIN_EVENTS.requestResubmitted)!({
      payload: { request_id: 'r1', company_id: 'osd' },
    });
    expect(rows.upsert).toHaveBeenCalledTimes(2);
    expect(rows.upsert.mock.calls[1][0].where).toEqual({ requestId: 'r1' });
  });

  it('leaves a request of any other type alone', async () => {
    const { service, rows } = build(request({ typeCode: 'LEAVE' }));
    await expect(service.sync('r1', 'osd')).resolves.toBe(false);
    expect(rows.upsert).not.toHaveBeenCalled();
  });

  it('names a request from before the title field by its type', async () => {
    const { service, rows } = build(
      request({ formData: {}, typeSnapshot: null }),
    );
    await service.sync('r1', 'osd');
    expect(rows.upsert.mock.calls[0][0].create).toMatchObject({
      title: 'ขอ Solution และประเมินต้นทุน',
      projectTypeCode: null,
      priority: null,
    });
  });

  it('a failing sync is logged, never thrown back at the submit', async () => {
    const { handlers, rows } = build();
    rows.upsert.mockRejectedValueOnce(new Error('db down'));
    await expect(
      handlers.get(DOMAIN_EVENTS.requestSubmitted)!({
        payload: { request_id: 'r1', company_id: 'osd' },
      }),
    ).resolves.toBeUndefined();
  });

  it('refuses a "ขอ Solution" form that drops a field the Inbox reads', async () => {
    const { bindings } = build();
    const withoutPriority = {
      type: 'object',
      properties: { ...SCHEMA.properties, priority: { type: 'string' } },
    };
    await expect(
      bindings.assertBound('SOL', withoutPriority, 'osd'),
    ).rejects.toMatchObject({
      code: 'VALIDATION_FAILED',
    });
    await expect(
      bindings.assertBound('SOL', SCHEMA, 'osd'),
    ).resolves.toBeUndefined();
    // Another type's form is none of this module's business.
    await expect(
      bindings.assertBound('LEAVE', {}, 'osd'),
    ).resolves.toBeUndefined();
  });

  it('answers 404 for a deal the actor cannot see (SCOPE-03)', async () => {
    const { service } = build();
    const actor = {
      userId: 'u1',
      activeCompanyId: 'osd',
      permissions: [],
    } as unknown as Principal;
    await expect(service.forDeal('deal-other', actor)).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
  });
});
