/**
 * Repairs what `20-requests.sql` loaded onto prod against the Excel spec
 * (`20_FIELD_DICTIONARY`), as SQL for a database this machine cannot reach.
 *
 *   yarn osd:repair-sql
 *
 * Writes `22b-repair{,-check,-rollback}.sql` and `22b-repair-report.md`. Touches only
 * rows `20-requests.sql` created, OSD's `receiver` role and the request types OSD
 * uses. Each row's state before the first run is kept in schema `osd_repair_22b`; a
 * re-run changes nothing. No status, approval case or SLA clock is written.
 */
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { SNAPSHOT_PATH, type OsdSnapshot } from './osd-snapshot';
import { lit } from './osd-snapshot-sql';
import {
  IMPORT_ACTOR,
  employeeCodeOf,
  normalizeSourceId,
  planImport,
  readLogs,
  type LegacyRequest,
  type Logs,
  type Plan,
  type SheetRow,
} from './osd-requests-sql';
import { RECEIVER_SIDE_FIELDS, REQUEST_LOG_DIR, interimReceiverFormSchema, type Row } from './request-log-source';

const OUT_DIR = join(dirname(SNAPSHOT_PATH), 'sql');
export const REPAIR_ACTOR = 'script:osd-repair-22b';
export const BACKUP_SCHEMA = 'osd_repair_22b';
const SENSITIVE = 'request.sensitive.read';

// ---------------------------------------------------------------- plan

export type CompletedFrom = 'action_log' | 'recorded_at' | 'submitted_at';

/** What the Excel says about one imported request that 20 did not load where it belongs. */
export interface RepairRow {
  readonly key: string;
  readonly completedAt: string | null;
  readonly completedFrom: CompletedFrom | null;
  /** From `02_ACTION_LOG` (whoever completed, else received, else assigned it — never the requester), else X's code. */
  readonly receiverEmp: string | null;
  readonly receiverFrom: 'action_log' | 'column_x' | null;
  /** Column X typed as a name, no employee code. */
  readonly receiverName: string | null;
  readonly targetSystemRef: string | null;
  /** `legacy_doc_no` as 20 wrote it (X · AC) and as the sheet has it. */
  readonly legacyJoined: string | null;
  readonly legacyOriginal: string | null;
}

const RECEIVER_ACTIONS = ['COMPLETED', 'RECEIVED', 'ASSIGNED'] as const;

const bangkokDay = (iso: string): string => new Date(Date.parse(iso) + 7 * 3600_000).toISOString().slice(0, 10);
const bangkok5pm = (day: string): string => new Date(`${day}T17:00:00+07:00`).toISOString();

function latest(rows: SheetRow[], action: string): SheetRow | undefined {
  return rows
    .filter((a) => a.text('action').toUpperCase() === action && a.date('action_date'))
    .sort((a, b) => (a.date('action_date') as string).localeCompare(b.date('action_date') as string) || a.row - b.row)
    .pop();
}

/** The completion date 20 left empty: last COMPLETED action, else the recorded date, else the submitted date. */
function completedOf(q: LegacyRequest, sheet: SheetRow | undefined, acts: SheetRow[]): Pick<RepairRow, 'completedAt' | 'completedFrom'> {
  if (q.completedAt || (q.status !== 'completed' && q.status !== 'closed')) return { completedAt: null, completedFrom: null };
  const done = latest(acts, 'COMPLETED')?.date('action_date');
  if (done) return { completedAt: bangkok5pm(done), completedFrom: 'action_log' };
  const recorded = sheet?.date('recorded_at');
  if (recorded) return { completedAt: bangkok5pm(recorded), completedFrom: 'recorded_at' };
  return { completedAt: bangkok5pm(bangkokDay(q.submittedAt)), completedFrom: 'submitted_at' };
}

function receiverEmpOf(q: LegacyRequest, acts: SheetRow[]): string | null {
  for (const action of RECEIVER_ACTIONS) {
    const rows = acts.filter((a) => {
      const emp = employeeCodeOf(a.text('actor'));
      return a.text('action').toUpperCase() === action && emp && emp !== q.requesterEmp;
    });
    const last = rows.sort((a, b) => (a.date('action_date') ?? '').localeCompare(b.date('action_date') ?? '') || a.row - b.row).pop();
    if (last) return employeeCodeOf(last.text('actor'));
  }
  return null;
}

