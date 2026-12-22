/**
 * OSD's `run_number_settings`, as data-only SQL for prod.
 *
 * The migrations that created the table (and later PROJECT, ADVANCE/PETTY_*,
 * LEAD) seeded one row per company that existed when they ran. On prod the
 * migrations ran on an empty database and `01-companies.sql` created OSD
 * afterwards, so OSD has no rows: numbers still come out through
 * `RUN_NUMBER_FALLBACK`, but the settings screen is empty.
 *
 * Every row here is `RUN_NUMBER_FALLBACK` itself, so the format of every number
 * already issued stays the same, and no counter is touched: the next number
 * continues from the last one.
 *
 *   yarn osd:run-number-sql
 *
 * Writes `22a-run-number-settings{,-check,-rollback}.sql`. Reads no database.
 */
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { RUN_NUMBER_FALLBACK } from '../share/src/run-number/run-number-fallback';
import {
  FILE_DOC_TYPE,
  RUN_NUMBER_DOC_TYPES,
  type RunNumberFallbackDocType,
} from '../share/src/run-number/run-number.types';
import { SNAPSHOT_PATH } from './osd-snapshot';
import { lit } from './osd-snapshot-sql';

const OUT_DIR = join(dirname(SNAPSHOT_PATH), 'sql');
export const RUN_NUMBER_ACTOR = 'script:osd-run-number-settings';
const COMPANY_CODE = 'OSD';

/** `FILE` is left out: its formats are the user's to set, never seeded. */
export const SEEDED_DOC_TYPES = RUN_NUMBER_DOC_TYPES.filter(
  (docType): docType is RunNumberFallbackDocType => docType !== FILE_DOC_TYPE,
);

export interface RunNumberSql {
  readonly sql: string;
  readonly check: string;
  readonly rollback: string;
}

/** The wanted rows as a `VALUES` list: one `*` row per document type. */
function wantedRows(): string {
  return SEEDED_DOC_TYPES.map((docType) => {
    const f = RUN_NUMBER_FALLBACK[docType];
    return `    (${[docType, f.pattern, f.seqPadding, f.startNumber, f.resetPeriod].map(lit).join(', ')})`;
  }).join(',\n');
}

