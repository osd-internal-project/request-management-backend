-- CD-298 — สถานะคำขอ Pre-Sales: ด่าน (OSD Workflow เป็นผู้ตัดสิน) ช่วงงาน (วิศวกรเปลี่ยนเอง) และประวัติ

ALTER TABLE "presales_requests"
    ADD COLUMN "gate" TEXT,
    ADD COLUMN "workPhase" TEXT,
    ADD COLUMN "workflowInstanceId" TEXT,
    ADD COLUMN "pendingAction" TEXT,
    ADD COLUMN "pendingActionAt" TIMESTAMP(3);

CREATE TABLE "presales_request_status_events" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "presalesRequestId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "fromValue" TEXT,
    "toValue" TEXT NOT NULL,
    "note" TEXT,
    "source" TEXT NOT NULL,
    "actorUserId" TEXT,
    "actorLabel" TEXT,
    "workflowInstanceId" TEXT,
    "eventId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "presales_request_status_events_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "presales_request_status_events_companyId_eventId_key" ON "presales_request_status_events"("companyId", "eventId");
CREATE INDEX "presales_request_status_events_presalesRequestId_createdAt_idx" ON "presales_request_status_events"("presalesRequestId", "createdAt");

ALTER TABLE "presales_request_status_events" ADD CONSTRAINT "presales_request_status_events_presalesRequestId_fkey" FOREIGN KEY ("presalesRequestId") REFERENCES "presales_requests"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
