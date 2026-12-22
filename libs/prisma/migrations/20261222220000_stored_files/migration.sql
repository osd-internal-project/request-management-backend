-- ทะเบียนเลขไฟล์แนบ (22 ธ.ค. 2569) — docs/plans/file-run-number/plan.md
-- ไม่แตะตารางไฟล์เดิม และไม่ใส่รูปแบบเลขของไฟล์ ผู้ใช้ตั้งเองที่หน้าเลขรันเอกสาร

-- CreateTable
CREATE TABLE "stored_files" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "fileNo" TEXT NOT NULL,
    "storageKey" TEXT NOT NULL,
    "fileName" TEXT NOT NULL,
    "mimeType" TEXT,
    "sizeBytes" INTEGER,
    "sourceType" TEXT NOT NULL,
    "sourceId" TEXT NOT NULL,
    "uploadedBy" TEXT,
    "uploadedAt" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "stored_files_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "stored_files_storageKey_key" ON "stored_files"("storageKey");

-- CreateIndex
CREATE INDEX "stored_files_companyId_sourceType_sourceId_idx" ON "stored_files"("companyId", "sourceType", "sourceId");

-- CreateIndex
CREATE UNIQUE INDEX "stored_files_companyId_fileNo_key" ON "stored_files"("companyId", "fileNo");

-- AddForeignKey
ALTER TABLE "stored_files" ADD CONSTRAINT "stored_files_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
