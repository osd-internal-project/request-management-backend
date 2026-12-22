import type { Principal } from '@request-management/share';
import { RunNumberAdminController } from './run-number-admin.controller';
import { RunNumberCatalogService } from './run-number-catalog.service';
import { RunNumberService } from './run-number.service';
import { RunNumberSettingsService } from './run-number-settings.service';

type Row = Record<string, unknown>;

const NOW = new Date('2026-12-22T05:00:00Z');

function principal(prefix = 'OSD'): Principal {
  return {
    userId: 'user-1',
    username: 'admin',
    activeCompanyId: 'company-osd',
    companies: [{ id: 'company-osd', docPrefix: prefix }],
    permissions: ['admin.run-number.manage'],
    isServiceAccount: false,
  } as unknown as Principal;
}

function setting(over: Row): Row {
  const row = { scopeKey: '*', ...over } as {
    docType: string;
    scopeKey: string;
  };

  return {
    id: `${row.docType}/${row.scopeKey}`,
    companyId: 'company-osd',
    scopeKey: '*',
    seqPadding: 4,
    startNumber: 1,
    resetPeriod: 'none',
    active: true,
    ...over,
  };
}

/** repo ที่กรองตาม `where` แบบเท่ากันตรง ๆ และ `in`. */
function build(rows: Row[], counters: Row[] = []) {
  const match = (row: Row, where: Row) =>
    Object.entries(where).every(([key, want]) =>
      typeof want === 'object' && want !== null && 'in' in want
        ? (want as { in: unknown[] }).in.includes(row[key])
        : row[key] === want,
    );
  const settingRepo = {
    findMany: jest.fn(({ where }: { where: Row }) =>
      Promise.resolve(rows.filter((row) => match(row, where))),
    ),
    findFirst: jest.fn(({ where }: { where: Row }) =>
      Promise.resolve(rows.find((row) => match(row, where)) ?? null),
    ),
    create: jest.fn(({ data }: { data: Row }) =>
      Promise.resolve({ id: 'new', ...data }),
    ),
    update: jest.fn(({ data }: { data: Row }) => Promise.resolve(data)),
    count: jest.fn(() => Promise.resolve(1)),
  };
  const counterRepo = {
    findMany: jest.fn(() => Promise.resolve(counters)),
    findFirst: jest.fn(() => Promise.resolve(null)),
  };
  const queryRaw = jest.fn(() => Promise.resolve([{ lastSeq: 1 }]));
  const transactions = {
    execute: jest.fn((work: (client: unknown) => Promise<unknown>) =>
      work({ $queryRaw: queryRaw }),
    ),
  };
  const audit = { record: jest.fn(() => Promise.resolve()) };
  const numbers = new RunNumberService(
    settingRepo as never,
    counterRepo as never,
    transactions as never,
  );
  const settings = new RunNumberSettingsService(
    settingRepo as never,
    audit as never,
    transactions as never,
  );
  const defaultsUsed: { resourceId: string; createdAt: Date }[] = [];
  const auditLogs = {
    count: jest.fn(() => Promise.resolve(defaultsUsed.length)),
    findMany: jest.fn(() => Promise.resolve(defaultsUsed)),
  };
  const catalog = new RunNumberCatalogService(
    settingRepo as never,
    counterRepo as never,
    auditLogs as never,
  );

  return {
    numbers,
    settings,
    catalog,
    settingRepo,
    auditLogs,
    defaultsUsed,
    queryRaw,
    controller: new RunNumberAdminController(settings, numbers, catalog),
  };
}

function fileContext(scopeKey: string) {
  return {
    companyId: 'company-osd',
    docType: 'FILE' as const,
    scopeKey,
    companyPrefix: 'OSD',
    companyCode: 'OSD',
    at: NOW,
  };
}

