-- Lead: รหัส Lead, มือถือ, รายละเอียดแหล่งที่มา, ผู้มีอำนาจตัดสินใจ, วันที่แปลง (3 ธ.ค. 2569)

ALTER TABLE "leads"
  ADD COLUMN "leadCode" TEXT,
  ADD COLUMN "mobile" TEXT,
  ADD COLUMN "contactIsDecisionMaker" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "sourceDetail" TEXT,
  ADD COLUMN "convertedAt" TIMESTAMP(3);

ALTER TABLE "lead_contacts"
  ADD COLUMN "mobile" TEXT,
  ADD COLUMN "isDecisionMaker" BOOLEAN NOT NULL DEFAULT false;

-- Lead ที่แปลงไปแล้ว: วันที่แปลง = วันที่โอกาสการขายใบนั้นถูกสร้าง
UPDATE "leads" l
   SET "convertedAt" = o."createdAt"
  FROM "opportunities" o
 WHERE l."convertedOpportunityId" = o."id";

-- Lead numbers: LEAD-{COMPANY_PREFIX}-{SEQ}, as for the other documents.
INSERT INTO "run_number_settings" (
  "id", "companyId", "docType", "scopeKey", "pattern",
  "seqPadding", "startNumber", "resetPeriod", "active", "updatedAt"
)
SELECT gen_random_uuid()::text, c."id", 'LEAD', '*', 'LEAD-{COMPANY_PREFIX}-{SEQ}',
       6, 1, 'none'::"RunNumberResetPeriod", true, CURRENT_TIMESTAMP
FROM "companies" c
ON CONFLICT DO NOTHING;

-- Lead เดิมได้เลขตามลำดับที่สร้าง ต่อบริษัท
UPDATE "leads" l
   SET "leadCode" = 'LEAD-' || n."docPrefix" || '-' || lpad(n."seq"::text, 6, '0')
  FROM (
    SELECT l2."id", c."docPrefix",
           row_number() OVER (PARTITION BY l2."companyId" ORDER BY l2."createdAt", l2."id") AS "seq"
      FROM "leads" l2
      JOIN "companies" c ON c."id" = l2."companyId"
  ) n
 WHERE l."id" = n."id";

-- ตัวนับเริ่มต่อจากเลขสุดท้ายที่เติมให้ ('-' = periodKey ของ resetPeriod none)
INSERT INTO "run_number_counters" (
  "id", "companyId", "docType", "scopeKey", "periodKey", "lastSeq", "updatedAt"
)
SELECT gen_random_uuid()::text, l."companyId", 'LEAD', '*', '-', count(*), CURRENT_TIMESTAMP
  FROM "leads" l
 GROUP BY l."companyId"
ON CONFLICT ("companyId", "docType", "scopeKey", "periodKey")
DO UPDATE SET "lastSeq" = GREATEST("run_number_counters"."lastSeq", EXCLUDED."lastSeq");

CREATE UNIQUE INDEX "leads_leadCode_key" ON "leads"("leadCode");
