-- หน้า migrate ข้อมูลเดิม (14 ธ.ค. 2569) — ผู้ใช้อนุมัติ 14 ธ.ค.
-- ผ่อน NOT NULL หนึ่งคอลัมน์, เพิ่มแถวสิทธิ์. ไม่ลบแถวใด.

-- 1) งาน import หนึ่งงานต่อหนึ่งไฟล์
CREATE TABLE "migration_jobs" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    -- customers | customer_contacts | customer_locations | contracts | opportunities | quotations
    -- | quotation_lines | sale_orders | sale_order_lines | projects | assets | leads | activities
    "kind" TEXT NOT NULL,
    "fileName" TEXT NOT NULL,
    -- uploading | queued | running | checked | committed | failed | cancelled
    "status" TEXT NOT NULL DEFAULT 'uploading',
    -- dry_run | commit — รอบที่กำลังรอ/กำลังทำ/เพิ่งทำเสร็จ
    "mode" TEXT NOT NULL DEFAULT 'dry_run',
    -- ผู้รับแทนเมื่อจับคู่เจ้าของ/PM ในไฟล์ไม่ได้
    "fallbackOwnerUserId" TEXT,
    "totalRows" INTEGER NOT NULL DEFAULT 0,
    "processedRows" INTEGER NOT NULL DEFAULT 0,
    "createCount" INTEGER NOT NULL DEFAULT 0,
    "skipCount" INTEGER NOT NULL DEFAULT 0,
    "errorCount" INTEGER NOT NULL DEFAULT 0,
    "warningCount" INTEGER NOT NULL DEFAULT 0,
    "error" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdBy" TEXT NOT NULL,
    "startedAt" TIMESTAMP(3),
    "finishedAt" TIMESTAMP(3),
    "committedAt" TIMESTAMP(3),
    "committedBy" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "migration_jobs_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "migration_jobs_companyId_createdAt_idx" ON "migration_jobs"("companyId", "createdAt");
CREATE INDEX "migration_jobs_status_idx" ON "migration_jobs"("status");

-- 2) แถวที่พักไว้ + ผลรายแถว (dry run เขียนผล, commit เขียนทับผลเดิม)
CREATE TABLE "migration_job_rows" (
    "id" TEXT NOT NULL,
    "jobId" TEXT NOT NULL,
    "rowNo" INTEGER NOT NULL,
    "data" JSONB NOT NULL,
    -- create | skip_duplicate | error ; NULL = ยังไม่ประมวลผล
    "action" TEXT,
    "reasons" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "warnings" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "recordId" TEXT,
    CONSTRAINT "migration_job_rows_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "migration_job_rows_jobId_rowNo_key" ON "migration_job_rows"("jobId", "rowNo");
CREATE INDEX "migration_job_rows_jobId_action_idx" ON "migration_job_rows"("jobId", "action");
ALTER TABLE "migration_job_rows" ADD CONSTRAINT "migration_job_rows_jobId_fkey"
    FOREIGN KEY ("jobId") REFERENCES "migration_jobs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- 3) รหัสระบบเดิม → เรคคอร์ดในระบบนี้ (กันซ้ำ + ให้ไฟล์ถัดไปอ้างถึง)
CREATE TABLE "migration_refs" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    -- customer | customer_contact | customer_location | contract | opportunity | quotation
    -- | sale_order | project | asset | lead | activity
    "entity" TEXT NOT NULL,
    "legacyRef" TEXT NOT NULL,
    "recordId" TEXT NOT NULL,
    "jobId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "migration_refs_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "migration_refs_companyId_entity_legacyRef_key" ON "migration_refs"("companyId", "entity", "legacyRef");
CREATE INDEX "migration_refs_jobId_idx" ON "migration_refs"("jobId");
CREATE INDEX "migration_refs_entity_recordId_idx" ON "migration_refs"("entity", "recordId");

-- 4) โครงการเดิมผูกสัญญา 1 ต่อ 1 ไม่ได้ทั้งหมด → ให้ว่างได้ (แถวเดิมมีค่าครบ ไม่กระทบ)
--    unique index เดิมยังอยู่: Postgres ยอมให้ NULL ซ้ำได้
ALTER TABLE "projects" ALTER COLUMN "contractId" DROP NOT NULL;

-- 5) สิทธิ์ของหน้า migrate + ให้บทบาท admin ของทุกบริษัท
INSERT INTO "permissions" ("code", "module", "type") VALUES
  ('admin.migration.manage', 'admin', 'human')
ON CONFLICT ("code") DO NOTHING;

INSERT INTO "role_permissions" ("roleId", "permissionCode")
SELECT r."id", 'admin.migration.manage' FROM "roles" r WHERE r."code" = 'admin'
ON CONFLICT ("roleId", "permissionCode") DO NOTHING;

-- ย้อนกลับ:
--   DELETE FROM "role_permissions" WHERE "permissionCode" = 'admin.migration.manage';
--   DELETE FROM "permissions" WHERE "code" = 'admin.migration.manage';
--   ALTER TABLE "projects" ALTER COLUMN "contractId" SET NOT NULL;  -- ทำได้เมื่อไม่มีโครงการที่ไม่มีสัญญา
--   DROP TABLE "migration_refs"; DROP TABLE "migration_job_rows"; DROP TABLE "migration_jobs";