describe('หน้าตั้งค่าแสดงครบทุกกลุ่ม', () => {
  it('แสดง 19 กลุ่มแม้ยังไม่มีใครตั้งอะไรเลย', async () => {
    const { areas, unused } = await build([]).catalog.catalog(principal(), NOW);

    const groups = areas.flatMap((area) => area.groups);
    expect(groups).toHaveLength(19);
    expect(unused).toEqual([]);
    const request = groups[0];
    expect(request.entries[0]).toMatchObject({
      label: 'เลขคำขอ',
      settingId: null,
      format: { source: 'default' },
    });
    // ไฟล์ไม่มีค่าเริ่มต้น: ผู้ใช้ตั้งเอง
    expect(request.entries[1]).toMatchObject({
      label: 'ไฟล์ของคำขอ',
      settingId: null,
      format: null,
    });
  });

  it('บอกเลข default ที่ออกตอนระบบล่มใน 7 วัน ของบริษัทนี้เท่านั้น', async () => {
    const h = build([]);
    const used = { resourceId: 'REQ-OSD-X261222-213305-7K2F', createdAt: NOW };
    h.defaultsUsed.push(used);

    const { outage } = await h.catalog.catalog(principal(), NOW);

    expect(outage).toEqual({
      count: 1,
      latest: [{ number: used.resourceId, at: NOW }],
    });
    expect(h.auditLogs.count).toHaveBeenCalledWith({
      where: {
        companyId: 'company-osd',
        eventType: 'run_number.default_used',
        createdAt: { gte: new Date(NOW.getTime() - 7 * 86_400_000) },
      },
    });
  });

  it('วางรูปแบบเฉพาะประเภทไว้ใต้เลขคำขอ และไฟล์ไว้ใต้เจ้าของ', async () => {
    const { areas } = await build([
      setting({ docType: 'REQUEST', pattern: 'REQ-{TYPE}-{SEQ}' }),
      setting({ docType: 'REQUEST', scopeKey: 'HR-01', pattern: 'HR-{SEQ}' }),
      setting({ docType: 'FILE', scopeKey: 'LEAD', pattern: 'LF-{SEQ}' }),
    ]).catalog.catalog(principal(), NOW);

    expect(areas[0].groups[0].entries[0].overrides).toMatchObject([
      {
        scopeKey: 'HR-01',
        format: { pattern: 'HR-{SEQ}', source: 'setting' },
      },
    ]);
    const lead = areas
      .flatMap((area) => area.groups)
      .find((group) => group.code === 'LEAD');
    expect(lead?.entries[1].format?.pattern).toBe('LF-{SEQ}');
  });

  it('แถวที่ปิดไว้แสดงรูปแบบที่ใช้จริง ไม่ใช่รูปแบบที่ปิด', async () => {
    const { areas } = await build([
      setting({ docType: 'CUSTOMER', pattern: 'OFF-{SEQ}', active: false }),
    ]).catalog.catalog(principal(), NOW);

    const customer = areas
      .flatMap((area) => area.groups)
      .find((group) => group.code === 'CUSTOMER');
    expect(customer?.entries[0]).toMatchObject({
      settingId: 'CUSTOMER/*',
      format: { pattern: 'CUS-{COMPANY_PREFIX}-{SEQ}', source: 'default' },
    });
  });

  it('แถวที่ไม่มีจุดไหนใช้ไม่หายไปเงียบ ๆ', async () => {
    const { unused } = await build([
      setting({ docType: 'CUSTOMER', scopeKey: 'HR-01', pattern: 'X-{SEQ}' }),
    ]).catalog.catalog(principal(), NOW);

    expect(unused).toMatchObject([{ id: 'CUSTOMER/HR-01' }]);
  });

  it('บอกว่ารอบนี้ออกเลขไปแล้ว นับรวมทุกประเภทของคำขอ', async () => {
    const rows = [
      setting({
        docType: 'REQUEST',
        pattern: 'REQ-{TYPE}-{YYMM}{SEQ}',
        resetPeriod: 'monthly',
      }),
    ];
    const issued = async (periodKey: string) =>
      (
        await build(rows, [
          { docType: 'REQUEST', scopeKey: 'HR-01', periodKey },
        ]).catalog.catalog(principal(), NOW)
      ).areas[0].groups[0].entries[0].issuedThisPeriod;

    await expect(issued('202612')).resolves.toBe(true);
    await expect(issued('202611')).resolves.toBe(false);
  });
});