export function runNumberSql(): RunNumberSql {
  const actor = lit(RUN_NUMBER_ACTOR);
  const code = lit(COMPANY_CODE);
  const wanted = `(VALUES\n${wantedRows()}\n  ) AS w("docType", "pattern", "seqPadding", "startNumber", "resetPeriod")`;

  const sql = `-- run_number_settings ของบริษัท OSD บน prod (เลขรัน). Run with psql -1 -v ON_ERROR_STOP=1
-- สร้างโดย yarn osd:run-number-sql — แก้ด้วยมือไม่มีผล
-- ใส่ ${SEEDED_DOC_TYPES.length} แถว (scope '*') ค่าเท่ากับรูปแบบสำรองที่ระบบใช้ออกเลขอยู่ตอนนี้ → เลขที่ออกไปแล้วไม่เปลี่ยนรูปแบบ
-- ไม่แตะ run_number_counters → เลขถัดไปต่อจากเลขสุดท้าย · แถวที่มีอยู่แล้วไม่แก้ (ON CONFLICT DO NOTHING)
-- ตรวจก่อน/หลังด้วย 22a-run-number-settings-check.sql · ย้อนด้วย 22a-run-number-settings-rollback.sql

DO $$
BEGIN
  IF (SELECT count(*) FROM "companies" WHERE "code" = ${code}) <> 1 THEN
    RAISE EXCEPTION 'ไม่พบบริษัท OSD หนึ่งเดียวในฐานนี้ — หยุด ไม่เขียนอะไร';
  END IF;
END $$;

WITH inserted AS (
  INSERT INTO "run_number_settings" (
    "id", "companyId", "docType", "scopeKey", "pattern", "seqPadding", "startNumber", "resetPeriod",
    "active", "createdAt", "createdBy", "updatedAt", "updatedBy"
  )
  SELECT gen_random_uuid()::text, c."id", w."docType", '*', w."pattern", w."seqPadding", w."startNumber",
         w."resetPeriod"::"RunNumberResetPeriod", true, now(), ${actor}, now(), ${actor}
    FROM "companies" c
   CROSS JOIN ${wanted}
   WHERE c."code" = ${code}
  ON CONFLICT ("companyId", "docType", "scopeKey") DO NOTHING
  RETURNING *
)
-- One audit row per setting, as the settings screen writes (run_number.setting.created).
INSERT INTO "audit_logs" ("id", "eventType", "companyId", "actorUsername", "resourceType", "resourceId", "after", "createdAt")
SELECT gen_random_uuid(), 'run_number.setting.created', i."companyId", ${actor}, 'run_number_setting', i."id", to_jsonb(i), now()
  FROM inserted i;

SELECT s."docType", s."pattern", s."seqPadding", s."resetPeriod", s."createdBy" = ${actor} AS "ใส่โดยไฟล์นี้"
  FROM "run_number_settings" s JOIN "companies" c ON c."id" = s."companyId"
 WHERE c."code" = ${code} AND s."scopeKey" = '*'
 ORDER BY s."docType";
`;

  const check = `-- ตรวจเลขรันของ OSD ก่อน/หลัง 22a-run-number-settings.sql — อ่านอย่างเดียว
-- สร้างโดย yarn osd:run-number-sql — แก้ด้วยมือไม่มีผล

-- 1) ต่อชนิดเอกสาร: ไฟล์จะใส่อะไร เทียบกับที่มีอยู่
--    'จะใส่' = ยังไม่มีแถว · 'มีแล้ว ตรงกัน' = ไม่ต้องทำ · 'มีแล้ว ต่างกัน' = ไฟล์ไม่แก้ ให้ดูก่อนว่าใครตั้ง
SELECT w."docType",
       CASE WHEN s."id" IS NULL THEN 'จะใส่'
            WHEN s."pattern" = w."pattern" AND s."seqPadding" = w."seqPadding" AND s."startNumber" = w."startNumber"
                 AND s."resetPeriod"::text = w."resetPeriod" THEN 'มีแล้ว ตรงกัน'
            ELSE 'มีแล้ว ต่างกัน' END AS "สถานะ",
       w."pattern" AS "รูปแบบที่จะใส่", s."pattern" AS "รูปแบบที่มีอยู่", s."active", s."createdBy"
  FROM ${wanted}
  LEFT JOIN "companies" c ON c."code" = ${code}
  LEFT JOIN "run_number_settings" s ON s."companyId" = c."id" AND s."docType" = w."docType" AND s."scopeKey" = '*'
 ORDER BY w."docType";

-- 2) แถวที่ตั้งเฉพาะประเภท (scope ไม่ใช่ '*') — ไฟล์นี้ไม่แตะ แต่มีผลก่อนแถว '*'
SELECT s."docType", s."scopeKey", s."pattern", s."active"
  FROM "run_number_settings" s JOIN "companies" c ON c."id" = s."companyId"
 WHERE c."code" = ${code} AND s."scopeKey" <> '*'
 ORDER BY s."docType", s."scopeKey";

-- 3) ตัวนับที่ใช้อยู่ — ต้องเท่าเดิมทั้งก่อนและหลังรัน
SELECT n."docType", count(*) AS "จำนวนตัวนับ", max(n."periodKey") AS "ช่วงล่าสุด", sum(n."lastSeq") AS "ออกไปแล้วรวม"
  FROM "run_number_counters" n JOIN "companies" c ON c."id" = n."companyId"
 WHERE c."code" = ${code}
 GROUP BY n."docType" ORDER BY n."docType";

-- 4) เลขคำขอล่าสุดต่อประเภท — รูปแบบต้องตรง REQ-OSD-<ประเภท>-<ปีเดือน><ลำดับ 4 หลัก>
SELECT DISTINCT ON (q."typeCode") q."typeCode", q."requestNo", q."createdAt"
  FROM "requests" q JOIN "companies" c ON c."id" = q."companyId"
 WHERE c."code" = ${code} AND q."requestNo" IS NOT NULL
 ORDER BY q."typeCode", q."createdAt" DESC;
`;

  const rollback = `-- ย้อน 22a-run-number-settings.sql: ลบเฉพาะแถวที่ไฟล์นั้นใส่ → ระบบกลับไปใช้รูปแบบสำรองค่าเดิม
-- Run with psql -1 -v ON_ERROR_STOP=1 · audit_logs ไม่ลบ (append-only, SUP-04) · ตัวนับไม่แตะ
DELETE FROM "run_number_settings" s
 USING "companies" c
 WHERE c."id" = s."companyId" AND c."code" = ${code} AND s."createdBy" = ${actor};
`;

  return { sql, check, rollback };
}

function main(): void {
  const out = runNumberSql();
  writeFileSync(join(OUT_DIR, '22a-run-number-settings.sql'), out.sql);
  writeFileSync(join(OUT_DIR, '22a-run-number-settings-check.sql'), out.check);
  writeFileSync(join(OUT_DIR, '22a-run-number-settings-rollback.sql'), out.rollback);
  console.log(`run_number_settings ${SEEDED_DOC_TYPES.length} ชนิด → ${OUT_DIR}`);
}

if (require.main === module) main();
