/**
 * The three request types prod still lacks after `16-request-types.sql`, as
 * data-only SQL for a database that already holds `osd-data.sql`:
 *
 * - `PS-01` from the 2569 Request Logs, on the same interim form as file 16
 * - `FI05` / `FI06` with everything their three seeds write (`petty:seed`,
 *   `petty-claim:seed`, `disbursement-flow:seed`), so a request reaching the
 *   `DISBURSE` step gets its disbursement created by core
 *
 *   yarn osd:types-extra-sql
 *
 * Writes `19-request-types-extra.sql` and its rollback. Reads no database.
 */
import { randomUUID } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { Prisma } from '@prisma/client';
import { disbursementFlow, withDisbursementBindings, WORK_STEP, WORK_STEPS } from './disbursement-flows';
import { stepRows, transitionRows } from './disbursement-flow-rows';
import { ACTOR as TYPES_ACTOR, typesSql } from './osd-request-types-sql';
import { SNAPSHOT_PATH, type OsdSnapshot, type Row } from './osd-snapshot';
import { insert, lit } from './osd-snapshot-sql';
import {
  FI05_FORM_SCHEMA,
  FI05_RECEIVER_FORM_SCHEMA,
  FI05_REQUIRED_DOCS,
  FI05_RETURN_REASON_CODES,
  FI06_FORM_SCHEMA,
  FI06_RECEIVER_FORM_SCHEMA,
  FI06_RETURN_REASON_CODES,
  PETTY_TYPES,
  preApprovalMatrix,
} from './petty-cash-types';
import { REQUEST_LOG_DIR, readTypes, type CatalogType } from './request-log-source';

const OUT_DIR = join(dirname(SNAPSHOT_PATH), 'sql');
export const EXTRA_ACTOR = 'script:osd-types-extra';
const PS01 = 'PS-01';

const PETTY = [
  {
    code: 'FI05',
    kind: 'ADVANCE',
    form: FI05_FORM_SCHEMA,
    receiverForm: FI05_RECEIVER_FORM_SCHEMA,
    requiredDocs: FI05_REQUIRED_DOCS,
    returnReasons: FI05_RETURN_REASON_CODES,
  },
  {
    code: 'FI06',
    kind: 'PETTY_CASH',
    form: FI06_FORM_SCHEMA,
    receiverForm: FI06_RECEIVER_FORM_SCHEMA,
    requiredDocs: [],
    returnReasons: FI06_RETURN_REASON_CODES,
  },
] as const;

export interface ExtraSql {
  readonly sql: string;
  readonly rollback: string;
  readonly receiverGrants: number;
  readonly flowSteps: Record<string, string[]>;
}

/** A Prisma row value as `lit` needs it: `DbNull` → NULL, JSON arrays as text (lit would write a Postgres array). */
function sqlValue(value: unknown): unknown {
  if (value === Prisma.DbNull) return null;
  if (Array.isArray(value)) return JSON.stringify(value);
  return value;
}

function sqlRow(row: object): Row {
  return Object.fromEntries(Object.entries(row).map(([k, v]) => [k, sqlValue(v)])) as Row;
}

/** The finance department: `FAC · Finance & Accounting` on the imported chart. */
function financeUnit(snapshot: OsdSnapshot): string {
  const unit = snapshot.orgUnits.find(
    (u) => u.kind !== 'POSITION' && String(u.name).split(' · ')[0] === 'FAC',
  );
  if (!unit) throw new Error('ไม่พบแผนก FAC ใน snapshot');
  return String(unit.id);
}

