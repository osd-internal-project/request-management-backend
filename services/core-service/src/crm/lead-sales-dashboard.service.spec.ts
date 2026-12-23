import type { Principal } from '@request-management/share';
import {
  effectiveActivityStatus,
  leadStageOf,
  LeadSalesDashboardService,
  parseReportingPeriod,
  weekStarts,
} from './lead-sales-dashboard.service';

// จันทร์ 14 ธ.ค. 2026 10:00 เวลาไทย.
const NOW = new Date('2026-12-14T03:00:00Z');
const DAY = 86_400_000;
const ago = (days: number) => new Date(NOW.getTime() - days * DAY);

function principal(permissions: string[] = ['crm.lead.read']): Principal {
  return {
    userId: 'u-somchai',
    username: 'somchai',
    displayName: 'สมชาย',
    activeCompanyId: 'company-osd',
    permissions,
    ledUnitIds: [],
    scopedUnitIds: [],
    isServiceAccount: false,
  } as unknown as Principal;
}

const STATUSES = [
  { code: 'new', nameTh: 'ใหม่', kind: 'open', color: 'blue' },
  {
    code: 'cannot_contact',
    nameTh: 'ติดต่อไม่ได้',
    kind: 'open',
    color: 'default',
  },
  { code: 'contacted', nameTh: 'ติดต่อแล้ว', kind: 'open', color: 'cyan' },
  { code: 'qualified', nameTh: 'Qualified', kind: 'open', color: 'green' },
  { code: 'proposal', nameTh: 'Proposal', kind: 'open', color: 'geekblue' },
  { code: 'negotiation', nameTh: 'Negotiation', kind: 'open', color: 'gold' },
  { code: 'converted', nameTh: 'Won', kind: 'won', color: 'green' },
  { code: 'lost', nameTh: 'Lost', kind: 'lost', color: 'volcano' },
  { code: 'disqualified', nameTh: 'คัดออก', kind: 'lost', color: 'red' },
];

function lead(id: string, status: string, over: object = {}) {
  return {
    id,
    leadCode: `LEAD-${id}`,
    name: `บริษัท ${id}`,
    status,
    sourceCode: null,
    ownerUserId: 'u-somchai',
    createdAt: ago(100),
    projectRevenue: null,
    convertedOpportunity: null,
    ...over,
  };
}

function activity(id: string, leadId: string, over: object = {}) {
  return {
    id,
    leadId,
    type: 'call',
    subject: `กิจกรรม ${id}`,
    outcome: null,
    dueAt: null,
    completedAt: null,
    createdAt: ago(1),
    ...over,
  };
}

interface FindArgs {
  where: Record<string, unknown>;
  select: Record<string, unknown>;
  take?: number;
}

function harness(data: {
  leads: ReturnType<typeof lead>[];
  rollups?: object[];
  weekly?: object[];
  activities?: ReturnType<typeof activity>[];
  overdue?: { leadId: string }[];
}) {
  const leadFinds: FindArgs[] = [];
  const activityFinds: FindArgs[] = [];
  const leads = {
    findMany: jest.fn((args: FindArgs) => {
      leadFinds.push(args);
      return Promise.resolve(data.leads);
    }),
  };
  const activities = {
    rollupByLead: jest.fn(() => Promise.resolve(data.rollups ?? [])),
    weeklyDone: jest.fn(() => Promise.resolve(data.weekly ?? [])),
    findMany: jest.fn((args: FindArgs) => {
      activityFinds.push(args);
      // คำถาม "เกินกำหนดทั้งหมด" เลือกแค่ leadId
      if (!args.select.id) return Promise.resolve(data.overdue ?? []);
      return Promise.resolve(data.activities ?? []);
    }),
  };
  const leadStatuses = { listAll: jest.fn(() => Promise.resolve(STATUSES)) };
  const members = {
    findMany: jest.fn(() =>
      Promise.resolve([
        { id: 'u-somchai', displayName: 'สมชาย' },
        { id: 'u-malee', displayName: 'มาลี' },
      ]),
    ),
  };
  const service = new LeadSalesDashboardService(
    leads as never,
    activities as never,
    leadStatuses as never,
    members as never,
  );
  return { service, leads, activities, leadFinds, activityFinds };
}

