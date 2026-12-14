-- SLA: จุดเริ่มนับต่อประเภท (ยื่น/รับ) และพักเที่ยงในปฏิทินทำงาน (14 ธ.ค. 2569)
-- ของเดิมไม่เปลี่ยน: ประเภทเดิมได้ RECEIVE (กติกา D1), ปฏิทินเดิมไม่มีพัก (NULL)

CREATE TYPE "SlaStart" AS ENUM ('SUBMIT', 'RECEIVE');

ALTER TABLE "request_types" ADD COLUMN "slaStartsAt" "SlaStart" NOT NULL DEFAULT 'RECEIVE';

ALTER TABLE "holiday_calendars" ADD COLUMN "breakStartMinute" INTEGER,
ADD COLUMN "breakEndMinute" INTEGER;
