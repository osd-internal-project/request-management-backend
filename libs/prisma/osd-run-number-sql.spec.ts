import { RUN_NUMBER_FALLBACK } from '../share/src/run-number/run-number-fallback';
import { RUN_NUMBER_ACTOR, SEEDED_DOC_TYPES, runNumberSql } from './osd-run-number-sql';

describe('runNumberSql (osd:run-number-sql)', () => {
  const out = runNumberSql();

  it('writes one row per document type, each equal to the fallback prod issues numbers with today', () => {
    for (const docType of SEEDED_DOC_TYPES) {
      const f = RUN_NUMBER_FALLBACK[docType];
      expect(out.sql).toContain(`('${docType}', '${f.pattern}', ${f.seqPadding}, ${f.startNumber}, '${f.resetPeriod}')`);
    }
    expect(out.sql).toContain(`'REQUEST', 'REQ-{COMPANY_PREFIX}-{TYPE}-{YYMM}{SEQ}', 4, 1, 'monthly'`);
  });

  it('never seeds a format for files: the user sets those', () => {
    expect(SEEDED_DOC_TYPES).not.toContain('FILE');
    expect(out.sql).not.toContain("('FILE'");
  });

  it('never touches the counters, so the next number continues from the last one', () => {
    expect(out.sql).not.toMatch(/INSERT INTO "run_number_counters"|UPDATE "run_number_counters"|DELETE FROM "run_number_counters"/);
    expect(out.rollback).not.toContain('run_number_counters');
  });

  it('leaves an existing row alone and stops when OSD is not exactly one company', () => {
    expect(out.sql).toContain('ON CONFLICT ("companyId", "docType", "scopeKey") DO NOTHING');
    expect(out.sql).toMatch(/count\(\*\) FROM "companies" WHERE "code" = 'OSD'\) <> 1 THEN\s+RAISE EXCEPTION/);
  });

  it('audits each inserted row the way the settings screen does', () => {
    expect(out.sql).toContain(`'run_number.setting.created', i."companyId", '${RUN_NUMBER_ACTOR}', 'run_number_setting', i."id"`);
  });

  it('rolls back only the rows it wrote, keeping audit_logs', () => {
    expect(out.rollback).toContain(`s."createdBy" = '${RUN_NUMBER_ACTOR}'`);
    expect(out.rollback).not.toMatch(/DELETE FROM "audit_logs"/);
  });

  it('check reads only', () => {
    expect(out.check).not.toMatch(/\b(INSERT|UPDATE|DELETE|ALTER|DROP|TRUNCATE)\b/);
  });
});
