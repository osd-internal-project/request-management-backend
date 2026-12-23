-- ตัวเลือก "แหล่งที่มา" ของ Lead ต่อบริษัท (17 ธ.ค. 2569) — [] = ใช้ชุดตั้งต้นในโค้ด
ALTER TABLE "crm_company_configs"
  ADD COLUMN "leadSources" JSONB NOT NULL DEFAULT '[]';