/** One row per imported request that needs any of: a completion date, a receiver, or AC moved off `legacy_doc_no`. */
export function planRepair(logs: Logs, plan: Plan): RepairRow[] {
  const sheetRows = new Map(logs.requests.map((r) => [`${r.file}:${r.row}`, r]));
  const actions = new Map<string, SheetRow[]>();
  for (const a of logs.actions) {
    const key = normalizeSourceId(a.text('id'));
    actions.set(key, [...(actions.get(key) ?? []), a]);
  }

  const out: RepairRow[] = [];
  for (const q of plan.requests) {
    const sheet = q.fromActionLog ? undefined : sheetRows.get(`${q.file}:${q.row}`);
    const acts = actions.get(sheet ? normalizeSourceId(sheet.text('id')) : q.key) ?? [];
    const { completedAt, completedFrom } = completedOf(q, sheet, acts);

    // X is "รหัส · ชื่อ" per the dictionary; 20 only read EMP-/CONSULT- codes, so `M-008 · นาย…` got no receiver.
    const typed = sheet?.text('assignee') ?? '';
    const [typedCode, typedName] = typed.includes('·') ? typed.split('·').map((s) => s.trim()) : ['', typed];
    const fromLog = q.receiverEmp ? null : receiverEmpOf(q, acts);
    const receiverEmp = q.receiverEmp ? null : fromLog ?? (typedCode.toUpperCase() || null);
    const receiverFrom = q.receiverEmp ? null : fromLog ? 'action_log' : receiverEmp || typedName ? 'column_x' : null;
    const receiverName = !q.receiverEmp && typedName ? typedName : null;

    const targetSystemRef = sheet?.text('target_system_ref') || null;
    const legacyOriginal = targetSystemRef ? sheet?.text('legacy_doc_no') || null : null;
    const legacyJoined = targetSystemRef ? [legacyOriginal, targetSystemRef].filter(Boolean).join(' · ') : null;

    if (completedAt || receiverEmp || receiverName || targetSystemRef) {
      out.push({ key: q.key, completedAt, completedFrom, receiverEmp, receiverFrom, receiverName, targetSystemRef, legacyJoined, legacyOriginal });
    }
  }
  return out;
}

// ---------------------------------------------------------------- SQL

export interface RepairSql {
  readonly sql: string;
  readonly check: string;
  readonly rollback: string;
}

/** A typed Thai name compared without title or spaces: `นาย สมชาย ใจดี` = `สมชายใจดี`. */
const norm = (sql: string): string =>
  `lower(regexp_replace(regexp_replace(${sql}, '^\\s*(นางสาว|นาง|นาย|น\\.ส\\.|คุณ)\\s*', ''), '\\s+', '', 'g'))`;

const values = (rows: string[][]): string => rows.map((r) => `  (${r.join(', ')})`).join(',\n');

/** psql `?|` arrays of the receiver-side keys. */
const SIDE_KEYS = `ARRAY[${RECEIVER_SIDE_FIELDS.map(lit).join(', ')}]`;
const dropSide = (sql: string, path = ''): string =>
  RECEIVER_SIDE_FIELDS.reduce((acc, f) => (path ? `(${acc} #- '{${path},${f}}')` : `(${acc} - ${lit(f)})`), sql);

/** The latest published, non-retired matrix decides, as `ApprovalMatrixRepository.findEffective` does. */
const noMatrix = (company: string, typeCodeSql: string): string => `NOT EXISTS (
     SELECT 1 FROM (SELECT m."retired" FROM "approval_matrices" m
                     WHERE m."companyId" = ${company} AND m."subjectType" = 'request:' || ${typeCodeSql}
                       AND m."publishedAt" IS NOT NULL AND m."effectiveFrom" <= now()
                     ORDER BY m."effectiveFrom" DESC, m."version" DESC LIMIT 1) l
      WHERE NOT l."retired")`;

