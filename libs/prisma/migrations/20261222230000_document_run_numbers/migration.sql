-- เลขรันของเอกสารที่ยังไม่มี และย้ายเลข KB, PRB, SVR เข้าระบบเลขรัน — docs/plans/file-run-number/plan.md ข้อ 7.4, 7.5
-- เพิ่มคอลัมน์ว่างกับตัวนับเท่านั้น ไม่แก้เลขเดิมสักแถว · โค้ดรุ่นเก่าทำงานต่อได้หลังรัน

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'customer_contracts', 'presales_partners', 'campaigns', 'solutions', 'brand_assets',
    'content_items', 'company_documents', 'care_conversations', 'service_claims',
    'sales_handovers', 'service_handovers', 'hr_leaves', 'hr_timesheets',
    'installment_invoices', 'service_billings'
  ] LOOP
    EXECUTE format('ALTER TABLE %I ADD COLUMN "runNo" TEXT', t);
    EXECUTE format('CREATE UNIQUE INDEX %I ON %I ("companyId", "runNo")', t || '_companyId_runNo_key', t);
  END LOOP;
END $$;

-- เลขถัดไปของ KB, PRB, SVR ต่อจากเลขสูงสุดเดิมของแต่ละบริษัท
CREATE TEMP TABLE "_moved_numbers" ON COMMIT DROP AS
  SELECT "companyId", 'KB_ARTICLE' AS "docType", 'KB' AS "prefix", "articleNo" AS "no" FROM "kb_articles"
  UNION ALL
  SELECT "companyId", 'SERVICE_PROBLEM', 'PRB', "problemNo" FROM "service_problems"
  UNION ALL
  SELECT "companyId", 'SERVICE_REPORT', 'SVR', "reportNo" FROM "service_reports";

DO $$
DECLARE bad text;
BEGIN
  SELECT string_agg("docType" || ' ' || "no", ', ') INTO bad
    FROM "_moved_numbers" WHERE "no" !~ ('^' || "prefix" || '-[0-9]+$');
  IF bad IS NOT NULL THEN
    RAISE EXCEPTION 'เลขเดิมไม่ตรงรูปแบบ อ่านลำดับไม่ได้ — หยุด ไม่เขียนอะไร: %', bad;
  END IF;
END $$;

INSERT INTO "run_number_counters" ("id", "companyId", "docType", "scopeKey", "periodKey", "lastSeq", "updatedAt")
SELECT gen_random_uuid(), "companyId", "docType", '*', '-', max(split_part("no", '-', 2)::int), now()
  FROM "_moved_numbers"
 GROUP BY "companyId", "docType"
ON CONFLICT ("companyId", "docType", "scopeKey", "periodKey")
DO UPDATE SET "lastSeq" = GREATEST("run_number_counters"."lastSeq", EXCLUDED."lastSeq"), "updatedAt" = now();
