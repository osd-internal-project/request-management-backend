import { WORK_STEP } from './disbursement-flows';
import { EXTRA_ACTOR, extraTypesSql } from './osd-types-extra-sql';
import type { OsdSnapshot } from './osd-snapshot';
import type { CatalogType } from './request-log-source';

const COMPANY = 'c-osd';
const snapshot = {
  orgUnits: [
    { id: 'u-fac', name: 'FAC · Finance & Accounting', kind: 'DEPARTMENT' },
    { id: 'u-bsc', name: 'BSC · Business Solution Consulting', kind: 'DEPARTMENT' },
    { id: 'u-bsc-pos', name: 'Presales', kind: 'POSITION' },
  ],
  memberships: [{ userId: 'presales-1', orgUnitId: 'u-bsc-pos' }],
  raw: {
    company: { id: COMPANY },
    roles: [{ id: 'r-recv', code: 'receiver', companyId: COMPANY }],
    userRoles: [],
    orgClosure: [
      { ancestorId: 'u-bsc', descendantId: 'u-bsc' },
      { ancestorId: 'u-bsc', descendantId: 'u-bsc-pos' },
    ],
  },
} as unknown as OsdSnapshot; // only the fields the generator reads

const ps01: CatalogType = {
  code: 'PS-01',
  name: 'ขอ Pre-Sales / Solution Design',
  category: 'งานขาย & ลูกค้า',
  owner: 'BSC',
  slaDays: 5,
  workflow: 'C',
};

describe('extraTypesSql (osd:types-extra-sql)', () => {
  const out = extraTypesSql(snapshot, ps01, '2026-12-12T00:00:00.000Z');

  it('writes PS-01 on the interim form with BSC receiving and 5 working days', () => {
    expect(out.sql).toContain(`'PS-01', 'ขอ Pre-Sales / Solution Design', 'u-bsc'`);
    expect(out.sql).toContain('"source_request_id"');
    expect(out.sql).toMatch(/'PS-01'[^\n]*, 40, 'H8X5'/);
  });

  it('writes FI05 and FI06 received by FAC, the three seeds’ rows included', () => {
    expect(out.sql).toMatch(/'FI05', 'ขอเบิกเงินทดรองจ่าย \(Petty Cash \/ Advance\)', 'u-fac'/);
    expect(out.sql).toMatch(/'FI06', 'ขอเบิกเงินสดย่อย \(Petty Cash\)', 'u-fac'/);
    expect(out.sql).toContain(`INSERT INTO "approval_matrices"`);
    expect(out.sql).toContain(`'request:FI05:pre'`);
    expect(out.sql).toContain(`'request:FI06:pre'`);
    expect(out.sql).toContain(`INSERT INTO "disbursement_settings"`);
    expect(out.sql).toContain(`'FI05', 'FI06', 'VERIFY', 'EXEC', 'PAY', 'CLEAR', 'DONE'`);
  });

  it('gives both flows the step where core creates the disbursement', () => {
    expect(out.flowSteps.FI05).toContain(WORK_STEP);
    expect(out.flowSteps.FI06).toContain(WORK_STEP);
  });

  it('writes JSON arrays as JSON, never as Postgres arrays', () => {
    expect(out.sql).not.toMatch(/'\{"\{/);
    expect(out.sql).toContain(`'[{"type":"supervisor","up":1}]'`);
  });

  it('stops before any INSERT on a missing unit, a taken code, existing settings or matrices', () => {
    const fiPart = out.sql.slice(out.sql.indexOf('===== FI05'));
    for (const check of [
      `"org_units" WHERE "id" = 'u-fac'`,
      `"request_types" WHERE "code" IN ('FI05', 'FI06')`,
      `FROM "disbursement_settings" WHERE "companyId" = 'c-osd'`,
      `"approval_matrices" WHERE "companyId" = 'c-osd' AND "subjectType" IN`,
    ]) {
      expect(fiPart).toContain(check);
      expect(fiPart.indexOf(check)).toBeLessThan(fiPart.indexOf('INSERT INTO'));
    }
    expect(out.sql.indexOf(`"code" IN ('PS-01')`)).toBeLessThan(out.sql.indexOf('INSERT INTO'));
  });

  it('grants receiver to BSC people who lack it, as file 16 did for its units', () => {
    expect(out.receiverGrants).toBe(1);
  });

  it('rolls back only its own rows, and never once a disbursement exists', () => {
    expect(out.rollback.indexOf('"disbursements"')).toBeLessThan(out.rollback.indexOf('DELETE'));
    expect(out.rollback).toContain(`"createdBy" = '${EXTRA_ACTOR}'`);
    expect(out.rollback).toContain(`t."code" = 'PS-01'`);
    expect(out.rollback).not.toContain('audit_logs');
  });
});
