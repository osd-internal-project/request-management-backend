import type { Principal } from '@request-management/share';
import { CoordinationSettingsService } from './coordination-settings.service';

const actor = { userId: 'admin', activeCompanyId: 'osd' } as Principal;

/** ตารางจำลอง: `count` ตอบตามลำดับที่ตั้งไว้ แล้วตอบ 0. */
function table(row: object | null = null, counts: number[] = []) {
  const queue = [...counts];
  return {
    findFirst: jest.fn(() => Promise.resolve(row)),
    findMany: jest.fn((): Promise<object[]> => Promise.resolve([])),
    count: jest.fn((_args: object) => Promise.resolve(queue.shift() ?? 0)),
    create: jest.fn(({ data }: { data: object }) =>
      Promise.resolve({ id: 'new', ...data }),
    ),
    createMany: jest.fn(),
    update: jest.fn(({ data }: { data: object }) =>
      Promise.resolve({ id: 'x', ...data }),
    ),
    updateMany: jest.fn(),
  };
}

function build(tables: Partial<Record<string, ReturnType<typeof table>>> = {}) {
  const all = {
    options: tables.options ?? table(),
    jobTypes: tables.jobTypes ?? table(),
    workTypes: tables.workTypes ?? table(),
    symptoms: tables.symptoms ?? table(),
    products: tables.products ?? table(),
  };
  const audit = { record: jest.fn(() => Promise.resolve()) };
  const transactions = {
    execute: jest.fn((work: (tx: string) => unknown) => work('tx')),
  };
  const service = new CoordinationSettingsService(
    all.options as never,
    all.jobTypes as never,
    all.workTypes as never,
    all.symptoms as never,
    all.products as never,
    audit as never,
    transactions as never,
  );
  return { service, audit, ...all };
}

const refused = (code: string, reason: string) => ({
  code,
  details: [expect.objectContaining({ reason }) as object],
});