export function repairSql(rows: RepairRow[], companyId: string, now: string): RepairSql {
  const company = lit(companyId);
  const marker = lit(IMPORT_ACTOR);
  const actor = lit(REPAIR_ACTOR);
  const schema = lit(interimReceiverFormSchema());
  const imported = `q."companyId" = ${company} AND q."createdBy" = ${marker}`;
  const osdUser = `FROM "users" u JOIN "user_companies" uc ON uc."userId" = u."id" AND uc."companyId" = ${company}`;
  const osdTypes = `t."id" IN (SELECT tc."requestTypeId" FROM "request_type_companies" tc WHERE tc."companyId" = ${company})`;

  const header = `-- 22b: repair of what 20-requests.sql loaded, against 20_FIELD_DICTIONARY (yarn osd:repair-sql, ${now}).
-- Run after 20 and 22a: psql -v ON_ERROR_STOP=1 -1 -f 22b-repair.sql — a re-run changes nothing.
-- Keeps every touched row's earlier state in schema ${BACKUP_SCHEMA}; 22b-repair-rollback.sql puts it back.
SET TIME ZONE 'UTC';
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM "companies" WHERE "id" = ${company} AND "code" = 'OSD') THEN
    RAISE EXCEPTION 'บริษัท OSD (id ${companyId}) ไม่ตรงกับฐานนี้ — หยุด ไม่เขียนอะไร';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM "requests" q WHERE ${imported}) THEN
    RAISE EXCEPTION 'ยังไม่มีคำขอจาก 20-requests.sql — ไม่มีอะไรให้ซ่อม — หยุด';
  END IF;
END $$;
`;

  const backup = `
CREATE SCHEMA IF NOT EXISTS ${BACKUP_SCHEMA};
CREATE TABLE IF NOT EXISTS ${BACKUP_SCHEMA}.requests_before (
  "id" text PRIMARY KEY, "formData" jsonb, "receiverFormData" jsonb, "typeSnapshot" jsonb,
  "receiverUserId" text, "assigneeUserId" text, "completedAt" timestamp(3), "closedAt" timestamp(3),
  "updatedAt" timestamp(3), "updatedBy" text, saved_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS ${BACKUP_SCHEMA}.request_types_before (
  "id" text PRIMARY KEY, "formSchema" jsonb, "receiverFormSchema" jsonb, "updatedAt" timestamp(3), "updatedBy" text,
  saved_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS ${BACKUP_SCHEMA}.role_permissions_removed (
  "roleId" text, "permissionCode" text, saved_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY ("roleId", "permissionCode")
);
-- First run only: a later run keeps the state from before the first.
INSERT INTO ${BACKUP_SCHEMA}.requests_before ("id", "formData", "receiverFormData", "typeSnapshot", "receiverUserId",
       "assigneeUserId", "completedAt", "closedAt", "updatedAt", "updatedBy")
SELECT q."id", q."formData", q."receiverFormData", q."typeSnapshot", q."receiverUserId", q."assigneeUserId",
       q."completedAt", q."closedAt", q."updatedAt", q."updatedBy"
  FROM "requests" q WHERE ${imported}
ON CONFLICT ("id") DO NOTHING;
INSERT INTO ${BACKUP_SCHEMA}.request_types_before ("id", "formSchema", "receiverFormSchema", "updatedAt", "updatedBy")
SELECT t."id", t."formSchema", t."receiverFormSchema", t."updatedAt", t."updatedBy"
  FROM "request_types" t WHERE ${osdTypes} AND t."formSchema"->'properties' ?| ${SIDE_KEYS}
ON CONFLICT ("id") DO NOTHING;

DROP TABLE IF EXISTS _repair, _receiver, _done;
CREATE TEMP TABLE _done (step text, n int);
CREATE TEMP TABLE _repair (
  key text PRIMARY KEY, completed_at timestamptz, completed_from text, receiver_emp text, receiver_from text, receiver_name text,
  target_system_ref text, legacy_joined text, legacy_original text
);
${
  rows.length
    ? `INSERT INTO _repair VALUES\n${values(
        rows.map((r) =>
          [r.key, r.completedAt, r.completedFrom, r.receiverEmp, r.receiverFrom, r.receiverName, r.targetSystemRef, r.legacyJoined, r.legacyOriginal].map(lit),
        ),
      )};`
    : '-- nothing staged'
}
`;

  const role = `
-- 1. OSD's receiver role drops ${SENSITIVE}: §5.4 forbids it beside admin.*, and no OSD type has an x-sensitive field.
DO $$
DECLARE v_role text; v_before jsonb;
BEGIN
  SELECT r."id" INTO v_role FROM "roles" r WHERE r."companyId" = ${company} AND r."code" = 'receiver';
  IF v_role IS NULL OR NOT EXISTS (SELECT 1 FROM "role_permissions" WHERE "roleId" = v_role AND "permissionCode" = ${lit(SENSITIVE)}) THEN
    INSERT INTO _done VALUES ('1 role receiver', 0);
    RETURN;
  END IF;
  SELECT jsonb_agg("permissionCode" ORDER BY "permissionCode") INTO v_before FROM "role_permissions" WHERE "roleId" = v_role;
  INSERT INTO ${BACKUP_SCHEMA}.role_permissions_removed ("roleId", "permissionCode") VALUES (v_role, ${lit(SENSITIVE)}) ON CONFLICT DO NOTHING;
  DELETE FROM "role_permissions" WHERE "roleId" = v_role AND "permissionCode" = ${lit(SENSITIVE)};
  UPDATE "roles" SET "updatedAt" = now(), "updatedBy" = ${actor} WHERE "id" = v_role;
  INSERT INTO "audit_logs" ("id", "eventType", "companyId", "actorUsername", "resourceType", "resourceId", "before", "after", "createdAt")
  VALUES (gen_random_uuid(), 'role.updated', ${company}, ${actor}, 'role', v_role,
          jsonb_build_object('permissions', v_before),
          jsonb_build_object('permissions', (SELECT jsonb_agg("permissionCode" ORDER BY "permissionCode") FROM "role_permissions" WHERE "roleId" = v_role),
                             'reason', 'separation_of_duties: admin may hold receiver'),
          now());
  INSERT INTO _done VALUES ('1 role receiver', 1);
END $$;
`;

  const completed = `
-- 2. completedAt that 20 left empty (no close date in Y): 02 COMPLETED → AJ recorded date → submitted date, marked estimated.
WITH u AS (
  UPDATE "requests" q
     SET "completedAt" = r.completed_at,
         "closedAt" = CASE WHEN q."status" = 'closed' THEN coalesce(q."closedAt", r.completed_at) ELSE q."closedAt" END,
         "formData" = q."formData" || jsonb_build_object('completed_at_estimated', true, 'completed_at_from', r.completed_from),
         "updatedAt" = now(), "updatedBy" = ${actor}
    FROM _repair r
   WHERE ${imported} AND q."formData"->>'source_request_id' = r.key
     AND r.completed_at IS NOT NULL AND q."status" IN ('completed', 'closed') AND q."completedAt" IS NULL
  RETURNING 1)
INSERT INTO _done SELECT '2 completedAt', count(*) FROM u;
`;

  const receiver = `
-- 3. Receiver where 20 found none: the 02_ACTION_LOG person, else X's code, else X's name matched to exactly one OSD user.
CREATE TEMP TABLE _receiver AS
SELECT r.key, coalesce(e."id", n."id") AS user_id,
       CASE WHEN e."id" IS NOT NULL THEN r.receiver_from WHEN n."id" IS NOT NULL THEN 'column_x_name' END AS source
  FROM _repair r
  LEFT JOIN LATERAL (SELECT u."id" ${osdUser} WHERE upper(u."employeeId") = r.receiver_emp LIMIT 1) e ON true
  LEFT JOIN LATERAL (SELECT min(u."id") AS "id" ${osdUser}
                      WHERE r.receiver_name IS NOT NULL
                        AND (${norm('u."displayName"')} = ${norm('r.receiver_name')}
                             OR ${norm(`coalesce(u."firstName", '') || coalesce(u."lastName", '')`)} = ${norm('r.receiver_name')})
                     HAVING count(DISTINCT u."id") = 1) n ON true
 WHERE r.receiver_emp IS NOT NULL OR r.receiver_name IS NOT NULL;
WITH u AS (
  UPDATE "requests" q
     SET "receiverUserId" = x.user_id,
         "assigneeUserId" = CASE WHEN q."status" IN ('submitted', 'returned') THEN q."assigneeUserId" ELSE coalesce(q."assigneeUserId", x.user_id) END,
         "formData" = q."formData" || jsonb_build_object('receiver_from', x.source),
         "updatedAt" = now(), "updatedBy" = ${actor}
    FROM _receiver x
   WHERE ${imported} AND q."formData"->>'source_request_id' = x.key
     AND q."receiverUserId" IS NULL AND x.user_id IS NOT NULL AND x.user_id <> q."requesterId"
  RETURNING 1)
INSERT INTO _done SELECT '3 receiver', count(*) FROM u;
`;

  const accepted = `
-- 4. request.accepted for completed requests whose type has no approval matrix — what complete() writes, so close() finds it.
WITH ins AS (
  INSERT INTO "request_events" ("id", "requestId", "seq", "type", "actorId", "actorLabel", "fromStatus", "toStatus", "data", "createdAt")
  SELECT gen_random_uuid(), q."id", coalesce((SELECT max(x."seq") FROM "request_events" x WHERE x."requestId" = q."id"), 0) + 1,
         'request.accepted', NULL, 'ระบบ (ซ่อมข้อมูลนำเข้า)', 'completed'::"RequestStatus", 'completed'::"RequestStatus",
         jsonb_build_object('reason', 'no_approval_matrix', 'accepted_at', 'import_repair', 'repair', '22b'),
         coalesce(q."completedAt", now())
    FROM "requests" q
   WHERE ${imported} AND q."status" = 'completed'
     AND NOT EXISTS (SELECT 1 FROM "request_events" x WHERE x."requestId" = q."id" AND x."type" = 'request.accepted')
     AND ${noMatrix(company, 'q."typeCode"')}
  RETURNING 1)
INSERT INTO _done SELECT '4 request.accepted', count(*) FROM ins;
`;

  const forms = `
-- 5. Receiver form: W, X, AA leave the requester's form; AA + AC become the receiver's form.
WITH u AS (
  UPDATE "request_types" t
     SET "formSchema" = ${dropSide('t."formSchema"', 'properties')},
         "receiverFormSchema" = CASE WHEN t."receiverFormSchema" IS NULL OR jsonb_typeof(t."receiverFormSchema") = 'null'
                                     THEN ${schema}::jsonb ELSE t."receiverFormSchema" END,
         "updatedAt" = now(), "updatedBy" = ${actor}
   WHERE ${osdTypes} AND t."formSchema"->'properties' ?| ${SIDE_KEYS}
  RETURNING 1)
INSERT INTO _done SELECT '5a request_types', count(*) FROM u;

-- Old requests: values move with the form; their snapshot gets the same two forms (a correction of the import, not a rule change).
WITH n AS (
  SELECT q."id",
         ${dropSide(`CASE WHEN r.legacy_joined IS NOT NULL AND q."formData"->>'legacy_doc_no' = r.legacy_joined
                THEN CASE WHEN r.legacy_original IS NULL THEN q."formData" - 'legacy_doc_no'
                          ELSE jsonb_set(q."formData", '{legacy_doc_no}', to_jsonb(r.legacy_original)) END
                ELSE q."formData" END`)} AS form,
         q."receiverFormData" || jsonb_strip_nulls(jsonb_build_object(
           'result_summary', CASE WHEN q."receiverFormData" ? 'result_summary' THEN NULL ELSE nullif(b."formData"->>'result_summary', '') END,
           'target_system_ref', CASE WHEN q."receiverFormData" ? 'target_system_ref' THEN NULL ELSE r.target_system_ref END)) AS recv,
         CASE WHEN q."typeSnapshot" IS NULL OR NOT coalesce(b."typeSnapshot"->'formSchema'->'properties' ?| ${SIDE_KEYS}, false) THEN q."typeSnapshot"
              ELSE ${dropSide(`CASE WHEN q."typeSnapshot"->'receiverFormSchema' IS NULL OR jsonb_typeof(q."typeSnapshot"->'receiverFormSchema') = 'null'
                    THEN jsonb_set(q."typeSnapshot", '{receiverFormSchema}', ${schema}::jsonb) ELSE q."typeSnapshot" END`, 'formSchema,properties')}
         END AS snap
    FROM "requests" q
    JOIN ${BACKUP_SCHEMA}.requests_before b ON b."id" = q."id"
    LEFT JOIN _repair r ON r.key = q."formData"->>'source_request_id'
   WHERE ${imported}),
u AS (
  UPDATE "requests" q SET "formData" = n.form, "receiverFormData" = n.recv, "typeSnapshot" = n.snap,
         "updatedAt" = now(), "updatedBy" = ${actor}
    FROM n
   WHERE q."id" = n."id"
     AND (q."formData" IS DISTINCT FROM n.form OR q."receiverFormData" IS DISTINCT FROM n.recv OR q."typeSnapshot" IS DISTINCT FROM n.snap)
  RETURNING 1)
INSERT INTO _done SELECT '5b requests forms', count(*) FROM u;
`;

  const finish = `
INSERT INTO "audit_logs" ("id", "eventType", "companyId", "actorUsername", "resourceType", "resourceId", "after", "createdAt")
SELECT gen_random_uuid(), 'request.import_repaired', ${company}, ${actor}, 'request', 'request-log-2569',
       (SELECT jsonb_object_agg(step, n) FROM _done), now()
 WHERE EXISTS (SELECT 1 FROM _done WHERE n > 0);

SELECT step, n FROM _done ORDER BY step;
SELECT 'ผู้รับที่หาไม่เจอ' AS what, r.key, r.receiver_emp, r.receiver_name FROM _repair r
  JOIN "requests" q ON ${imported} AND q."formData"->>'source_request_id' = r.key
 WHERE (r.receiver_emp IS NOT NULL OR r.receiver_name IS NOT NULL) AND q."receiverUserId" IS NULL ORDER BY r.key;
`;

  const check = `-- Read-only: what 22b-repair.sql would meet on this database. Safe to run any time (before and after).
SET TIME ZONE 'UTC';
SELECT 'บทบาท receiver ยังมี ${SENSITIVE}' AS what, count(*) AS n FROM "role_permissions" rp JOIN "roles" r ON r."id" = rp."roleId"
 WHERE r."companyId" = ${company} AND r."code" = 'receiver' AND rp."permissionCode" = ${lit(SENSITIVE)}
UNION ALL SELECT 'ประเภทของ OSD ที่มีช่อง x-sensitive (ควรเป็น 0)', count(*) FROM "request_types" t WHERE ${osdTypes} AND t."formSchema"::text LIKE '%x-sensitive%'
UNION ALL SELECT 'ประเภทของ OSD ที่ฟอร์มผู้ยื่นยังมีช่องฝั่งผู้รับ', count(*) FROM "request_types" t WHERE ${osdTypes} AND t."formSchema"->'properties' ?| ${SIDE_KEYS}
UNION ALL SELECT 'ประเภทของ OSD ที่ไม่มีฟอร์มผู้รับ', count(*) FROM "request_types" t WHERE ${osdTypes} AND (t."receiverFormSchema" IS NULL OR jsonb_typeof(t."receiverFormSchema") = 'null')
UNION ALL SELECT 'คำขอนำเข้า: formData ยังมีช่องฝั่งผู้รับ', count(*) FROM "requests" q WHERE ${imported} AND q."formData" ?| ${SIDE_KEYS}
UNION ALL SELECT 'คำขอนำเข้า: completed ไม่มี request.accepted (ประเภทไม่มีตารางอนุมัติ)', count(*) FROM "requests" q
 WHERE ${imported} AND q."status" = 'completed' AND ${noMatrix(company, 'q."typeCode"')}
   AND NOT EXISTS (SELECT 1 FROM "request_events" x WHERE x."requestId" = q."id" AND x."type" = 'request.accepted')
UNION ALL SELECT 'คำขอนำเข้า: completed ไม่มี request.accepted (ประเภทมีตารางอนุมัติ — 22b ไม่แตะ)', count(*) FROM "requests" q
 WHERE ${imported} AND q."status" = 'completed' AND NOT ${noMatrix(company, 'q."typeCode"')}
   AND NOT EXISTS (SELECT 1 FROM "request_events" x WHERE x."requestId" = q."id" AND x."type" = 'request.accepted')
UNION ALL SELECT 'คำขอนำเข้า: completed/closed ไม่มีวันเสร็จ', count(*) FROM "requests" q WHERE ${imported} AND q."status" IN ('completed', 'closed') AND q."completedAt" IS NULL
UNION ALL SELECT 'คำขอนำเข้า: ไม่มีผู้รับ', count(*) FROM "requests" q WHERE ${imported} AND q."receiverUserId" IS NULL
UNION ALL SELECT 'คำขอนำเข้าที่ 22b แก้แล้ว', count(*) FROM "requests" q WHERE ${imported} AND q."updatedBy" = ${actor}
UNION ALL SELECT 'request.accepted ที่ 22b เขียน', count(*) FROM "request_events" e WHERE e."data"->>'repair' = '22b';
SELECT 'คนที่ถือทั้งบทบาท receiver และสิทธิ์ admin.* ใน OSD' AS what, u."username", u."displayName"
  FROM "user_roles" ur JOIN "roles" r ON r."id" = ur."roleId" AND r."code" = 'receiver' JOIN "users" u ON u."id" = ur."userId"
 WHERE ur."companyId" = ${company}
   AND EXISTS (SELECT 1 FROM "user_roles" ur2 JOIN "role_permissions" rp ON rp."roleId" = ur2."roleId"
                WHERE ur2."userId" = ur."userId" AND ur2."companyId" = ${company} AND rp."permissionCode" LIKE 'admin.%');
SELECT 'ประเภทที่ใช้ฟอร์มชั่วคราวร่วมกับบริษัทอื่น' AS what, t."code", c."code" AS company
  FROM "request_types" t JOIN "request_type_companies" tc ON tc."requestTypeId" = t."id" JOIN "companies" c ON c."id" = tc."companyId"
 WHERE ${osdTypes} AND tc."companyId" <> ${company} AND t."formSchema"->'properties' ?| ${SIDE_KEYS} ORDER BY t."code", c."code";
SELECT 'มีสำเนาก่อนซ่อมแล้ว' AS what, count(*) AS n FROM information_schema.tables WHERE table_schema = ${lit(BACKUP_SCHEMA)};
`;

  const rollback = `-- Undo 22b-repair.sql for rows nobody has changed since it ran. Run with psql -1 -v ON_ERROR_STOP=1
SET TIME ZONE 'UTC';
WITH u AS (
  UPDATE "requests" q
     SET "formData" = b."formData", "receiverFormData" = b."receiverFormData", "typeSnapshot" = b."typeSnapshot",
         "receiverUserId" = b."receiverUserId", "assigneeUserId" = b."assigneeUserId",
         "completedAt" = b."completedAt", "closedAt" = b."closedAt", "updatedAt" = b."updatedAt", "updatedBy" = b."updatedBy"
    FROM ${BACKUP_SCHEMA}.requests_before b
   WHERE q."id" = b."id" AND q."updatedBy" = ${actor}
  RETURNING 1)
SELECT count(*) AS requests_restored FROM u;
-- Only an accepted event nothing came after (a close since then keeps it).
WITH d AS (
  DELETE FROM "request_events" e
   WHERE e."type" = 'request.accepted' AND e."data"->>'repair' = '22b'
     AND NOT EXISTS (SELECT 1 FROM "request_events" x WHERE x."requestId" = e."requestId" AND x."seq" > e."seq")
  RETURNING 1)
SELECT count(*) AS accepted_removed FROM d;
WITH u AS (
  UPDATE "request_types" t SET "formSchema" = b."formSchema", "receiverFormSchema" = b."receiverFormSchema",
         "updatedAt" = b."updatedAt", "updatedBy" = b."updatedBy"
    FROM ${BACKUP_SCHEMA}.request_types_before b
   WHERE t."id" = b."id" AND t."updatedBy" = ${actor}
  RETURNING 1)
SELECT count(*) AS request_types_restored FROM u;
-- ${SENSITIVE} goes back only while no receiver also holds admin.* — otherwise it would break §5.4.
WITH ins AS (
  INSERT INTO "role_permissions" ("roleId", "permissionCode")
  SELECT p."roleId", p."permissionCode" FROM ${BACKUP_SCHEMA}.role_permissions_removed p
   WHERE NOT EXISTS (SELECT 1 FROM "user_roles" ur JOIN "user_roles" ur2 ON ur2."userId" = ur."userId" AND ur2."companyId" = ur."companyId"
                       JOIN "role_permissions" rp ON rp."roleId" = ur2."roleId"
                      WHERE ur."roleId" = p."roleId" AND rp."permissionCode" LIKE 'admin.%')
  ON CONFLICT DO NOTHING
  RETURNING "roleId"),
a AS (
  INSERT INTO "audit_logs" ("id", "eventType", "companyId", "actorUsername", "resourceType", "resourceId", "after", "createdAt")
  SELECT gen_random_uuid(), 'role.updated', ${company}, ${actor}, 'role', i."roleId",
         jsonb_build_object('permission_restored', ${lit(SENSITIVE)}, 'reason', '22b rollback'), now()
    FROM ins i
  RETURNING 1)
SELECT (SELECT count(*) FROM ins) AS role_permissions_restored, (SELECT count(*) FROM a) AS audited;
SELECT count(*) AS requests_kept_because_changed_since FROM "requests" q JOIN ${BACKUP_SCHEMA}.requests_before b ON b."id" = q."id"
 WHERE q."updatedBy" IS DISTINCT FROM b."updatedBy";
-- The backup stays. After checking the result: DROP SCHEMA ${BACKUP_SCHEMA} CASCADE;
`;

  return { sql: header + backup + role + completed + receiver + accepted + forms + finish, check, rollback };
}