describe('leadStageOf', () => {
  it('ปลายทางตัดสินจากชนิดของสถานะ ไม่ใช่ชื่อ', () => {
    expect(leadStageOf('converted', 'won')).toBe('won');
    expect(leadStageOf('lost', 'lost')).toBe('lost');
    expect(leadStageOf('price_too_high', 'lost')).toBe('lost');
  });

  it('คัดออกไม่ใช่การแพ้ดีล และรหัสที่ไม่รู้จักเป็น other', () => {
    expect(leadStageOf('disqualified', 'lost')).toBe('other');
    expect(leadStageOf('cannot_contact', 'open')).toBe('other');
  });

  it('ขั้นที่ยังเปิดดูจากรหัส', () => {
    expect(leadStageOf('new', 'open')).toBe('new');
    expect(leadStageOf('contacted', 'open')).toBe('contacted');
    expect(leadStageOf('qualified', 'open')).toBe('qualified');
    expect(leadStageOf('proposal', 'open')).toBe('proposal');
    expect(leadStageOf('negotiation', 'open')).toBe('negotiation');
  });

  it('สถานะที่ไม่อยู่ในชุดของบริษัทยังจัดขั้นได้จากรหัส', () => {
    expect(leadStageOf('converted')).toBe('won');
    expect(leadStageOf('lost')).toBe('lost');
  });
});

describe('effectiveActivityStatus', () => {
  it('ทำแล้ว = completed แม้เลยวันนัด', () => {
    expect(
      effectiveActivityStatus({ completedAt: ago(1), dueAt: ago(5) }, NOW),
    ).toBe('completed');
  });

  it('นัดวันนี้ (เวลาไทย) ยังไม่เกินกำหนด เมื่อวานเกิน', () => {
    // 00:30 เวลาไทยของวันนี้ = ก่อน NOW แต่ยังเป็นวันเดียวกัน
    const earlierToday = new Date('2026-12-13T17:30:00Z');
    const yesterday = new Date('2026-12-13T16:30:00Z');
    expect(
      effectiveActivityStatus({ completedAt: null, dueAt: earlierToday }, NOW),
    ).toBe('pending');
    expect(
      effectiveActivityStatus({ completedAt: null, dueAt: yesterday }, NOW),
    ).toBe('overdue');
  });
});

describe('weekStarts', () => {
  it('16 สัปดาห์ เริ่มวันจันทร์ตามเวลาไทย จบที่สัปดาห์นี้', () => {
    const weeks = weekStarts(NOW);
    expect(weeks).toHaveLength(16);
    expect(weeks[15]).toBe('2026-12-14');
    expect(weeks[0]).toBe('2026-08-31');
  });

  it('อาทิตย์ 23:30 UTC เป็นวันจันทร์ของไทยแล้ว', () => {
    expect(weekStarts(new Date('2026-12-13T23:30:00Z'))[15]).toBe('2026-12-14');
    expect(weekStarts(new Date('2026-12-13T16:30:00Z'))[15]).toBe('2026-12-07');
  });
});

describe('parseReportingPeriod', () => {
  it('ไม่ส่งทั้งคู่ = ไม่มีช่วง', () => {
    expect(parseReportingPeriod(undefined, undefined, NOW)).toBeNull();
  });

  it('ส่งข้างเดียวไม่รับ', () => {
    expect(() => parseReportingPeriod('2026-12-01', undefined, NOW)).toThrow();
  });

  it('วันไทยนับรวมสองปลาย', () => {
    const period = parseReportingPeriod('2026-12-14', '2026-12-20', NOW)!;
    expect(period.start.toISOString()).toBe('2026-12-13T17:00:00.000Z');
    expect(period.end.toISOString()).toBe('2026-12-20T17:00:00.000Z');
  });

  it('กลับหัวไม่รับ', () => {
    expect(() =>
      parseReportingPeriod('2026-12-20', '2026-12-14', NOW),
    ).toThrow();
  });
});

