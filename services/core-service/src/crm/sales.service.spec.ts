import { Principal } from '@request-management/share';
import { OpportunitiesService } from './opportunities.service';
import { LeadsService } from './leads.service';
import {
  DEFAULT_LEAD_STATUSES,
  type LeadStatusRow,
} from './lead-status.service';

function principal(
  permissions: string[] = ['crm.sales.read', 'crm.sales.manage'],
): Principal {
  return {
    userId: 'me',
    displayName: 'ทดสอบ ขาย',
    activeCompanyId: 'osd',
    orgUnitId: 'unit-sales',
    ledUnitIds: [],
    scopedUnitIds: [],
    permissions,
  } as unknown as Principal;
}

function opportunityHarness(
  options: {
    found?: Record<string, unknown> | null;
    reason?: { code: string; name: string } | null;
    kycRules?: { productCode: string }[];
    contractType?: string | null;
    solutionType?: string | null;
  } = {},
) {
  const audits: { eventType: string }[] = [];
  const timelineEvents: { eventType: string; summary: string }[] = [];

  const openOpportunity = {
    id: 'opportunity-1',
    opportunityCode: 'OPP-OSD-000001',
    stage: 'negotiating',
    customerId: 'cust-1',
    companyId: 'osd',
    products: [{ productCode: 'SIP-TRUNK', name: null }],
    customer: { kycVerified: false },
  };

  const opportunities = {
    findFirst: jest.fn(() =>
      Promise.resolve(
        options.found === undefined ? openOpportunity : options.found,
      ),
    ),
    findMany: jest.fn(() => Promise.resolve([])),
    count: jest.fn(() => Promise.resolve(0)),
    create: jest.fn(() =>
      Promise.resolve({
        id: 'opportunity-1',
        opportunityCode: 'OPP-OSD-000001',
      }),
    ),
    update: jest.fn(() => Promise.resolve({})),
    sumAmount: jest.fn(() => Promise.resolve(0)),
  };
  const products = { createMany: jest.fn() };
  const lostReasons = {
    findFirst: jest.fn(() =>
      Promise.resolve(
        options.reason === undefined
          ? { code: 'price', name: 'ราคาสู้ไม่ได้' }
          : options.reason,
      ),
    ),
    findMany: jest.fn(() => Promise.resolve([])),
  };
  const customers = {
    findFirst: jest.fn(() =>
      Promise.resolve({ id: 'cust-1', nameTh: 'บริษัท กขค จำกัด' }),
    ),
  };
  const kycProducts = {
    findMany: jest.fn(() => Promise.resolve(options.kycRules ?? [])),
  };
  const codes = {
    issueUnused: jest.fn(() => Promise.resolve('OPP-OSD-000001')),
  };
  const timeline = {
    publish: jest.fn((event: { eventType: string; summary: string }) => {
      timelineEvents.push(event);
      return Promise.resolve();
    }),
  };
  const audit = {
    record: jest.fn((entry: { eventType: string }) => {
      audits.push(entry);
      return Promise.resolve();
    }),
  };
  const transactions = {
    execute: jest.fn((work: (prisma: unknown) => Promise<unknown>) =>
      work({ opportunityProduct: { deleteMany: jest.fn() } }),
    ),
  };

  // CD-27 — the SAP catalog check; individual tests make it reject.
  const catalog = { assertCodes: jest.fn(() => Promise.resolve()) };
  const service = new OpportunitiesService(
    opportunities as never,
    products as never,
    lostReasons as never,
    customers as never,
    kycProducts as never,
    codes as never,
    timeline as never,
    audit as never,
    transactions as never,
    catalog as never,
    // CD-81 — the CRM config the deal detail reads its contract type from.
    {
      findFirst: jest.fn(() =>
        Promise.resolve(
          options.contractType === undefined &&
            options.solutionType === undefined
            ? null
            : {
                contractRequestTypeCode: options.contractType ?? null,
                solutionRequestTypeCode: options.solutionType ?? null,
              },
        ),
      ),
    } as never,
  );

  return { service, opportunities, audits, timelineEvents, lostReasons, codes };
}