// ---------------------------------------------------------------- report

interface SideRow {
  readonly file: string;
  readonly sheet: string;
  readonly row: number;
  readonly key: string;
  readonly text: string;
}

/** Data rows of 03/04/05 in every book, read raw: they are not imported, only listed. */
function sideSheets(dir: string): SideRow[] {
  const out: SideRow[] = [];
  for (const book of readdirSync(dir).sort()) {
    for (const sheet of ['03_ITEM_LINE', '04_EXTRA_FIELD', '05_ATTACHMENT_LOG']) {
      let rows: Row[];
      try {
        // The extractor writes `Row[]`; scripts/extract-request-log.py is the contract.
        rows = JSON.parse(readFileSync(join(dir, book, `${sheet}.json`), 'utf8')) as Row[];
      } catch (e) {
        // readFileSync throws ErrnoException; a book without this sheet is fine, anything else is not.
        if ((e as NodeJS.ErrnoException).code === 'ENOENT') continue;
        throw e;
      }
      for (const r of rows.filter((x) => x.row >= 6 && String(x.cells.B ?? '').trim())) {
        const text = Object.entries(r.cells)
          .filter(([col]) => col > 'B')
          .map(([, v]) => String(v ?? '').replace(/\s+/g, ' ').trim())
          .filter(Boolean)
          .join(' · ');
        out.push({ file: book.split('_')[0], sheet: sheet.slice(0, 2), row: r.row, key: normalizeSourceId(String(r.cells.B)), text });
      }
    }
  }
  return out;
}