describe('เลขของไฟล์', () => {
  it('ยังไม่ตั้งรูปแบบ: ตอบรหัสเฉพาะ และไม่กินลำดับ', async () => {
    const { numbers, queryRaw } = build([]);

    await expect(numbers.issue(fileContext('REQUEST'))).rejects.toMatchObject({
      code: 'RUN_NUMBER_NOT_CONFIGURED',
    });
    expect(queryRaw).not.toHaveBeenCalled();
  });

  it('ตั้งแล้วออกเลขตามรูปแบบของกลุ่มนั้น', async () => {
    const { numbers } = build([
      setting({
        docType: 'FILE',
        scopeKey: 'REQUEST',
        pattern: 'REQF-{COMPANY_PREFIX}-{YYMM}{SEQ}',
        resetPeriod: 'monthly',
      }),
    ]);

    await expect(numbers.issue(fileContext('REQUEST'))).resolves.toMatchObject({
      number: 'REQF-OSD-26120001',
    });
    await expect(numbers.issue(fileContext('LEAD'))).rejects.toMatchObject({
      code: 'RUN_NUMBER_NOT_CONFIGURED',
    });
  });

  it.each(['*', 'CUSTOMER', 'NOPE'])(
    'ตั้งรูปแบบไฟล์ให้ "%s" ไม่ได้ เพราะไม่มีที่แนบไฟล์',
    async (scope) => {
      const { settings, settingRepo } = build([]);

      await expect(
        settings.create(
          { doc_type: 'FILE', scope_key: scope, pattern: 'F-{SEQ}' },
          principal(),
        ),
      ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
      expect(settingRepo.create).not.toHaveBeenCalled();
    },
  );

  it('สองกลุ่มใช้รูปแบบที่ออกเลขเหมือนกันไม่ได้ ทั้งตอนสร้างและแก้', async () => {
    const rows = [
      setting({ docType: 'FILE', scopeKey: 'LEAD', pattern: 'F-{YYMM}{SEQ}' }),
      setting({ docType: 'FILE', scopeKey: 'CONTRACT', pattern: 'C-{SEQ}' }),
    ];
    const { settings } = build(rows);

    await expect(
      settings.create(
        { doc_type: 'FILE', scope_key: 'REQUEST', pattern: 'F-{YY}{MM}{SEQ}' },
        principal(),
      ),
    ).rejects.toMatchObject({ message: 'รูปแบบนี้ซ้ำกับไฟล์ของ Lead' });
    await expect(
      settings.update(
        'FILE/CONTRACT',
        { pattern: 'F-{YYMM}{SEQ}' },
        principal(),
      ),
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    // บันทึกแถวเดิมด้วยรูปแบบเดิมต้องได้
    await expect(
      settings.update('FILE/LEAD', { seq_padding: 6 }, principal()),
    ).resolves.toBeDefined();
  });
});

describe('ตัวอย่างเลขบนหน้าตั้งค่า', () => {
  it('ใช้คำนำหน้าของบริษัทที่ทำงานอยู่ ไม่ใช่ OSD ตายตัว', async () => {
    const { controller } = build([]);

    await expect(
      controller.preview(
        { doc_type: 'CUSTOMER', pattern: 'CUS-{COMPANY_PREFIX}-{SEQ}' },
        principal('DCALL'),
      ),
    ).resolves.toMatchObject({ number: 'CUS-DCALL-0001' });
  });

  it('แถวทุกประเภทแสดงรหัสตัวอย่าง ไม่ใช่ *', async () => {
    const { controller } = build([]);
    const pattern = 'REQ-{TYPE}-{SEQ}';

    await expect(
      controller.preview({ doc_type: 'REQUEST', pattern }, principal()),
    ).resolves.toMatchObject({ number: 'REQ-PS01-0001' });
    await expect(
      controller.preview(
        { doc_type: 'REQUEST', scope_key: 'HR-01', pattern },
        principal(),
      ),
    ).resolves.toMatchObject({ number: 'REQ-HR-01-0001' });
  });
});
