-- ขั้นของโอกาสการขายตั้งค่าได้ต่อบริษัท (23 ธ.ค. 2569).
-- `opportunities.stage` เลิกเป็น enum: เก็บรหัสจากรายการของบริษัทแทน — แถวเดิม
-- คงรหัสเดิมทุกแถว (qualifying / proposing / negotiating / won / lost).
ALTER TABLE "opportunities" ALTER COLUMN "stage" DROP DEFAULT;
ALTER TABLE "opportunities" ALTER COLUMN "stage" TYPE TEXT USING "stage"::text;
ALTER TABLE "opportunities" ALTER COLUMN "stage" SET DEFAULT 'qualifying';
DROP TYPE "OpportunityStage";

-- รายการขั้นต่อบริษัท — [] = ใช้ชุดตั้งต้นในโค้ด
ALTER TABLE "crm_company_configs"
  ADD COLUMN "opportunityStages" JSONB NOT NULL DEFAULT '[]';
