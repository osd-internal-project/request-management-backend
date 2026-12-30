import type { TicketJobDto } from './tickets.dto';
import { TicketJobsService } from './ticket-jobs.service';

const REPAIRS = [4, 6, 12, 24, 48].map((hours) => ({
  id: `repair-${hours}`,
  requestTypes: ['Incident'],
  priorityIds: ['critical', 'major'],
  hours,
  coverage: '24',
}));

function build({
  symptom = null as object | null,
  jobType = null as object | null,
} = {}) {
  const symptoms = {
    findFirst: jest.fn((_args: { where: object }) => Promise.resolve(symptom)),
  };
  const jobTypes = {
    findFirst: jest.fn((_args: { where: object }) => Promise.resolve(jobType)),
    findMany: () => Promise.resolve(REPAIRS),
  };
  const service = new TicketJobsService(
    jobTypes as never,
    symptoms as never,
    { requireWorkType: () => Promise.resolve() } as never,
  );
  const resolve = (dto: Partial<TicketJobDto>) =>
    service.resolve('osd', { work_type_id: 'sip', ...dto } as TicketJobDto);
  return { service, resolve, symptoms, jobTypes };
}
const symptom = (hours: number) => ({
  id: 'sym',
  requestType: 'Incident',
  priorityId: 'major',
  hours,
  coverage: '24',
});

describe('งานซ่อม', () => {
  it.each([
    [2, 4],
    [4, 4],
    [6, 6],
    [8, 12],
    [48, 48],
    [72, 48],
  ])(
    'อาการ %i ชม. ได้ Repair %i ชม. ส่วนเวลาใช้ของอาการ',
    async (hours, repair) => {
      const { resolve } = build({ symptom: symptom(hours) });
      await expect(
        resolve({
          request_type: 'Incident',
          symptom_id: 'sym',
          priority_id: 'critical',
        }),
      ).resolves.toEqual({
        data: {
          requestType: 'Incident',
          jobTypeId: `repair-${repair}`,
          workTypeId: 'sip',
          symptomId: 'sym',
          // ไม่เชื่อ Priority ที่ส่งมา
          priorityId: 'major',
        },
        budget: { hours, coverage: '24' },
      });
    },
  );

  it('อาการต้องเป็นของสินค้านั้นและของงานซ่อม', async () => {
    const { resolve, symptoms } = build();
    await expect(
      resolve({ request_type: 'Incident', symptom_id: 'x' }),
    ).rejects.toMatchObject({ details: [{ field: 'symptom_id' }] });
    expect(symptoms.findFirst.mock.calls[0][0].where).toMatchObject({
      workTypeId: 'sip',
      requestType: 'Incident',
      active: true,
    });
  });

  it('ไม่มีอาการ ต้องเลือกเวลาแก้ไขและระดับเอง', async () => {
    const { resolve } = build();
    await expect(resolve({ request_type: 'Incident' })).rejects.toMatchObject({
      details: [{ field: 'job_type_id' }],
    });
    const chosen = build({ jobType: REPAIRS[1] });
    const dto = { request_type: 'Incident', job_type_id: 'repair-6' } as const;
    for (const priority_id of [undefined, 'normal'])
      await expect(
        chosen.resolve({ ...dto, priority_id }),
      ).rejects.toMatchObject({ details: [{ field: 'priority_id' }] });
    await expect(
      chosen.resolve({ ...dto, priority_id: 'critical' }),
    ).resolves.toMatchObject({
      data: { jobTypeId: 'repair-6', priorityId: 'critical' },
      budget: { hours: 6 },
    });
  });
});

describe('งานอื่น', () => {
  const survey = {
    id: 'survey',
    requestTypes: ['Service'],
    priorityIds: ['normal'],
    hours: 16,
    coverage: '8',
  };

  it('Priority และเวลามาจาก Job Type งานย่อยไม่บังคับแต่ใช้เวลาของงานย่อย', async () => {
    const dto = { request_type: 'Service', job_type_id: 'survey' } as const;
    await expect(
      build({ jobType: survey }).resolve(dto),
    ).resolves.toMatchObject({
      data: { priorityId: 'normal', symptomId: null },
      budget: { hours: 16, coverage: '8' },
    });
    await expect(
      build({
        jobType: survey,
        symptom: { ...symptom(8), priorityId: 'normal' },
      }).resolve({ ...dto, symptom_id: 'sym' }),
    ).resolves.toMatchObject({
      data: { jobTypeId: 'survey', symptomId: 'sym' },
      budget: { hours: 8 },
    });
  });

  it('Job Type ที่ยังไม่ตั้งเวลา ไม่มีนาฬิกา', async () => {
    const { resolve } = build({ jobType: { ...survey, hours: null } });
    await expect(
      resolve({ request_type: 'Service', job_type_id: 'survey' }),
    ).resolves.toMatchObject({ budget: null });
  });
});

describe('แก้โดยไม่เปลี่ยนงาน', () => {
  const stored = {
    requestType: 'Incident',
    jobTypeId: 'repair-6',
    workTypeId: 'sip',
    symptomId: 'sym' as string | null,
    priorityId: 'major',
  };
  const dto = (over: object) =>
    ({
      request_type: 'Incident',
      work_type_id: 'sip',
      symptom_id: 'sym',
      ...over,
    }) as TicketJobDto;

  it('เทียบกับที่เก็บไว้', () => {
    const { service } = build();
    expect(service.unchanged(dto({}), stored)).toBe(true);
    expect(service.unchanged(dto({ symptom_id: 'other' }), stored)).toBe(false);
    expect(service.unchanged(dto({ work_type_id: 'x' }), stored)).toBe(false);
    const free = { ...stored, symptomId: null };
    const chosen = { symptom_id: null, job_type_id: 'repair-6' };
    expect(
      service.unchanged(dto({ ...chosen, priority_id: 'major' }), free),
    ).toBe(true);
    expect(
      service.unchanged(dto({ ...chosen, priority_id: 'critical' }), free),
    ).toBe(false);
  });
});