export function extraTypesSql(snapshot: OsdSnapshot, ps01: CatalogType, now: string): ExtraSql {
  if (ps01.code !== PS01) throw new Error(`expected ${PS01}, got ${ps01.code}`);
  const companyId = String(snapshot.raw.company.id);
  const fac = financeUnit(snapshot);

  // PS-01 is one more type of file 16's family: same form, guard and receiver grants.
  const presales = typesSql(snapshot, [ps01], now);

  const types = PETTY.map((t) => ({
    id: randomUUID(),
    code: t.code,
    name: PETTY_TYPES[t.code].name,
    // FI06's seed matches `FAC` exactly and misses the imported chart's `FAC · …`; FI05's finds it.
    receiverOrgUnitId: fac,
    // The same tagged form as the flow's REQUEST step: the requester's screen and the A2 save read this one.
    formSchema: withDisbursementBindings(t.form),
    receiverFormSchema: t.receiverForm,
    requiredDocs: JSON.stringify(t.requiredDocs),
    returnReasonCodes: JSON.stringify(t.returnReasons),
    approvalPolicy: {},
    slaHours: PETTY_TYPES[t.code].slaHours,
    slaCoverage: 'H8X5',
    active: true,
    createdAt: now,
    createdBy: EXTRA_ACTOR,
    updatedAt: now,
    updatedBy: EXTRA_ACTOR,
  }));

  const versions = types.map((t) => ({
    id: randomUUID(),
    companyId,
    requestTypeId: t.id,
    version: 1,
    publishedAt: now,
    publishedBy: EXTRA_ACTOR,
    schemaVersion: 2,
  }));

  const flowSteps: Record<string, string[]> = {};
  const steps: Row[] = [];
  const transitions: Row[] = [];
  PETTY.forEach((t, i) => {
    const flow = disbursementFlow(t.kind, t.form, fac);
    const rows = stepRows(flow);
    flowSteps[t.code] = rows.map((r) => r.code);
    steps.push(...rows.map((r) => sqlRow({ flowVersionId: versions[i].id, ...r })));
    transitions.push(...transitionRows(flow).map((r) => sqlRow({ flowVersionId: versions[i].id, ...r })));
  });

  const matrices = PETTY.map((t) => {
    const m = preApprovalMatrix(t.code);
    return sqlRow({
      companyId,
      ...m,
      effectiveFrom: m.effectiveFrom.toISOString(),
      publishedAt: m.publishedAt.toISOString(),
      createdAt: now,
      createdBy: EXTRA_ACTOR,
    });
  });

  const settings = [
    { companyId, advanceTypeCode: 'FI05', pettyCashTypeCode: 'FI06', ...WORK_STEPS, updatedAt: now, updatedBy: EXTRA_ACTOR },
  ];

  const audits = types.map((t) => ({
    eventType: 'request.type.created',
    companyId,
    actorUsername: EXTRA_ACTOR,
    resourceType: 'request_type',
    resourceId: t.id,
    after: { code: t.code, name: t.name, active: t.active },
    createdAt: now,
  }));

  const codes = PETTY.map((t) => lit(t.code)).join(', ');
  const subjects = matrices.map((m) => lit(m.subjectType)).join(', ');
  const guard = `DO $$
DECLARE taken text;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM "org_units" WHERE "id" = ${lit(fac)} AND "companyId" = ${lit(companyId)}) THEN
    RAISE EXCEPTION 'ไม่พบแผนก FAC (${fac}) ของ OSD ในฐานนี้ — หยุด ไม่เขียนอะไร';
  END IF;
  SELECT string_agg("code", ', ') INTO taken FROM "request_types" WHERE "code" IN (${codes});
  IF taken IS NOT NULL THEN
    RAISE EXCEPTION 'มีประเภทคำขอนี้ในฐานแล้ว: % — หยุด ไม่เขียนอะไร', taken;
  END IF;
  IF EXISTS (SELECT 1 FROM "disbursement_settings" WHERE "companyId" = ${lit(companyId)}) THEN
    RAISE EXCEPTION 'OSD มีการตั้งค่าการเบิก (disbursement_settings) อยู่แล้ว — หยุด ไม่เขียนอะไร';
  END IF;
  SELECT string_agg("subjectType", ', ') INTO taken FROM "approval_matrices" WHERE "companyId" = ${lit(companyId)} AND "subjectType" IN (${subjects});
  IF taken IS NOT NULL THEN
    RAISE EXCEPTION 'มีชุดอนุมัตินี้ในฐานแล้ว: % — หยุด ไม่เขียนอะไร', taken;
  END IF;
END $$;
`;

  const presalesBody = presales.sql.split('\n').slice(1).join('\n');
  const sql =
    `-- PS-01 + FI05 + FI06 (yarn osd:types-extra-sql, ${now}). Run after 16-request-types.sql with psql -1 -v ON_ERROR_STOP=1\n` +
    `-- ===== PS-01 (Request Log 2569, ฟอร์มชั่วคราวแบบไฟล์ 16)\n` +
    presalesBody +
    `-- ===== FI05 / FI06 (seed: petty, petty-claim, disbursement-flow)\n` +
    guard +
    insert('request_types', types) +
    insert('request_type_companies', types.map((t) => ({ requestTypeId: t.id, companyId, active: true }))) +
    insert('approval_matrices', matrices, { id: 'gen_random_uuid()' }) +
    insert('request_flow_versions', versions) +
    insert('request_flow_steps', steps, { id: 'gen_random_uuid()' }) +
    insert('request_flow_transitions', transitions, { id: 'gen_random_uuid()' }) +
    insert('disbursement_settings', settings, { id: 'gen_random_uuid()' }) +
    insert('audit_logs', audits, { id: 'gen_random_uuid()' });

  // Only what this file wrote and nothing uses yet; audit_logs stay (SUP-04), receiver grants stay (may be in use).
  const unused = (alias: string) => `NOT EXISTS (SELECT 1 FROM "requests" q WHERE q."requestTypeId" = ${alias}."id")`;
  const myTypes = `SELECT t."id" FROM "request_types" t WHERE ((t."createdBy" = ${lit(EXTRA_ACTOR)}) OR (t."code" = ${lit(PS01)} AND t."createdBy" = ${lit(TYPES_ACTOR)})) AND ${unused('t')}`;
  const myVersions = `SELECT v."id" FROM "request_flow_versions" v WHERE v."publishedBy" = ${lit(EXTRA_ACTOR)} AND v."requestTypeId" IN (${myTypes})`;
  const rollback =
    `-- Undo 19-request-types-extra.sql while no request uses PS-01/FI05/FI06. Run with psql -1 -v ON_ERROR_STOP=1\n` +
    `DO $$ BEGIN IF EXISTS (SELECT 1 FROM "disbursements" d JOIN "requests" q ON q."id" = d."requestId" WHERE q."typeCode" IN (${codes})) THEN RAISE EXCEPTION 'มีใบเบิกของ FI05/FI06 แล้ว — ถอยไม่ได้'; END IF; END $$;\n` +
    `DELETE FROM "disbursement_settings" WHERE "companyId" = ${lit(companyId)} AND "updatedBy" = ${lit(EXTRA_ACTOR)};\n` +
    `DELETE FROM "request_flow_transitions" WHERE "flowVersionId" IN (${myVersions});\n` +
    `DELETE FROM "request_flow_steps" WHERE "flowVersionId" IN (${myVersions});\n` +
    `DELETE FROM "request_flow_versions" WHERE "id" IN (${myVersions});\n` +
    `DELETE FROM "approval_matrices" m WHERE m."createdBy" = ${lit(EXTRA_ACTOR)} AND NOT EXISTS (SELECT 1 FROM "approval_cases" c WHERE c."matrixId" = m."id");\n` +
    `DELETE FROM "request_type_companies" WHERE "requestTypeId" IN (${myTypes});\n` +
    `DELETE FROM "request_types" WHERE "id" IN (${myTypes});\n`;

  return { sql, rollback, receiverGrants: presales.receiverGrants, flowSteps };
}

