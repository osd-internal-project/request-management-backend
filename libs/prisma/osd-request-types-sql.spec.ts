import { typesSql } from './osd-request-types-sql';
import type { OsdSnapshot } from './osd-snapshot';
import type { CatalogType } from './request-log-source';

const COMPANY = 'c-osd';
const snapshot = {
  orgUnits: [
    { id: 'u-fac', name: 'FAC · Finance & Accounting', kind: 'DEPARTMENT' },
    { id: 'u-fac-pos', name: 'Accountant', kind: 'POSITION' },
    { id: 'u-crm', name: 'CRM · Customer Relationship', kind: 'DEPARTMENT' },
  ],
  memberships: [
    { userId: 'already', orgUnitId: 'u-fac-pos' },
    { userId: 'missing', orgUnitId: 'u-fac-pos' },
    { userId: 'elsewhere', orgUnitId: 'u-crm' },
  ],
  raw: {
    company: { id: COMPANY },
    roles: [{ id: 'r-recv', code: 'receiver', companyId: COMPANY }],
    userRoles: [{ userId: 'already', roleId: 'r-recv' }],
    orgClosure: [
      { ancestorId: 'u-fac', descendantId: 'u-fac' },
      { ancestorId: 'u-fac', descendantId: 'u-fac-pos' },
      { ancestorId: 'u-crm', descendantId: 'u-crm' },
    ],
  },
} as unknown as OsdSnapshot; // only the fields typesSql reads

const fac: CatalogType = { code: 'FI-01', name: "ขอเบิก 'เงิน'", category: 'FIN', owner: 'FAC', slaDays: 3, workflow: 'C' };

describe('typesSql (osd:types-sql)', () => {
  const out = typesSql(snapshot, [fac], '2026-11-30T00:00:00.000Z');

  it('stops the whole file on a foreign company, a missing unit or a taken code', () => {
    expect(out.sql).toContain(`"id" = '${COMPANY}' AND "code" = 'OSD'`);
    expect(out.sql).toContain(`FROM "org_units" WHERE "id" IN ('u-fac')) <> 1`);
    expect(out.sql).toContain(`FROM "request_types" WHERE "code" IN ('FI-01')`);
    expect(out.sql.indexOf('RAISE EXCEPTION')).toBeLessThan(out.sql.indexOf('INSERT INTO'));
  });

  it('writes the type with its team, SLA in hours and the workflow letter', () => {
    expect(out.sql).toContain(`'FI-01', 'ขอเบิก ''เงิน''', 'u-fac'`);
    expect(out.sql).toContain(`"source_workflow":"C"`);
    expect(out.sql).toContain(`24, 'H8X5', true`);
    expect(out.sql).toMatch(/INSERT INTO "request_type_companies"[^;]*'c-osd', true\)/);
    expect(out.sql).not.toContain('request_type_org_units');
  });

  it('grants receiver only to people under the team who lack it', () => {
    expect(out.receiverGrants).toBe(1);
    expect(out.sql).toMatch(/INSERT INTO "user_roles"[^;]*'missing'[^;]*ON CONFLICT/);
    expect(out.sql).not.toMatch(/INSERT INTO "user_roles"[^;]*'(already|elsewhere)'/);
  });

  it('draws audit ids at load, so a reload after rollback does not collide', () => {
    expect(out.sql).toMatch(/INSERT INTO "audit_logs" \([^)]*"id"\) VALUES\n[^;]*gen_random_uuid\(\)\)/);
  });

  it('rolls back only its own unused types', () => {
    expect(out.rollback).toContain(`"createdBy" = 'script:osd-request-types' AND NOT EXISTS`);
    expect(out.rollback).not.toContain('audit_logs');
  });

  it('refuses a type whose team is not in the snapshot', () => {
    expect(() => typesSql(snapshot, [{ ...fac, owner: 'XYZ' }], 'now')).toThrow('XYZ');
  });
});