describe('LeadSalesDashboardService', () => {
  const leads = [
    lead('a', 'new'),
    lead('b', 'contacted'),
    lead('c', 'proposal', { projectRevenue: '100000' }),
    lead('d', 'negotiation', {
      projectRevenue: '1',
      convertedOpportunity: { amount: '200000' },
      ownerUserId: 'u-malee',
    }),
    lead('e', 'converted', { sourceCode: 'event' }),
    lead('f', 'lost'),
    lead('g', 'disqualified'),
    lead('h', 'qualified', { sourceCode: 'Event', ownerUserId: null }),
  ];
  const rollups = [
    // b: ติดต่อล่าสุด 20 วันก่อน → ต้องติดตามด่วน
    {
      leadId: 'b',
      total: 3,
      last30: 1,
      prev30: 2,
      meetings: 1,
      meetings30: 0,
      lastAt: ago(20),
      lastSubject: 'โทรตาม',
      lastDetail: 'ก'.repeat(400),
      nextSubject: null,
      nextDueAt: null,
    },
    {
      leadId: 'c',
      total: 2,
      last30: 2,
      prev30: 0,
      meetings: 1,
      meetings30: 1,
      lastAt: ago(2),
      lastSubject: 'ส่งข้อเสนอ',
      lastDetail: null,
      nextSubject: 'นัดเดโม',
      nextDueAt: new Date(NOW.getTime() + 3 * DAY),
    },
  ];

  it('SCOPE-02: Lead และกิจกรรมถูกกรองด้วยขอบเขตเดียวกับหน้ารายการ', async () => {
    const h = harness({ leads });
    await h.service.overview({}, principal(), NOW);

    const scope = h.leadFinds[0].where;
    expect(scope).toMatchObject({ companyId: 'company-osd' });
    expect(JSON.stringify(scope)).toContain('"ownerUserId":"u-somchai"');
    for (const find of h.activityFinds) expect(find.where.lead).toEqual(scope);
  });

  it('crm.lead.read.all เห็นทั้งบริษัท', async () => {
    const h = harness({ leads });
    await h.service.overview(
      {},
      principal(['crm.lead.read', 'crm.lead.read.all']),
      NOW,
    );
    expect(h.leadFinds[0].where).toEqual({ companyId: 'company-osd' });
  });

  it('KPI: active, pipeline ถ่วงน้ำหนัก, ชนะ/แพ้, ติดตามด่วน, อีเวนต์', async () => {
    const h = harness({ leads, rollups });
    const { kpis } = await h.service.overview({}, principal(), NOW);

    expect(kpis.total_leads).toBe(8);
    // contacted + proposal + negotiation + qualified
    expect(kpis.active_customers).toBe(4);
    expect(kpis.pipeline_count).toBe(2);
    // มูลค่าดีลที่แปลงแล้วชนะมูลค่าคาดการณ์บน Lead
    expect(kpis.pipeline_value).toBe(300000);
    expect(kpis.pipeline_weighted).toBe(100000 * 0.6 + 200000 * 0.8);
    expect(kpis.won).toBe(1);
    // disqualified ไม่นับเป็นแพ้
    expect(kpis.lost).toBe(1);
    expect(kpis.win_rate).toBe(50);
    expect(kpis.activity_30).toBe(3);
    expect(kpis.activity_prev_30).toBe(2);
    expect(kpis.activity_change_pct).toBe(50);
    // b (20 วัน), d และ h (ไม่เคยติดต่อ นับจากวันรับ Lead 100 วัน)
    expect(kpis.urgent_follow_up).toBe(3);
    expect(kpis.never_contacted_new).toBe(1);
    // รหัสแหล่งที่มาไม่สนตัวพิมพ์
    expect(kpis.event_leads).toBe(2);
    expect(kpis.event_opportunities).toBe(2);
  });

  it('ตัวกรองเจ้าของแคบลง แต่เทียบรายคนยังครบทุกคน', async () => {
    const h = harness({ leads, rollups });
    const view = await h.service.overview(
      { owner_id: 'u-malee' },
      principal(),
      NOW,
    );

    expect(view.owner_id).toBe('u-malee');
    expect(view.kpis.total_leads).toBe(1);
    expect(view.performance.map((row) => row.owner_id).sort()).toEqual([
      'u-malee',
      'u-somchai',
      'unassigned',
    ]);
    // กองกลางอยู่ท้าย ไม่มีชื่อ
    expect(view.owners[view.owners.length - 1]).toEqual({
      id: 'unassigned',
      name: null,
    });
  });

  it('เจ้าของนอกขอบเขตถูกเมิน ไม่ใช่ผลว่าง', async () => {
    const h = harness({ leads });
    const view = await h.service.overview(
      { owner_id: 'u-someone-else' },
      principal(),
      NOW,
    );
    expect(view.owner_id).toBeNull();
    expect(view.kpis.total_leads).toBe(8);
  });

  it('Sales Overview ไม่ส่งรายการทำงาน, หน้าผู้บริหารไม่ส่งรายคน', async () => {
    const h = harness({ leads, rollups });
    const overview = await h.service.overview({}, principal(), NOW);
    const executive = await h.service.executive({}, principal(), NOW);

    expect(overview).not.toHaveProperty('follow_ups');
    expect(overview).not.toHaveProperty('activity_tracker');
    expect(executive).not.toHaveProperty('performance');
    expect(executive).not.toHaveProperty('pipeline');
    expect(executive).not.toHaveProperty('visits');
    expect(executive.kpis).toEqual(overview.kpis);
  });

  it('Follow-up: เรียงจากเงียบนานสุด ตัดบันทึกยาว และนับงานเกินกำหนดตามเจ้าของ', async () => {
    const h = harness({
      leads,
      rollups,
      overdue: [{ leadId: 'b' }, { leadId: 'd' }, { leadId: 'gone' }],
    });
    const all = await h.service.followUp({}, principal(), NOW);

    expect(all.follow_ups.map((row) => row.id)).toEqual(['d', 'h', 'b']);
    const b = all.follow_ups.find((row) => row.id === 'b')!;
    expect(b.days_since_contact).toBe(20);
    expect(Array.from(b.last_notes!)).toHaveLength(301);
    expect(all.overdue_activities_total).toBe(2);
    expect(all.period).toBeNull();

    const mine = await h.service.followUp(
      { owner_id: 'u-malee' },
      principal(),
      NOW,
    );
    expect(mine.overdue_activities_total).toBe(1);
  });

  it('ช่วงรายงานจำกัดกิจกรรมด้วยวันนัด ไม่มีวันนัดใช้วันที่บันทึก', async () => {
    const h = harness({ leads });
    const view = await h.service.weeklySummary(
      { from: '2026-12-14', to: '2026-12-20' },
      principal(),
      NOW,
    );

    expect(view.period).toEqual({ from: '2026-12-14', to: '2026-12-20' });
    const start = new Date('2026-12-13T17:00:00.000Z');
    const end = new Date('2026-12-20T17:00:00.000Z');
    expect(h.activityFinds.map((find) => find.where.OR)).toContainEqual([
      { dueAt: { gte: start, lt: end } },
      { dueAt: null, createdAt: { gte: start, lt: end } },
    ]);
  });

  it('การเข้าพบ: meeting กับ visit, ทำแล้วมองย้อนหลัง นัดไว้มองไปข้างหน้า เกินกำหนดไม่นับ', async () => {
    const h = harness({
      leads,
      activities: [
        activity('1', 'b', {
          type: 'visit',
          completedAt: ago(3),
          createdAt: ago(3),
        }),
        activity('2', 'c', {
          type: 'meeting',
          dueAt: new Date(NOW.getTime() + 5 * DAY),
        }),
        activity('3', 'c', { type: 'meeting', dueAt: ago(4) }),
        activity('4', 'b', {
          type: 'meeting',
          completedAt: ago(10),
          createdAt: ago(10),
        }),
        activity('5', 'b', { type: 'call', completedAt: ago(1) }),
      ],
    });
    const { visits } = await h.service.overview({}, principal(), NOW);

    const week = visits.periods.find((period) => period.days === 7)!;
    expect(week.done).toBe(1);
    expect(week.prev_done).toBe(1);
    expect(week.change_pct).toBe(0);
    expect(week.upcoming).toBe(1);
    // active 4 ใบ เข้าพบแล้ว 1
    expect(week.active_no_visit).toBe(3);
    expect(visits.upcoming.map((item) => item.id)).toEqual(['2']);
    expect(visits.recent.map((item) => item.id)).toEqual(['1', '4']);

    const tracker = (await h.service.followUp({}, principal(), NOW))
      .activity_tracker;
    expect(tracker.find((item) => item.id === '3')!.status).toBe('overdue');
  });

  it('กราฟรายสัปดาห์: 16 ช่อง visit นับเป็นการเข้าพบ ตามตัวกรองเจ้าของ', async () => {
    const weekly = [
      { week: '2026-12-14', type: 'call', leadId: 'b', count: 2 },
      { week: '2026-12-14', type: 'visit', leadId: 'd', count: 1 },
      { week: '2026-12-07', type: 'line', leadId: 'b', count: 4 },
      { week: '2020-01-06', type: 'call', leadId: 'b', count: 9 },
    ];
    const h = harness({ leads, weekly });
    const all = (await h.service.executive({}, principal(), NOW))
      .weekly_activity;

    expect(all).toHaveLength(16);
    expect(all[15]).toEqual({
      week_start: '2026-12-14',
      call: 2,
      meeting: 1,
      email: 0,
      other: 0,
      total: 3,
    });
    expect(all[14].other).toBe(4);

    const malee = (
      await h.service.executive({ owner_id: 'u-malee' }, principal(), NOW)
    ).weekly_activity;
    expect(malee[15].total).toBe(1);
  });

  it('ไม่มี Lead ในขอบเขต — ทุกส่วนว่าง ไม่พัง', async () => {
    const h = harness({ leads: [] });
    const view = await h.service.overview({}, principal(), NOW);
    expect(view.kpis.total_leads).toBe(0);
    expect(view.kpis.win_rate).toBeNull();
    expect(view.owners).toEqual([]);
  });
});
