-- อนุมัติผ่าน LINE ด้วย OSD Workflow (18 ธ.ค. 2569) — docs/plans/line-approval-via-workflow.md
-- ผู้ใช้อนุมัติแล้ว 18 ธ.ค. 2569 จึงย้ายเข้า migrations/

-- ขั้นอนุมัติจำ trigger ของ workflow LINE ที่ชั้นของมันตั้งไว้ตอนเปิดเคส (งานที่วิ่งอยู่ใช้กติกาตอนเริ่ม)
ALTER TABLE "approval_steps" ADD COLUMN "lineWorkflowTriggerId" TEXT;

-- ผู้ใช้เลือกรับงานอนุมัติทาง LINE ได้ ค่าตั้งต้นเปิด (ผู้ใช้ตัดสิน Q2)
ALTER TABLE "notification_preferences" ADD COLUMN "lineApprovalEnabled" BOOLEAN NOT NULL DEFAULT true;
