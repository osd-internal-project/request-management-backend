import { formatRunNumber } from '../share/src/run-number/run-number-format';
import {
  IMPORT_ACTOR,
  REQUEST_NUMBER,
  employeeCodeOf,
  fillStatus,
  fillSubmittedDates,
  normalizeSourceId,
  numberParts,
  planImport,
  readSheet,
  requestsSql,
  typeCodeOf,
  type Logs,
  type SheetRow,
} from './osd-requests-sql';
import type { Row } from './request-log-source';

/** A sheet row with fields already named, for the rules that read one. */
function row(file: string, n: number, fields: Record<string, string>, dates: Record<string, string> = {}): SheetRow {
  return { file, row: n, text: (f) => fields[f] ?? '', date: (f) => dates[f] ?? null };
}

const request = (n: number, fields: Record<string, string>, dates: Record<string, string> = {}) =>
  row('FAC', n, { subject: 'เรื่อง', type: 'FI-01 · ขอเบิก', requester: 'EMP-001 · ก', ...fields }, { submitted_date: '2026-08-20', ...dates });

describe('normalizeSourceId / typeCodeOf / employeeCodeOf', () => {
  it('matches a mistyped number to the department’s five digits', () => {
    expect(normalizeSourceId(' req-bsc-000011 ')).toBe('REQ-BSC-00011');
    expect(normalizeSourceId('REQ-HRD-00011 ')).toBe('REQ-HRD-00011');
    expect(normalizeSourceId('REQ-BCD-รอเลข-ChubbAV')).toBe('REQ-BCD-รอเลข-CHUBBAV');
  });

  it('reads the type code from every way the sheets write it', () => {
    expect(typeCodeOf('CR-03 · Enquiry สอบถามข้อมูลต่าง ๆ')).toBe('CR-03');
    expect(typeCodeOf('HR-04 . ขอเปิดสิทธิ์')).toBe('HR-04');
    expect(typeCodeOf('PC-05 เปิด PR PO ในระบบ')).toBe('PC-05');
    expect(typeCodeOf('')).toBe('');
  });

  it('takes an employee code in any case and refuses a typed name', () => {
    expect(employeeCodeOf('EMP-035 · นายวุฒิภัทร')).toBe('EMP-035');
    expect(employeeCodeOf('emp-123')).toBe('EMP-123');
    expect(employeeCodeOf('Consult-005')).toBe('CONSULT-005');
    expect(employeeCodeOf('วุฒิภัทร เหมือนถม')).toBe('');
    expect(employeeCodeOf('L-902')).toBe('');
  });
});

describe('fillStatus', () => {
  it('fills a blank from the close date', () => {
    expect(fillStatus('', '2026-08-21')).toEqual({ status: 'completed', filled: true });
    expect(fillStatus('', null)).toEqual({ status: 'submitted', filled: true });
  });

  it('keeps a stated status, and runs PENDING_APPROVAL on because no matrix can decide it', () => {
    expect(fillStatus('IN_PROGRESS', null)).toEqual({ status: 'in_progress', filled: false });
    expect(fillStatus('PENDING_APPROVAL', null)).toEqual({ status: 'in_progress', filled: false });
  });

  it('refuses a word it does not know, a draft included', () => {
    expect(fillStatus('DRAFT', null)).toBeNull();
    expect(fillStatus('46262', null)).toBeNull();
  });
});

describe('fillSubmittedDates', () => {
  it('uses the row’s own date, then its recorded date, then the nearest earlier row, then the next', () => {
    const rows = [
      row('CRM', 6, {}, {}),
      row('CRM', 7, {}, { submitted_date: '2026-08-01' }),
      row('CRM', 8, {}, { recorded_at: '2026-08-03' }),
      row('CRM', 9, {}, {}),
    ];
    const out = fillSubmittedDates(rows);
    expect(out.get(6)).toEqual({ date: '2026-08-01', estimated: true });
    expect(out.get(7)).toEqual({ date: '2026-08-01', estimated: false });
    expect(out.get(8)).toEqual({ date: '2026-08-03', estimated: false });
    expect(out.get(9)).toEqual({ date: '2026-08-03', estimated: true });
  });
});

describe('numberParts', () => {
  it('is the run-number-service number without its sequence, in Bangkok time', () => {
    const parts = numberParts('CR-01', '2026-08-01', 'OSD');
    expect(parts).toEqual({ prefix: 'REQ-OSD-CR-01-2608', periodKey: '202608' });
    const full = formatRunNumber(
      REQUEST_NUMBER,
      { companyId: '', companyCode: 'OSD', companyPrefix: 'OSD', docType: 'REQUEST', scopeKey: 'CR-01', at: new Date('2026-08-01T00:00:00+07:00') },
      1,
    );
    expect(full).toBe('REQ-OSD-CR-01-26080001');
    expect(full).toBe(`${parts.prefix}0001`);
  });
});

