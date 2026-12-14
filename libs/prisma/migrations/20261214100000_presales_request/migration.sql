-- CD-297 — คำขอ Pre-Sales: ประเภทโครงการ (รายการที่ฟอร์มเลือก) และดัชนีของคำขอ "ขอ Solution"

CREATE TABLE "presales_project_types" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdBy" TEXT NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "updatedBy" TEXT,

    CONSTRAINT "presales_project_types_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "presales_project_types_companyId_code_key" ON "presales_project_types"("companyId", "code");
CREATE INDEX "presales_project_types_companyId_active_idx" ON "presales_project_types"("companyId", "active");

CREATE TABLE "presales_requests" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "requestId" TEXT NOT NULL,
    "opportunityCode" TEXT,
    "title" TEXT NOT NULL,
    "projectTypeCode" TEXT,
    "projectTypeName" TEXT,
    "priority" TEXT,
    "customerBudget" DECIMAL(18,2),
    "expectedCloseDate" DATE,
    "requiredDate" DATE,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "presales_requests_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "presales_requests_requestId_key" ON "presales_requests"("requestId");
CREATE INDEX "presales_requests_companyId_opportunityCode_idx" ON "presales_requests"("companyId", "opportunityCode");
CREATE INDEX "presales_requests_companyId_projectTypeCode_idx" ON "presales_requests"("companyId", "projectTypeCode");
CREATE INDEX "presales_requests_companyId_requiredDate_idx" ON "presales_requests"("companyId", "requiredDate");

ALTER TABLE "presales_requests" ADD CONSTRAINT "presales_requests_requestId_fkey" FOREIGN KEY ("requestId") REFERENCES "requests"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ชุดแรกของทุกบริษัทที่มีอยู่ (CD-296) — ผู้ดูแลเพิ่ม/ปิดเองได้ภายหลัง
INSERT INTO "presales_project_types" ("id", "companyId", "code", "name", "sortOrder", "createdBy", "updatedAt")
SELECT gen_random_uuid()::text, c."id", t."code", t."name", t."sortOrder", 'migration', CURRENT_TIMESTAMP
FROM "companies" c
CROSS JOIN (VALUES
    ('NETWORK', 'Network', 10),
    ('SECURITY', 'Security', 20),
    ('SERVER_STORAGE', 'Server & Storage', 30),
    ('CLOUD', 'Cloud & Virtualization', 40),
    ('VOICE', 'Contact Center / Voice', 50),
    ('SOFTWARE_SI', 'Software / System Integration', 60),
    ('MANAGED_SERVICE', 'Managed Service / MA', 70),
    ('OTHER', 'อื่น ๆ', 80)
) AS t("code", "name", "sortOrder")
ON CONFLICT ("companyId", "code") DO NOTHING;