function sideNote(r: SideRow, keys: ReadonlySet<string>): string {
  if (!keys.has(r.key)) return 'ไม่มีคำขอเลขนี้ในไฟล์ 01 — แถวตัวอย่างของแม่แบบ ไม่ลง';
  if (r.text.includes('<ใส่')) return 'ยังเป็นข้อความตัวอย่าง "<ใส่…>" — ไม่ลง';
  if (r.sheet === '05') return 'ลิงก์จริง — แนบเองในหน้าคำขอ';
  return 'ไม่ลง — ตรวจกับคำขอจริงก่อน (รายการไม่ตรงกับใบในไฟล์ 01)';
}

export function repairReport(rows: RepairRow[], logs: Logs, plan: Plan, side: SideRow[], now: string): string {
  const keys = new Set(plan.requests.map((q) => q.key));
  const by = (f: CompletedFrom) => rows.filter((r) => r.completedFrom === f).length;
  const odd = logs.actions.filter((a) => /^(BCD|BSC)$/i.test(a.text('action')));
  const md = (s: string) => s.replace(/\|/g, '\\|');
  return [
    '# รายงาน 22b — ซ่อมคำขอเก่าที่ไฟล์ 20 ลงไม่ตรงสเปก',
    '',
    `สร้างโดย \`yarn osd:repair-sql\` เมื่อ ${now} — แก้ด้วยมือไม่มีผล`,
    '',
    '## สิ่งที่ 22b จะทำ (ตัวเลขจาก Excel — บน prod ดูผลจริงตอนจบไฟล์และใน `22b-repair-check.sql`)',
    '',
    '| ข้อ | รายการ | จำนวน |',
    '|---|---|---|',
    `| 1 | บทบาท receiver ของ OSD เอา \`${SENSITIVE}\` ออก | 1 บทบาท |`,
    `| 2 | วันเสร็จที่ว่าง: จาก 02 COMPLETED / วันที่บันทึก / วันส่ง | ${by('action_log')} / ${by('recorded_at')} / ${by('submitted_at')} |`,
    `| 3 | ผู้รับที่ว่าง: จาก 02 / จากคอลัมน์ X (รหัสหรือชื่อ) | ${rows.filter((r) => r.receiverFrom === 'action_log').length} / ${rows.filter((r) => r.receiverFrom === 'column_x').length} |`,
    '| 4 | `request.accepted` ให้ใบ completed ที่ประเภทไม่มีตารางอนุมัติ | นับบนฐาน |',
    `| 5 | ฟอร์มผู้ยื่นเอา ${RECEIVER_SIDE_FIELDS.join(', ')} ออก · ฟอร์มผู้รับ = สรุปผล + เลขที่ในระบบปลายทาง · AC ย้ายออกจาก legacy_doc_no | ${rows.filter((r) => r.targetSystemRef).length} ใบมี AC |`,
    '',
    '## คอลัมน์ X ที่ไฟล์ 20 อ่านไม่ได้ (จับคู่ตอนรัน: รหัสพนักงาน แล้วชื่อที่ตรงผู้ใช้ OSD คนเดียว — ไม่เจอ = ไม่ใส่)',
    '',
    '| เลขที่คำขอ | รหัส · ชื่อ |',
    '|---|---|',
    ...rows.filter((r) => r.receiverFrom === 'column_x').map((r) => `| ${r.key} | ${md([r.receiverEmp, r.receiverName].filter(Boolean).join(' · '))} |`),
    '',
    `## ชีต 03 / 04 / 05 (${side.length} แถว) — ไม่ลงฐาน`,
    '',
    '| ไฟล์ | ชีต | แถว | เลขที่คำขอ | ข้อมูล | ผล |',
    '|---|---|---|---|---|---|',
    ...side.map((r) => `| ${r.file} | ${r.sheet} | ${r.row} | ${r.key} | ${md(r.text.slice(0, 160))} | ${sideNote(r, keys)} |`),
    '',
    `## แถว 02 ที่ช่องการดำเนินการเป็นรหัสแผนก (${odd.length}) — ลงไทม์ไลน์ตามที่เขียน ให้แผนกแก้ในต้นทาง`,
    '',
    '| ไฟล์ | แถว | เลขที่คำขอ | ค่า | ผู้ดำเนินการ | ความเห็น |',
    '|---|---|---|---|---|---|',
    ...odd.map((a) => `| ${a.file} | ${a.row} | ${normalizeSourceId(a.text('id'))} | ${a.text('action')} | ${md(a.text('actor'))} | ${md(a.text('comment').slice(0, 80))} |`),
    '',
  ].join('\n');
}

function main(): void {
  // JSON.parse is untyped; the file is the one osd-snapshot-export.ts wrote from this type.
  const snapshot = JSON.parse(readFileSync(SNAPSHOT_PATH, 'utf-8')) as OsdSnapshot;
  const companyId = String(snapshot.raw.company.id);
  const prefix = String(snapshot.raw.company.docPrefix);
  const now = new Date().toISOString();

  const logs = readLogs(REQUEST_LOG_DIR);
  const plan = planImport(logs, prefix);
  const rows = planRepair(logs, plan);
  const out = repairSql(rows, companyId, now);
  writeFileSync(join(OUT_DIR, '22b-repair.sql'), out.sql);
  writeFileSync(join(OUT_DIR, '22b-repair-check.sql'), out.check);
  writeFileSync(join(OUT_DIR, '22b-repair-rollback.sql'), out.rollback);
  writeFileSync(join(OUT_DIR, '22b-repair-report.md'), repairReport(rows, logs, plan, sideSheets(REQUEST_LOG_DIR), now));
  console.log(`staged ${rows.length} requests → ${OUT_DIR}/22b-repair*.sql`);
}

if (require.main === module) main();
