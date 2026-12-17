-- คิวทีม: คำขอที่ระบุแค่ทีม จะรอทีมกดรับ (POOL) หรือให้ระบบเลือกคน (AUTO) ต่อประเภท (17 ธ.ค. 2569)
-- ของเดิมไม่เปลี่ยน: ประเภทที่มีอยู่ได้ AUTO (กติกา 17 พ.ย. — งานค้างน้อยสุด → หัวหน้า), ประเภทใหม่ได้ POOL

CREATE TYPE "ReceiveMode" AS ENUM ('POOL', 'AUTO');

ALTER TABLE "request_types" ADD COLUMN "receiveMode" "ReceiveMode" NOT NULL DEFAULT 'POOL';

-- ทุกแถวที่มีอยู่ตอนรันไฟล์นี้คือประเภทเดิม: คงให้ระบบเลือกคนเหมือนก่อน
UPDATE "request_types" SET "receiveMode" = 'AUTO';
