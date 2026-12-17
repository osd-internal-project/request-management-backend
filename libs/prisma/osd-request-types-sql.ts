/**
 * OSD's request types from the 2569 Request Logs as data-only SQL, for a
 * database that already holds `osd-data.sql` (ids come from the snapshot).
 *
 *   yarn osd:types-sql
 *
 * Writes `16-request-types.sql` and its rollback beside the snapshot's SQL.
 * Reads no database. Only what the logs state: no eligible units and no
 * approval matrix (the logs carry neither), so every unit may raise every type
 * and a type completes without approval until one is set on screen.
 */
import { randomUUID } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { SNAPSHOT_PATH, type OsdSnapshot, type Row } from './osd-snapshot';
import { insert, lit } from './osd-snapshot-sql';
import { REQUEST_LOG_DIR, interimFormSchema, interimReceiverFormSchema, readTypes, type CatalogType } from './request-log-source';

const OUT_DIR = join(dirname(SNAPSHOT_PATH), 'sql');
export const ACTOR = 'script:osd-request-types';
const HOURS_PER_DAY = 8;

export interface TypesSql {
  readonly sql: string;
  readonly rollback: string;
  readonly receiverGrants: number;
}

/** A unit's department code: units are named `FAC · Finance & Accounting` (sync-osd-catalog). */
const deptCode = (unit: Row): string => String(unit.name).split(' · ')[0];

export function typesSql(snapshot: OsdSnapshot, types: CatalogType[], now: string): TypesSql {
  const companyId = String(snapshot.raw.company.id);
  const departments = snapshot.orgUnits.filter((u) => u.kind !== 'POSITION');
  const unitOf = (code: string): string => {
    const unit = departments.find((u) => deptCode(u) === code);
    if (!unit) throw new Error(`ไม่พบแผนก ${code} ใน snapshot (type ที่เจ้าของเป็น ${code})`);
    return String(unit.id);
  };

  const rows = types.map((t) => ({
    id: randomUUID(),
    code: t.code,
    name: t.name,
    receiverOrgUnitId: unitOf(t.owner),
    formSchema: interimFormSchema(),
    receiverFormSchema: interimReceiverFormSchema(),
    // requiredDocs / returnReasonCodes / subRequestTypes keep their '[]' default: lit() writes arrays as Postgres arrays.
    approvalPolicy: { mode: 'standard_chain', amount_field: 'amount', source_workflow: t.workflow || null, source_category: t.category || null },
    slaHours: t.slaDays === null ? null : t.slaDays * HOURS_PER_DAY,
    slaCoverage: 'H8X5',
    active: true,
    createdAt: now,
    createdBy: ACTOR,
    updatedAt: now,
    updatedBy: ACTOR,
  }));

  // Same rule as sync-osd-catalog: everyone placed under a receiving unit holds `receiver`.
  const receivingUnits = new Set(rows.map((r) => r.receiverOrgUnitId));
  const covered = new Set(
    snapshot.raw.orgClosure.filter((c) => receivingUnits.has(String(c.ancestorId))).map((c) => String(c.descendantId)),
  );
  const receiverRole = snapshot.raw.roles.find((r) => r.code === 'receiver' && r.companyId === companyId);
  if (!receiverRole) throw new Error('role receiver ของ OSD ไม่อยู่ใน snapshot');
  const holders = new Set(snapshot.raw.userRoles.filter((g) => g.roleId === receiverRole.id).map((g) => String(g.userId)));
  const grants = snapshot.memberships
    .filter((m) => covered.has(String(m.orgUnitId)) && !holders.has(String(m.userId)))
    .map((m) => ({ id: randomUUID(), userId: m.userId, roleId: receiverRole.id, companyId, source: 'MANUAL', grantedAt: now }));

  const codes = rows.map((r) => lit(r.code)).join(', ');
  const units = [...receivingUnits].map(lit).join(', ');
  const guard = `DO $$
DECLARE taken text;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM "companies" WHERE "id" = ${lit(companyId)} AND "code" = 'OSD') THEN
    RAISE EXCEPTION 'บริษัท OSD ในฐานนี้ไม่ใช่ id ${companyId} จาก osd-data.sql — หยุด ไม่เขียนอะไร';
  END IF;
  IF (SELECT count(*) FROM "org_units" WHERE "id" IN (${units})) <> ${receivingUnits.size} THEN
    RAISE EXCEPTION 'แผนกรับเรื่องบางแผนกไม่มีในฐานนี้ — หยุด ไม่เขียนอะไร';
  END IF;
  SELECT string_agg("code", ', ') INTO taken FROM "request_types" WHERE "code" IN (${codes});
  IF taken IS NOT NULL THEN
    RAISE EXCEPTION 'มีประเภทคำขอนี้ในฐานแล้ว: % — หยุด ไม่เขียนอะไร', taken;
  END IF;
END $$;
`;

  // Audit ids are drawn at load: rollback keeps audit rows, so a reload must not reuse them.
  const audits = rows.map((r) => ({
    eventType: 'request.type.created',
    companyId,
    actorUsername: ACTOR,
    resourceType: 'request_type',
    resourceId: r.id,
    after: { code: r.code, name: r.name, active: r.active },
    createdAt: now,
  }));

  const sql =
    `-- ${rows.length} request types from the 2569 Request Logs (yarn osd:types-sql, ${now}). Run with psql -1 -v ON_ERROR_STOP=1\n` +
    guard +
    insert('request_types', rows) +
    insert('request_type_companies', rows.map((r) => ({ requestTypeId: r.id, companyId, active: true }))) +
    insert('user_roles', grants, {}, 'ON CONFLICT ("userId", "roleId", "companyId") DO NOTHING') +
    insert('audit_logs', audits, { id: 'gen_random_uuid()' });

  // Leaves receiver grants and audit rows: grants may be in use, audit_logs is append-only (SUP-04).
  const mine = `"createdBy" = ${lit(ACTOR)} AND NOT EXISTS (SELECT 1 FROM "requests" q WHERE q."requestTypeId" = t."id")`;
  const rollback =
    `-- Undo 16-request-types.sql for types no request uses yet. Run with psql -1 -v ON_ERROR_STOP=1\n` +
    `DELETE FROM "request_type_companies" WHERE "requestTypeId" IN (SELECT t."id" FROM "request_types" t WHERE ${mine});\n` +
    `DELETE FROM "request_types" t WHERE ${mine};\n`;

  return { sql, rollback, receiverGrants: grants.length };
}

function main(): void {
  // JSON.parse is untyped; the file is the one osd-snapshot-export.ts wrote from this type.
  const snapshot = JSON.parse(readFileSync(SNAPSHOT_PATH, 'utf-8')) as OsdSnapshot;
  const types = readTypes(REQUEST_LOG_DIR).sort((a, b) => a.code.localeCompare(b.code));
  const out = typesSql(snapshot, types, new Date().toISOString());

  writeFileSync(join(OUT_DIR, '16-request-types.sql'), out.sql);
  writeFileSync(join(OUT_DIR, '16-request-types-rollback.sql'), out.rollback);
  console.log(`ประเภทคำขอ ${types.length} ตัว · grant receiver เพิ่ม ${out.receiverGrants} → ${OUT_DIR}`);
  for (const t of types) console.log(`  ${t.code}  ${t.owner.padEnd(4)} ${t.workflow || '-'}  ${t.slaDays ?? '-'}d  ${t.name}`);
}

if (require.main === module) main();