describe('CRM โอกาสการขาย — ปิดชนะ/แพ้ และคำเตือน KYC ระดับ product', () => {
  it('ปิดแพ้ด้วยเหตุผลนอกรายการมาตรฐาน = ถูกปฏิเสธ (spec CRM)', async () => {
    const { service } = opportunityHarness({ reason: null });

    await expect(
      service.lose('opportunity-1', { reason_code: 'made-up' }, principal()),
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
  });

  it('ปิดแพ้สำเร็จ → audit crm.opportunity.lost + เหตุการณ์เข้าไทม์ไลน์ลูกค้า', async () => {
    const { service, audits, timelineEvents } = opportunityHarness();
    jest
      .spyOn(service, 'findOne')
      .mockResolvedValue({ id: 'opportunity-1' } as never);

    await service.lose(
      'opportunity-1',
      { reason_code: 'price', reason_text: 'ต่ำกว่าทุน' },
      principal(),
    );

    expect(audits.map((a) => a.eventType)).toContain('crm.opportunity.lost');
    expect(timelineEvents.map((t) => t.eventType)).toContain(
      'opportunity.lost',
    );
  });

  it('โอกาสการขายที่ปิดแล้วแก้ไข/ปิดซ้ำไม่ได้', async () => {
    const { service } = opportunityHarness({
      found: {
        id: 'opportunity-1',
        opportunityCode: 'OPP-1',
        stage: 'won',
        customerId: 'c',
      },
    });

    await expect(
      service.lose('opportunity-1', { reason_code: 'price' }, principal()),
    ).rejects.toMatchObject({
      code: 'CONFLICT',
    });
  });

  it('CM-04 ชุดงาน B — โอกาสการขายที่มี product เข้าเงื่อนไข + ลูกค้ายังไม่ KYC = คำเตือน ไม่ error', async () => {
    const { service } = opportunityHarness({
      kycRules: [{ productCode: 'SIP-TRUNK' }],
    });

    const opportunity = (await service.findOne(
      'opportunity-1',
      principal(),
    )) as {
      kycWarning: { required: boolean; products: string[] };
    };

    expect(opportunity.kycWarning).toEqual({
      required: true,
      products: ['SIP-TRUNK'],
    });
  });

  it('CD-81: the deal carries the contract request type Legal takes, or null when unset', async () => {
    const configured = opportunityHarness({ contractType: 'CTR' });
    await expect(
      configured.service.findOne('opportunity-1', principal()),
    ).resolves.toMatchObject({ contractRequestTypeCode: 'CTR' });

    const unset = opportunityHarness({});
    await expect(
      unset.service.findOne('opportunity-1', principal()),
    ).resolves.toMatchObject({ contractRequestTypeCode: null });
  });

  it('CD-130: the deal carries the type Pre-Sales takes solution requests on, or null when unset', async () => {
    const configured = opportunityHarness({ solutionType: 'SOL' });
    await expect(
      configured.service.findOne('opportunity-1', principal()),
    ).resolves.toMatchObject({ solutionRequestTypeCode: 'SOL' });

    const unset = opportunityHarness({});
    await expect(
      unset.service.findOne('opportunity-1', principal()),
    ).resolves.toMatchObject({ solutionRequestTypeCode: null });
  });

  it('CD-86 deal type: upsell/cross-sell need an existing customer; default is new business', async () => {
    const { service, opportunities, codes } = opportunityHarness();
    await expect(
      service.create(
        { prospect_name: 'ผู้มุ่งหวัง', title: 'x', deal_type: 'upsell' },
        principal(),
      ),
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    // refused before a document number is spent
    expect(codes.issueUnused).not.toHaveBeenCalled();

    await service.create(
      { customer_id: 'cust-1', title: 'ขยายสาขา', deal_type: 'cross_sell' },
      principal(),
    );
    await service.create({ customer_id: 'cust-1', title: 'y' }, principal());
    const types = (
      opportunities.create.mock.calls as unknown as [
        { data: { dealType: string } },
      ][]
    ).map(([args]) => args.data.dealType);
    expect(types).toEqual(['cross_sell', 'new_business']);
  });

  it('options.owner: a machine-made deal is owned by the named person, not the caller', async () => {
    const { service, opportunities } = opportunityHarness();

    await service.create({ customer_id: 'cust-1', title: 'x' }, principal(), {
      owner: { userId: 'seller-1', orgUnitId: null },
    });

    const [[args]] = opportunities.create.mock.calls as unknown as [
      [{ data: { ownerUserId: string; ownerOrgUnitId: string | null } }],
    ];
    expect(args.data).toMatchObject({
      ownerUserId: 'seller-1',
      ownerOrgUnitId: null,
    });
  });

  it('SCOPE-03 โอกาสการขายนอกขอบเขต = 404', async () => {
    const { service } = opportunityHarness({ found: null });

    await expect(
      service.findOne('opportunity-x', principal()),
    ).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
  });
});

describe('CRM Lead — แปลงเป็นโอกาสการขายโดยข้อมูลไหลต่อ', () => {
  function leadHarness(
    options: {
      status?: string;
      ownerUserId?: string | null;
      convertedOpportunityId?: string | null;
    } = {},
  ) {
    const audits: { eventType: string }[] = [];
    const lead = {
      id: 'lead-1',
      name: 'บริษัท มุ่งหวัง จำกัด',
      status: options.status ?? 'qualified',
      convertedOpportunityId: options.convertedOpportunityId ?? null,
      ownerUserId:
        options.ownerUserId === undefined ? 'me' : options.ownerUserId,
      ownerOrgUnitId: 'unit-sales',
      activities: [
        {
          id: 'act-1',
          type: 'call',
          subject: 'โทรแนะนำตัว',
          createdBy: 'me',
          completedBy: null,
          completedAt: null,
        },
      ],
    };
    const leads = {
      findFirst: jest.fn(() => Promise.resolve(lead)),
      findMany: jest.fn(() => Promise.resolve([])),
      count: jest.fn(() => Promise.resolve(0)),
      create: jest.fn(() => Promise.resolve({ id: 'lead-1' })),
      update: jest.fn(() => Promise.resolve({})),
      mergeIntakeData: jest.fn(() =>
        Promise.resolve({
          id: 'lead-1',
          name: 'lead',
          status: 'new',
          sourceCode: null,
        }),
      ),
    };
    const customers = {
      findFirst: jest.fn(() => Promise.resolve({ id: 'cust-1' })),
    };
    const opportunities = {
      create: jest.fn(() =>
        Promise.resolve({
          id: 'opportunity-9',
          opportunityCode: 'OPP-OSD-000009',
        }),
      ),
    };
    const audit = {
      record: jest.fn((entry: { eventType: string }) => {
        audits.push(entry);
        return Promise.resolve();
      }),
    };
    const transactions = { execute: jest.fn() };
    const activities = {
      findFirst: jest.fn(() =>
        Promise.resolve({ id: 'act-1', completedAt: null }),
      ),
      create: jest.fn((args: { data: Record<string, unknown> }) =>
        Promise.resolve({ id: 'act-2', ...args.data }),
      ),
      update: jest.fn((args: { data: Record<string, unknown> }) =>
        Promise.resolve({ id: 'act-1', ...args.data }),
      ),
    };
    const members = {
      findMany: jest.fn(() =>
        Promise.resolve([{ id: 'me', displayName: 'ทดสอบ ขาย' }]),
      ),
    };

    // รายการสถานะเป็นข้อมูลของบริษัท — harness ใช้ชุดตั้งต้นชุดเดียวกับที่
    // migration seed ให้ ทำให้ test ยังพูดถึง 'qualified'/'converted' ได้ตามเดิม
    // ทั้งที่โค้ดไม่รู้จักรหัสพวกนั้นแล้ว.
    const rows = DEFAULT_LEAD_STATUSES.map((row, index) => ({
      ...row,
      id: `status-${index}`,
      companyId: 'osd',
    })) as LeadStatusRow[];
    const statuses = {
      listAll: jest.fn(() => Promise.resolve(rows)),
      require: jest.fn((_companyId: string, code: string) => {
        const found = rows.find((row) => row.code === code);
        if (!found) throw new Error(`unknown status ${code}`);
        return Promise.resolve(found);
      }),
      defaultCode: jest.fn(() => Promise.resolve('new')),
      closingCode: jest.fn((_companyId: string, kind: string) =>
        Promise.resolve(
          (
            rows.find((row) => row.kind === kind && row.isSystem) ??
            rows.find((row) => row.kind === kind)
          )?.code ?? 'converted',
        ),
      ),
    };

    // Lead ใบใหม่เปิด instance ของ `lwf-0001` — ยิงแบบไม่รอผล ที่นี่แค่ดักว่าถูกเรียก.
    const workflowSync = { kickLead: jest.fn() };
    const events = { emit: jest.fn(() => Promise.resolve()) };

    const service = new LeadsService(
      leads as never,
      customers as never,
      opportunities as never,
      audit as never,
      transactions as never,
      activities as never,
      members as never,
      statuses as never,
      workflowSync as never,
      { resolveCode: jest.fn(() => Promise.resolve(undefined)) } as never,
      { findFirst: jest.fn(() => Promise.resolve(null)) } as never,
      { updateMany: jest.fn(() => Promise.resolve({ count: 0 })) } as never,
      events as never,
      {
        issueUnused: jest.fn(() => Promise.resolve('LEAD-OSD-000001')),
      } as never,
    );

    return {
      service,
      leads,
      opportunities,
      activities,
      audits,
      workflowSync,
      events,
    };
  }

  it('หน้ารายละเอียด: findOne คืนชื่อผู้รับผิดชอบและชื่อผู้ลงกิจกรรม ไม่ใช่แค่ user id', async () => {
    const { service } = leadHarness();

    const lead = (await service.findOne('lead-1', principal())) as {
      owner: { displayName: string };
      activities: { createdByName: string }[];
    };

    expect(lead.owner.displayName).toBe('ทดสอบ ขาย');
    expect(lead.activities[0].createdByName).toBe('ทดสอบ ขาย');
  });

  it('เลื่อนขั้น pipeline (ติดต่อไม่ได้) → บันทึกสถานะ + audit crm.lead.status_changed', async () => {
    const { service, leads, audits } = leadHarness({ status: 'new' });

    await service.setStatus(
      'lead-1',
      { status: 'cannot_contact' },
      principal(),
    );

    expect(leads.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ status: 'cannot_contact' }),
      }),
    );
    expect(audits.map((a) => a.eventType)).toContain('crm.lead.status_changed');
  });

  it('webhook: เลื่อนขั้นส่ง lead.status_changed ไม่มีข้อมูลติดต่อ; ขั้นเดิมไม่ส่ง', async () => {
    const moved = leadHarness({ status: 'new' });
    await moved.service.setStatus(
      'lead-1',
      { status: 'cannot_contact' },
      principal(),
    );
    expect(moved.events.emit).toHaveBeenCalledWith({
      name: 'lead.status_changed',
      payload: expect.objectContaining({
        lead_id: 'lead-1',
        status: 'cannot_contact',
        previous_status: 'new',
      }),
    });
    const [[event]] = moved.events.emit.mock.calls as unknown as [
      [{ payload: Record<string, unknown> }],
    ];
    expect(event.payload).not.toHaveProperty('email');
    expect(event.payload).not.toHaveProperty('phone');

    const same = leadHarness({ status: 'new' });
    await same.service.setStatus('lead-1', { status: 'new' }, principal());
    expect(same.events.emit).not.toHaveBeenCalled();
  });

  it('ลงกิจกรรมโดยไม่มีกำหนด = บันทึกสิ่งที่ทำแล้ว (ปิดทันที); มีกำหนด = ยังเปิดอยู่', async () => {
    const { service, activities } = leadHarness();

    const logged = (await service.addActivity(
      'lead-1',
      { type: 'call', subject: 'โทรตามใบเสนอราคา' },
      principal(),
    )) as unknown as { completedAt: Date | null; completedBy: string | null };
    expect(logged.completedAt).toBeInstanceOf(Date);
    expect(logged.completedBy).toBe('me');

    const planned = (await service.addActivity(
      'lead-1',
      {
        type: 'meeting',
        subject: 'นัด demo',
        due_at: '2026-09-15T03:00:00.000Z',
      },
      principal(),
    )) as unknown as { completedAt: Date | null; dueAt: Date | null };
    expect(planned.completedAt).toBeNull();
    expect(planned.dueAt).toEqual(new Date('2026-09-15T03:00:00.000Z'));
    expect(activities.create).toHaveBeenCalledTimes(2);
  });

  it('ติ๊กกิจกรรมเสร็จ → completedAt/completedBy; Lead ที่ปิดแล้วลงกิจกรรมไม่ได้', async () => {
    const { service } = leadHarness();

    const done = (await service.updateActivity(
      'lead-1',
      'act-1',
      { completed: true },
      principal(),
    )) as unknown as { completedAt: Date | null; completedBy: string | null };
    expect(done.completedAt).toBeInstanceOf(Date);
    expect(done.completedBy).toBe('me');

    const closed = leadHarness({ status: 'disqualified' });
    await expect(
      closed.service.addActivity(
        'lead-1',
        { type: 'note', subject: 'x' },
        principal(),
      ),
    ).rejects.toMatchObject({ code: 'CONFLICT' });
  });

  it('disqualify: ว่าง = ปลายทางระบบ (disqualified); ระบุ lost ได้; ขั้น open ใช้ไม่ได้', async () => {
    const plain = leadHarness({ status: 'negotiation' });
    await plain.service.disqualify(
      'lead-1',
      { reason: 'ไม่ตรงกลุ่ม' },
      principal(),
    );
    expect(plain.leads.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ status: 'disqualified' }),
      }),
    );

    const lost = leadHarness({ status: 'proposal' });
    await lost.service.disqualify(
      'lead-1',
      { reason: 'แพ้คู่แข่ง', status: 'lost' },
      principal(),
    );
    expect(lost.leads.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ status: 'lost' }),
      }),
    );

    const wrong = leadHarness({ status: 'new' });
    await expect(
      wrong.service.disqualify(
        'lead-1',
        { reason: 'x', status: 'qualified' },
        principal(),
      ),
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
  });

  it('convert สร้างโอกาสการขายผ่าน OpportunitiesService แล้วชี้โอกาสการขาย — Lead ยังไม่ปิด (ปิดตอนลูกค้ายืนยัน/เปิดใบสั่งขาย)', async () => {
    const { service, leads, opportunities } = leadHarness();

    const opportunity = await service.convert(
      'lead-1',
      { customer_id: 'cust-1' },
      principal(),
    );

    expect(opportunity.opportunityCode).toBe('OPP-OSD-000009');
    expect(opportunities.create).toHaveBeenCalledWith(
      expect.objectContaining({ customer_id: 'cust-1' }),
      expect.anything(),
      { fromLeadId: 'lead-1' },
    );
    expect(leads.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          convertedOpportunityId: 'opportunity-9',
        }),
      }),
    );
    const written = (
      leads.update.mock.calls as unknown as [{ data: { status?: string } }][]
    )[0][0];
    expect(written.data.status).toBeUndefined();
  });

  it('convert ลงเวลาที่แปลง (convertedAt) พร้อมกับชี้โอกาสการขาย', async () => {
    const { service, leads } = leadHarness();

    await service.convert('lead-1', { customer_id: 'cust-1' }, principal());

    const written = (
      leads.update.mock.calls as unknown as [{ data: { convertedAt?: Date } }][]
    )[0][0];
    expect(written.data.convertedAt).toBeInstanceOf(Date);
  });

  it('สร้าง Lead: ออกรหัส LEAD จาก run number แล้วเขียนมือถือ/รายละเอียดแหล่งที่มา/ผู้ตัดสินใจ', async () => {
    const { service, leads, audits } = leadHarness();

    await service.create(
      {
        name: 'บริษัท ใหม่ จำกัด',
        mobile: ' 0891234567 ',
        source_code: 'event',
        source_detail: 'Trade Show',
        contact_is_decision_maker: true,
      },
      principal(),
    );

    expect(leads.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        leadCode: 'LEAD-OSD-000001',
        mobile: '0891234567',
        sourceDetail: 'Trade Show',
        contactIsDecisionMaker: true,
      }),
    });
    expect(audits).toContainEqual(
      expect.objectContaining({
        eventType: 'crm.lead.created',
        after: expect.objectContaining({ leadCode: 'LEAD-OSD-000001' }),
      }),
    );
  });

  it('แก้ Lead ด้วย field เดียว: ไม่แตะธงผู้ตัดสินใจและมือถือที่ไม่ได้ส่งมา', async () => {
    const { service, leads } = leadHarness();

    await service.update(
      'lead-1',
      { source_detail: 'Seminar' } as never,
      principal(),
    );

    const written = (
      leads.update.mock.calls as unknown as [
        { data: Record<string, unknown> },
      ][]
    )[0][0];
    expect(written.data.sourceDetail).toBe('Seminar');
    expect(written.data).not.toHaveProperty('contactIsDecisionMaker');
    expect(written.data).not.toHaveProperty('mobile');
  });

  it('Lead ที่แปลงแล้วแต่ยังเปิดอยู่ convert ซ้ำไม่ได้ — ไม่เกิดโอกาสการขายใบที่สอง', async () => {
    const { service, opportunities } = leadHarness({
      convertedOpportunityId: 'opportunity-1',
    });

    await expect(
      service.convert('lead-1', { customer_id: 'cust-1' }, principal()),
    ).rejects.toMatchObject({
      code: 'CONFLICT',
      details: [{ field: 'converted_opportunity_id', reason: 'converted' }],
    });
    expect(opportunities.create).not.toHaveBeenCalled();
  });

  it('webhook: convert ส่ง lead.converted พร้อมโอกาสการขายที่เกิด', async () => {
    const { service, events } = leadHarness();

    await service.convert('lead-1', { customer_id: 'cust-1' }, principal());

    expect(events.emit).toHaveBeenCalledWith({
      name: 'lead.converted',
      payload: expect.objectContaining({
        lead_id: 'lead-1',
        status: 'qualified',
        opportunity_id: 'opportunity-9',
        opportunity_code: 'OPP-OSD-000009',
      }),
    });
  });

  it('intake data: merge แยก key ที่เขียนกับ key ที่เป็น null (ลบ) — audit เก็บแค่ชื่อ key', async () => {
    const { service, leads, audits, events } = leadHarness({ status: 'new' });

    await service.updateIntakeData(
      'lead-1',
      { data: { budget: '3M', old: null } },
      principal(),
    );

    expect(leads.mergeIntakeData).toHaveBeenCalledWith(
      'lead-1',
      { budget: '3M' },
      ['old'],
      expect.any(String),
    );
    const audit = audits.find(
      (a) => a.eventType === 'crm.lead.intake_updated',
    ) as unknown as { after: unknown };
    expect(audit.after).toEqual({ keys: ['budget', 'old'], replace: false });
    expect(events.emit).toHaveBeenCalledWith({
      name: 'lead.intake_updated',
      payload: expect.objectContaining({ changed_fields: ['budget', 'old'] }),
    });
  });

  it('intake data: replace เขียนทับทั้งก้อน ไม่ผ่าน merge', async () => {
    const { service, leads } = leadHarness({ status: 'new' });

    await service.updateIntakeData(
      'lead-1',
      { data: { a: 1 }, replace: true },
      principal(),
    );

    expect(leads.mergeIntakeData).not.toHaveBeenCalled();
    expect(leads.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ intakeData: { a: 1 } }),
      }),
    );
  });

  it('intake data: เกิน 16 KB = 422, Lead ปิดแล้ว = 409, PATCH :id ส่ง intake_data = 422', async () => {
    const open = leadHarness({ status: 'new' });
    await expect(
      open.service.updateIntakeData(
        'lead-1',
        { data: { blob: 'x'.repeat(17 * 1024) } },
        principal(),
      ),
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    await expect(
      open.service.update(
        'lead-1',
        { intake_data: { a: 1 } } as never,
        principal(),
      ),
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });

    const closed = leadHarness({ status: 'converted' });
    await expect(
      closed.service.updateIntakeData(
        'lead-1',
        { data: { a: 1 } },
        principal(),
      ),
    ).rejects.toMatchObject({ code: 'CONFLICT' });
  });

  it('AI (service account) convert: โอกาสการขายไปอยู่กับเจ้าของ Lead; ใบกองกลาง = 409', async () => {
    const robot = {
      ...principal([
        'integration.crm.lead.read.all',
        'integration.crm.lead.convert',
      ]),
      userId: 'svc-ai',
      orgUnitId: null,
      isServiceAccount: true,
    } as unknown as Principal;

    const owned = leadHarness({ ownerUserId: 'seller-1' });
    await owned.service.convert('lead-1', { customer_id: 'cust-1' }, robot);
    expect(owned.opportunities.create).toHaveBeenCalledWith(
      expect.anything(),
      robot,
      {
        fromLeadId: 'lead-1',
        owner: { userId: 'seller-1', orgUnitId: 'unit-sales' },
      },
    );

    const pool = leadHarness({ ownerUserId: null });
    await expect(
      pool.service.convert('lead-1', { customer_id: 'cust-1' }, robot),
    ).rejects.toMatchObject({ code: 'CONFLICT' });
    expect(pool.opportunities.create).not.toHaveBeenCalled();
  });

  it('Lead ที่ปิดแล้ว convert ซ้ำไม่ได้', async () => {
    const { service } = leadHarness({ status: 'converted' });

    await expect(
      service.convert('lead-1', { customer_id: 'cust-1' }, principal()),
    ).rejects.toMatchObject({ code: 'CONFLICT' });
  });
});
