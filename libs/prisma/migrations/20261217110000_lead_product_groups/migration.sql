-- ตัวเลือก Product Group / Sub Product ของ Lead ต่อบริษัท (17 ธ.ค. 2569) — [] = ใช้ชุดตั้งต้นในโค้ด (Solution)
ALTER TABLE "crm_company_configs"
  ADD COLUMN "leadProductGroups" JSONB NOT NULL DEFAULT '[]';