describe('readSheet', () => {
  it('maps columns by header text, so a sheet with an extra column reads the same', () => {
    const rows: Row[] = [
      { row: 4, cells: { B: 'เลขที่คำขอ', H: 'Email', I: 'ประเภทการดำเนินการ' } },
      { row: 6, cells: { B: 'REQ-RND-00002', H: 'a@osd.co.th', I: 'COMPLETED' } },
    ];
    const headers = { 'เลขที่คำขอ': 'id', 'ประเภทการดำเนินการ': 'action' };
    const [r] = readSheet('RND', rows, headers);
    expect(r.text('action')).toBe('COMPLETED');
  });

  it('stops when a file lacks a column it needs', () => {
    expect(() => readSheet('X', [{ row: 4, cells: { B: 'เลขที่คำขอ' } }], { 'เลขที่คำขอ': 'id', 'หมายเหตุ': 'remark' })).toThrow('remark');
  });
});

describe('planImport', () => {
  const logs: Logs = {
    requests: [
      request(6, { id: 'REQ-FAC-00001', status: 'COMPLETED', assignee: 'EMP-035 · ข' }, { closed_date: '2026-08-21' }),
      request(7, { id: 'REQ-FAC-00001' }),
      request(8, { id: 'REQ-FAC-00002', parent_request_id: 'REQ-FAC-00001' }),
      request(9, { id: 'REQ-FAC-00003', parent_request_id: 'REQ-XXX-00009' }),
      request(10, { id: 'REQ-FAC-00004', requester: '' }),
      request(11, { id: 'REQ-FAC-00005', type: '' }),
    ],
    actions: [
      row('ENG', 6, { id: 'REQ-FAC-00001', action: 'RECEIVED', actor: 'EMP-191' }, { action_date: '2026-08-20' }),
      row('ENG', 7, { id: 'req-fac-000002 ', action: 'PENDING', actor: 'EMP-191' }),
      row('HRD', 6, { id: 'REQ-FAC-09999', action: 'ASSIGNED', actor: 'EMP-177', comment: 'งานใหม่' }, { action_date: '2026-09-01' }),
      row('HRD', 7, { id: 'REQ-FAC-09999', action: 'COMPLETED', actor: 'EMP-129' }, { action_date: '2026-09-03' }),
      row('HRD', 8, { id: 'REQ-ZZZ-00001', action: 'COMPLETED', actor: 'EMP-129' }, { action_date: '2026-09-03' }),
    ],
  };
  const plan = planImport(logs, 'OSD');
  const byKey = new Map(plan.requests.map((q) => [q.key, q]));

  it('accounts for every sheet row: loaded plus skipped', () => {
    const sheetSkips = plan.skipped.filter((s) => !s.note.startsWith('ACTION_LOG'));
    expect(plan.requests.filter((q) => !q.fromActionLog).length + sheetSkips.length).toBe(plan.totalRows);
    expect(sheetSkips.map((s) => s.note)).toEqual(['ไม่มีรหัสพนักงานผู้ขอ', 'ไม่มีประเภทคำขอ']);
  });

  it('keeps both copies of a repeated number, the second as -2 (a # would be cut from a URL)', () => {
    expect(byKey.has('REQ-FAC-00001')).toBe(true);
    expect(byKey.get('REQ-FAC-00001-2')?.formData.source_request_id).toBe('REQ-FAC-00001-2');
  });

  it('keeps the legacy number as typed and gives AA and AC to the receiver form (20_FIELD_DICTIONARY)', () => {
    const plan = planImport(
      {
        requests: [
          request(6, {
            id: 'REQ-FAC-00001',
            legacy_doc_no: 'OSD_QT2608-022',
            target_system_ref: 'OOP-01967',
            result_summary: 'เปิด PR แล้ว',
            current_owner_name: 'ก',
            assignee: 'EMP-035 · ข',
          }),
        ],
        actions: [],
      },
      'OSD',
    );
    const q = plan.requests[0];
    expect(q.formData.legacy_doc_no).toBe('OSD_QT2608-022');
    expect(q.receiverFormData).toEqual({ result_summary: 'เปิด PR แล้ว', target_system_ref: 'OOP-01967' });
    expect(q.formData).not.toHaveProperty('current_owner_name');
    expect(q.formData).not.toHaveProperty('assignee_name');
    expect(q.formData).not.toHaveProperty('result_summary');
  });

  it('dates a finished request with no close date: last COMPLETED, then recorded date, then submitted date, 17:00 Bangkok, marked', () => {
    const action = (n: number, id: string, act: string, day: string) => row('FAC', n, { id, actor: 'EMP-009 · ข', action: act }, { action_date: day });
    const plan = planImport(
      {
        requests: [
          request(6, { id: 'REQ-FAC-00001', status: 'COMPLETED' }),
          request(7, { id: 'REQ-FAC-00002', status: 'CLOSED' }, { recorded_at: '2026-08-25' }),
          request(8, { id: 'REQ-FAC-00003', status: 'COMPLETED' }),
          request(9, { id: 'REQ-FAC-00004', status: 'COMPLETED' }, { closed_date: '2026-08-22' }),
        ],
        actions: [action(6, 'REQ-FAC-00001', 'COMPLETED', '2026-08-23'), action(7, 'REQ-FAC-00001', 'COMPLETED', '2026-08-24')],
      },
      'OSD',
    );
    const at = new Map(plan.requests.map((q) => [q.key, [q.completedAt, q.formData.completed_at_from ?? null]]));
    expect(at.get('REQ-FAC-00001')).toEqual(['2026-08-24T10:00:00.000Z', 'action_log']);
    expect(at.get('REQ-FAC-00002')).toEqual(['2026-08-25T10:00:00.000Z', 'recorded_at']);
    expect(at.get('REQ-FAC-00003')).toEqual(['2026-08-20T10:00:00.000Z', 'submitted_at']);
    expect(at.get('REQ-FAC-00004')).toEqual(['2026-08-22T10:00:00.000Z', null]);
  });

  it('takes the receiver from X’s EMP- code, else who completed/received/assigned in 02 (never the requester), else X as typed', () => {
    const action = (n: number, actor: string, act: string, day: string) => row('FAC', n, { id: 'REQ-FAC-00001', actor, action: act }, { action_date: day });
    const plan = planImport(
      {
        requests: [
          request(6, { id: 'REQ-FAC-00001', status: 'IN_PROGRESS' }),
          request(7, { id: 'REQ-FAC-00002', assignee: 'M-008 · นายอนุวัฒน์ พัฒนิบูลย์' }),
          request(8, { id: 'REQ-FAC-00003', assignee: 'ศุภลักษณ์ พรหมสง' }),
          request(9, { id: 'REQ-FAC-00004', assignee: 'EMP-010 · จ' }),
        ],
        actions: [
          action(6, 'EMP-001 · ก', 'COMPLETED', '2026-08-25'),
          action(7, 'EMP-007 · ค', 'ASSIGNED', '2026-08-21'),
          action(8, 'EMP-008 · ง', 'RECEIVED', '2026-08-22'),
        ],
      },
      'OSD',
    );
    const who = new Map(plan.requests.map((q) => [q.key, [q.receiverEmp, q.receiverName, q.receiverFrom]]));
    expect(who.get('REQ-FAC-00001')).toEqual(['EMP-008', null, 'action_log']);
    expect(who.get('REQ-FAC-00002')).toEqual(['M-008', 'นายอนุวัฒน์ พัฒนิบูลย์', 'column_x']);
    expect(who.get('REQ-FAC-00003')).toEqual(['', 'ศุภลักษณ์ พรหมสง', 'column_x']);
    expect(who.get('REQ-FAC-00004')).toEqual(['EMP-010', null, null]);
  });

  it('links a parent that exists and drops one that does not', () => {
    expect(byKey.get('REQ-FAC-00002')?.parentKey).toBe('REQ-FAC-00001');
    expect(byKey.get('REQ-FAC-00003')?.parentKey).toBeNull();
  });

  it('carries the receiver code and the close date of a finished request', () => {
    const done = byKey.get('REQ-FAC-00001');
    expect(done?.receiverEmp).toBe('EMP-035');
    expect(done?.status).toBe('completed');
    expect(done?.completedAt).toBe('2026-08-21T10:00:00.000Z');
  });

  it('puts ACTION_LOG rows on the request they name, typo included, with timeline labels', () => {
    const onFirst = plan.events.filter((e) => e.key === 'REQ-FAC-00001');
    expect(onFirst.map((e) => e.type)).toEqual(['RECEIVED']);
    expect(plan.events.find((e) => e.key === 'REQ-FAC-00002')?.type).toBe('PENDING');
  });

  it('opens a request for a number only ACTION_LOG knows: first actor asks, the department’s usual type, last action’s status', () => {
    const opened = byKey.get('REQ-FAC-09999');
    expect(opened?.fromActionLog).toBe(true);
    expect(opened?.requesterEmp).toBe('EMP-177');
    expect(opened?.typeCode).toBe('FI-01');
    expect(opened?.status).toBe('completed');
    expect(opened?.formData.subject).toBe('งานใหม่');
    expect(plan.events.filter((e) => e.key === 'REQ-FAC-09999').map((e) => e.type)).toEqual(['ASSIGNED', 'request.completed']);
  });

  it('skips an ACTION_LOG-only number whose department raised nothing in sheet 01', () => {
    expect(byKey.has('REQ-ZZZ-00001')).toBe(false);
    expect(plan.skipped.some((s) => s.ref === 'REQ-ZZZ-00001')).toBe(true);
  });
});