function main(): void {
  // JSON.parse is untyped; the file is the one osd-snapshot-export.ts wrote from this type.
  const snapshot = JSON.parse(readFileSync(SNAPSHOT_PATH, 'utf-8')) as OsdSnapshot;
  const ps01 = readTypes(REQUEST_LOG_DIR, new Set()).find((t) => t.code === PS01);
  if (!ps01) throw new Error(`ไม่พบ ${PS01} ใน 10_LIST_REQUEST_TYPE ของ ${REQUEST_LOG_DIR}`);

  const out = extraTypesSql(snapshot, ps01, new Date().toISOString());
  writeFileSync(join(OUT_DIR, '19-request-types-extra.sql'), out.sql);
  writeFileSync(join(OUT_DIR, '19-request-types-extra-rollback.sql'), out.rollback);

  console.log(`PS-01 · ${ps01.name} · ทีมรับ ${ps01.owner} · SLA ${ps01.slaDays} วัน · grant receiver เพิ่ม ${out.receiverGrants}`);
  for (const [code, steps] of Object.entries(out.flowSteps)) {
    console.log(`${code} · ${PETTY_TYPES[code as 'FI05' | 'FI06'].name} · flow: ${steps.join(' → ')} (ขั้นสร้างใบเบิก ${WORK_STEP})`);
  }
  console.log(`→ ${OUT_DIR}`);
}

if (require.main === module) main();