describe('ตั้งค่าการประสานงาน', () => {
  it('เพิ่มตัวเลือกต่อท้ายชุด และเขียน audit ใน transaction เดียวกัน', async () => {
    const { service, options, audit } = build({
      options: table({ sortOrder: 5 }),
    });
    await service.createOption(actor, { kind: 'channel', name: 'Walk-in' });

    expect(options.create).toHaveBeenCalledWith(
      {
        data: expect.objectContaining({
          companyId: 'osd',
          kind: 'channel',
          name: 'Walk-in',
          sortOrder: 6,
          createdBy: 'admin',
        }) as object,
      },
      { prisma: 'tx' },
    );
    expect(audit.record).toHaveBeenCalledWith(
      expect.objectContaining({
        eventType: 'coordination.option.created',
        companyId: 'osd',
      }),
      { prisma: 'tx' },
    );
  });

  it('ชื่อซ้ำในชุดเดียวกันไม่รับ ทั้งตอนเพิ่มและแก้', async () => {
    await expect(
      build({ options: table(null, [1]) }).service.createOption(actor, {
        kind: 'cause',
        name: 'System OSD',
      }),
    ).rejects.toMatchObject(refused('CONFLICT', 'duplicate_name'));

    const row = {
      id: 'x',
      kind: 'cause',
      name: 'a',
      forStatus: null,
      active: true,
    };
    const { service, options } = build({ options: table(row, [1]) });
    await expect(
      service.updateOption(actor, 'x', { name: 'b' }),
    ).rejects.toMatchObject(refused('CONFLICT', 'duplicate_name'));
    expect(options.update).not.toHaveBeenCalled();
  });

  it('สถานะย่อยต้องบอกสถานะที่ใช้', async () => {
    await expect(
      Promise.resolve().then(() =>
        build().service.createOption(actor, {
          kind: 'sub_status',
          name: 'รอลูกค้า',
        }),
      ),
    ).rejects.toMatchObject(refused('VALIDATION_FAILED', 'required'));
  });

  it.each(['call_log_type', 'priority'])(
    'ปิดใช้ %s ค่าสุดท้ายไม่ได้',
    async (kind) => {
      const row = { id: 'x', kind, name: 'a', forStatus: null, active: true };
      const { service, options } = build({ options: table(row, [0, 0]) });
      await expect(
        service.updateOption(actor, 'x', { active: false }),
      ).rejects.toMatchObject(refused('CONFLICT', 'last_active_option'));
      expect(options.update).not.toHaveBeenCalled();
    },
  );

  it('ชุดที่ไม่บังคับกรอกปิดใช้ค่าสุดท้ายได้', async () => {
    const row = {
      id: 'x',
      kind: 'cause',
      name: 'a',
      forStatus: null,
      active: true,
    };
    const { service, options } = build({ options: table(row) });
    await service.updateOption(actor, 'x', { active: false });
    expect(options.update).toHaveBeenCalledTimes(1);
  });

  it('ปิดใช้ Job Type สุดท้ายไม่ได้ และล้างเวลาเป็นว่างได้', async () => {
    const row = { id: 'j', name: 'Repair', active: true };
    await expect(
      build({ jobTypes: table(row, [0]) }).service.updateJobType(actor, 'j', {
        active: false,
      }),
    ).rejects.toMatchObject(refused('CONFLICT', 'last_active_option'));

    const { service, jobTypes } = build({ jobTypes: table(row) });
    await service.updateJobType(actor, 'j', { hours: null });
    expect(jobTypes.update.mock.calls[0][0].data).toMatchObject({
      hours: null,
    });
  });

  it('ค่าของบริษัทอื่นตอบว่าไม่พบ', async () => {
    const { service, options, jobTypes, workTypes } = build();
    await expect(service.updateOption(actor, 'x', {})).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
    await expect(service.updateJobType(actor, 'x', {})).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
    await expect(service.updateWorkType(actor, 'x', {})).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
    for (const repo of [options, jobTypes, workTypes]) {
      expect(repo.findFirst).toHaveBeenCalledWith(
        { where: expect.objectContaining({ companyId: 'osd' }) as object },
        { prisma: 'tx' },
      );
    }
  });

  it('รหัสสินค้าที่ไม่มีใน SAP ไม่รับ', async () => {
    const { service, workTypes } = build({ workTypes: table(null, [1]) });
    await expect(
      service.createWorkType(actor, {
        name: 'SIP Trunk',
        parent_id: 'voice',
        product_code: 'NOPE',
      }),
    ).rejects.toMatchObject(refused('VALIDATION_FAILED', 'unknown'));
    expect(workTypes.create).not.toHaveBeenCalled();
  });

  describe('อาการ', () => {
    const rows = [
      ['s1', 'major', 6],
      ['s2', 'minor', 24],
    ].map(([id, priorityId, hours]) => ({
      id,
      workTypeId: 'sip',
      requestType: 'Incident',
      name: 'โทรออกไม่ได้',
      priorityId,
      hours,
      coverage: '24',
      active: true,
    }));

    it('แก้เวลาเฉพาะระดับที่ส่งมา และชื่อทั้งกลุ่ม', async () => {
      const symptoms = table();
      symptoms.findMany.mockResolvedValue(rows);
      const { service } = build({ symptoms });
      await service.updateSymptom(actor, {
        ids: ['s1', 's2'],
        name: 'โทรออกไม่ติด',
        levels: [{ priority_id: 'minor', hours: 48, coverage: '24' }],
      });

      const where = { companyId: 'osd', id: { in: ['s1', 's2'] } };
      expect(symptoms.updateMany.mock.calls).toEqual([
        [
          {
            where: { ...where, priorityId: 'minor' },
            data: { hours: 48, coverage: '24' },
          },
          { prisma: 'tx' },
        ],
        [
          { where, data: { name: 'โทรออกไม่ติด', updatedBy: 'admin' } },
          { prisma: 'tx' },
        ],
      ]);
    });

    it('กลุ่มที่เปลี่ยนไปแล้วไม่เขียนทับ', async () => {
      const symptoms = table();
      symptoms.findMany.mockResolvedValue([rows[0]]);
      await expect(
        build({ symptoms }).service.updateSymptom(actor, {
          ids: ['s1', 's2'],
          active: false,
        }),
      ).rejects.toMatchObject(refused('CONFLICT', 'stale'));
      expect(symptoms.updateMany).not.toHaveBeenCalled();
    });

    it('เพิ่ม Priority ให้อาการเดิมไม่ได้', async () => {
      const symptoms = table();
      symptoms.findMany.mockResolvedValue(rows);
      await expect(
        build({ symptoms }).service.updateSymptom(actor, {
          ids: ['s1', 's2'],
          levels: [{ priority_id: 'critical', hours: 4, coverage: '24' }],
        }),
      ).rejects.toMatchObject(refused('UNPROCESSABLE', 'unknown_priority'));
    });
  });
});