describe('requestsSql', () => {
  const plan = planImport(
    {
      requests: [request(6, { id: 'REQ-FAC-00001', subject: "O'Neil" })],
      actions: [row('ENG', 6, { id: 'REQ-FAC-00001', action: 'COMPLETED', actor: 'EMP-191' })],
    },
    'OSD',
  );
  const out = requestsSql(plan, 'c-osd', 'OSD', '2026-12-12T00:00:00.000Z');
  const body = out.sql;

  it('stops before writing on a foreign company, a missing type, no number setting or a different number format', () => {
    const firstWrite = body.indexOf('INSERT INTO "requests"');
    const noSetting = `IF NOT EXISTS (SELECT 1 FROM "run_number_settings" s WHERE s."companyId" = 'c-osd' AND s."docType" = 'REQUEST' AND s."scopeKey" = '*'`;
    for (const check of [`"code" = 'OSD' AND "docPrefix" = 'OSD'`, `ARRAY['FI-01']`, noSetting, `s."pattern" <>`]) {
      expect(body.indexOf(check)).toBeGreaterThan(-1);
      expect(body.indexOf(check)).toBeLessThan(firstWrite);
    }
  });

  it('stores times as UTC whatever timezone the psql session runs in', () => {
    expect(body.indexOf(`SET TIME ZONE 'UTC';`)).toBeGreaterThan(-1);
    expect(body.indexOf(`SET TIME ZONE 'UTC';`)).toBeLessThan(body.indexOf('CREATE TEMP TABLE'));
  });

  it('puts the Excel request number in the ref the list shows and searches', () => {
    expect(body).toContain(`'request_log', r.key,`);
    expect(body).not.toContain('legacy_system');
  });

  it('skips what an earlier run loaded, for requests and for events', () => {
    expect(body).toContain(`"formData"->>'source_request_id' = r.key`);
    expect(body).toContain(`x."data"->>'source_ref' = e.source_ref`);
  });

  it('numbers through the same counter statement as run-number-service', () => {
    expect(body).toContain('ON CONFLICT ("companyId", "docType", "scopeKey", "periodKey")');
    expect(body).toContain(`"lastSeq" = "run_number_counters"."lastSeq" + 1`);
  });

  it('touches no row it did not insert, and creates no clock, case or notification', () => {
    const updates = body.match(/UPDATE "requests"[\s\S]*?;/g) ?? [];
    expect(updates).toHaveLength(2);
    for (const u of updates) expect(u).toContain('_legacy_ids');
    expect(body).not.toMatch(/DELETE FROM|INSERT INTO "(sla_clocks|approval_cases|notifications)"/);
    expect(body).toContain(`'${IMPORT_ACTOR}'`);
  });

  it('quotes text safely', () => {
    expect(body).toContain(`"subject":"O''Neil"`);
  });

  it('loads the receiver form and finds a receiver typed as a name only when exactly one user has it', () => {
    expect(body).toContain('"formData", "receiverFormData", "refType"');
    expect(body).toContain('r.receiver_form_data,');
    expect(body).toContain('HAVING count(DISTINCT u."id") = 1');
    expect(body).toContain(`v_receiver_from := CASE WHEN v_receiver IS NOT NULL THEN 'column_x_name' END`);
  });

  it('rolls back only imported requests nobody has worked on', () => {
    expect(out.rollback).toContain(`"updatedBy" = '${IMPORT_ACTOR}'`);
    expect(out.rollback).toContain(`x."data"->>'source_ref' IS NULL`);
    expect(out.rollback).not.toContain('run_number_counters');
  });

  it('checks without writing', () => {
    expect(out.check).not.toMatch(/INSERT|UPDATE|DELETE/);
  });
});
