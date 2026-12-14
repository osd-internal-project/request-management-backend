import { IMPORT_ACTOR, planImport, type Logs, type SheetRow } from './osd-requests-sql';
import { BACKUP_SCHEMA, REPAIR_ACTOR, planRepair, repairSql } from './osd-repair-sql';

function row(file: string, n: number, fields: Record<string, string>, dates: Record<string, string> = {}): SheetRow {
  return { file, row: n, text: (f) => fields[f] ?? '', date: (f) => dates[f] ?? null };
}

const request = (n: number, fields: Record<string, string>, dates: Record<string, string> = {}) =>
  row('PRC', n, { subject: 'เรื่อง', type: 'PC-05 · เปิด PR', requester: 'EMP-001 · ก', ...fields }, { submitted_date: '2026-08-20', ...dates });

const action = (n: number, id: string, actor: string, act: string, day: string) =>
  row('PRC', n, { id, actor, action: act }, { action_date: day });

function repairOf(logs: Logs) {
  return planRepair(logs, planImport(logs, 'OSD'));
}

describe('planRepair after Phase 4 — 20 leaves no completion date or receiver to repair', () => {
  it('finds nothing for the rows 22b repaired on prod', () => {
    const logs: Logs = {
      requests: [
        request(6, { id: 'REQ-BCD-00001', status: 'COMPLETED' }),
        request(7, { id: 'REQ-BCD-00002', status: 'CLOSED' }, { recorded_at: '2026-08-25' }),
        request(8, { id: 'REQ-BCD-00003', status: 'IN_PROGRESS' }),
        request(9, { id: 'REQ-BCD-00004', assignee: 'M-008 · นายอนุวัฒน์ พัฒนิบูลย์' }),
        request(10, { id: 'REQ-BCD-00005', assignee: 'ศุภลักษณ์ พรหมสง' }),
      ],
      actions: [
        action(6, 'REQ-BCD-00001', 'EMP-009 · ข', 'COMPLETED', '2026-08-24'),
        action(7, 'REQ-BCD-00003', 'EMP-008 · ง', 'RECEIVED', '2026-08-22'),
      ],
    };
    const plan = planImport(logs, 'OSD');

    expect(plan.requests.map((q) => q.key)).toHaveLength(5);
    expect(planRepair(logs, plan)).toEqual([]);
  });
});

describe('planRepair — AC off legacy_doc_no', () => {
  it('records the value 20 wrote and the one the sheet has', () => {
    const logs: Logs = {
      requests: [
        request(6, { id: 'REQ-BCD-00001', legacy_doc_no: 'QT-1', target_system_ref: 'PR-77', assignee: 'EMP-010 · จ' }),
        request(7, { id: 'REQ-BCD-00002', target_system_ref: 'PO-9', assignee: 'EMP-010 · จ' }),
      ],
      actions: [],
    };

    expect(repairOf(logs)).toEqual([
      expect.objectContaining({ key: 'REQ-BCD-00001', targetSystemRef: 'PR-77', legacyJoined: 'QT-1 · PR-77', legacyOriginal: 'QT-1' }),
      expect.objectContaining({ key: 'REQ-BCD-00002', targetSystemRef: 'PO-9', legacyJoined: 'PO-9', legacyOriginal: null }),
    ]);
  });
});

describe('repairSql', () => {
  const rows = [
    {
      key: 'REQ-BCD-00001',
      completedAt: '2026-08-24T10:00:00.000Z',
      completedFrom: 'action_log' as const,
      receiverEmp: 'M-008',
      receiverFrom: 'column_x' as const,
      receiverName: "O'Brien",
      targetSystemRef: 'PR-77',
      legacyJoined: 'QT-1 · PR-77',
      legacyOriginal: 'QT-1',
    },
  ];
  const out = repairSql(rows, 'osd-id', '2026-12-14T00:00:00Z');

  it('stops before writing on another database', () => {
    const guard = out.sql.indexOf("RAISE EXCEPTION 'บริษัท OSD");
    expect(guard).toBeGreaterThan(-1);
    expect(guard).toBeLessThan(out.sql.indexOf('CREATE SCHEMA'));
  });

  it('keeps the first run’s state and only writes where the change is still missing', () => {
    expect(out.sql).toContain(`INSERT INTO ${BACKUP_SCHEMA}.requests_before`);
    expect(out.sql.match(/ON CONFLICT \("id"\) DO NOTHING/g)).toHaveLength(2);
    expect(out.sql).toContain('q."completedAt" IS NULL');
    expect(out.sql).toContain('q."receiverUserId" IS NULL');
    expect(out.sql).toContain(`x."type" = 'request.accepted')`);
    // INSERT … SELECT resolves a bare literal to text, which an enum column refuses.
    expect(out.sql).toContain(`'completed'::"RequestStatus", 'completed'::"RequestStatus"`);
    expect(out.sql).toContain('q."formData" IS DISTINCT FROM n.form');
  });

  it('touches only rows 20 created, and never a status', () => {
    expect(out.sql).toContain(`q."createdBy" = '${IMPORT_ACTOR}'`);
    // A comparison (`q."status" = 'closed'`) is fine; an assignment opens a SET list or follows a comma.
    expect(out.sql).not.toMatch(/(\bSET|,)\s*"status"\s*=/);
  });

  it('escapes staged text', () => {
    expect(out.sql).toContain(`'O''Brien'`);
    expect(out.sql).toContain(`('REQ-BCD-00001', '2026-08-24T10:00:00.000Z', 'action_log', 'M-008', 'column_x', 'O''Brien', 'PR-77', 'QT-1 · PR-77', 'QT-1')`);
  });

  it('rolls back only rows nobody changed since, and keeps sensitive.read off while an admin holds receiver', () => {
    expect(out.rollback).toContain(`q."updatedBy" = '${REPAIR_ACTOR}'`);
    expect(out.rollback).toContain(`t."updatedBy" = '${REPAIR_ACTOR}'`);
    expect(out.rollback).toContain(`rp."permissionCode" LIKE 'admin.%'`);
    // The backup is dropped by hand after the result is checked, never by the file.
    expect(out.rollback.split('\n').filter((l) => l.includes('DROP SCHEMA') && !l.trim().startsWith('--'))).toEqual([]);
  });

  it('check file only reads', () => {
    expect(out.check).not.toMatch(/\b(INSERT|UPDATE|DELETE|DROP|CREATE|ALTER)\b/);
  });
});
