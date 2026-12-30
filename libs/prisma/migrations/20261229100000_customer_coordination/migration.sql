-- Customer Coordination: Call log และ Ticket — ตารางใหม่ 15 ตาราง ไม่แก้ตารางเดิม.
-- ถอยกลับ: ลบ 15 ตารางนี้ได้โดยระบบเดิมไม่กระทบ (docs/features/customer-coordination.md)

CREATE TABLE "call_logs" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "callLogNo" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'new',
    "source" TEXT NOT NULL DEFAULT 'manual',
    "typeId" TEXT NOT NULL,
    "channelId" TEXT,
    "subject" TEXT NOT NULL,
    "detail" TEXT,
    "customerId" TEXT,
    "unlistedCustomerName" TEXT,
    "locationId" TEXT,
    "locationText" TEXT,
    "contactId" TEXT,
    "contactName" TEXT,
    "contactPhone" TEXT,
    "contactEmail" TEXT,
    "callerName" TEXT,
    "callerPhone" TEXT,
    "callerEmail" TEXT,
    "workTypeId" TEXT,
    "assetId" TEXT,
    "contractId" TEXT,
    "saleUserId" TEXT,
    "distance" DECIMAL(8,2),
    "contactedAt" TIMESTAMP(3) NOT NULL,
    "appointmentAt" TIMESTAMP(3),
    "followUpAt" TIMESTAMP(3),
    "followUpNotifiedAt" TIMESTAMP(3),
    "ownerUserId" TEXT,
    "ownerOrgUnitId" TEXT,
    "closedAt" TIMESTAMP(3),
    "result" TEXT,
    "cancelReason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdBy" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "updatedBy" TEXT,

    CONSTRAINT "call_logs_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "call_log_events" (
    "id" TEXT NOT NULL,
    "callLogId" TEXT NOT NULL,
    "seq" INTEGER NOT NULL,
    "type" TEXT NOT NULL,
    "actorId" TEXT,
    "actorLabel" TEXT,
    "fromStatus" TEXT,
    "toStatus" TEXT,
    "data" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "call_log_events_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "call_log_comments" (
    "id" TEXT NOT NULL,
    "callLogId" TEXT NOT NULL,
    "authorId" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "call_log_comments_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "call_log_attachments" (
    "id" TEXT NOT NULL,
    "callLogId" TEXT NOT NULL,
    "fileName" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL,
    "sizeBytes" INTEGER NOT NULL,
    "storageKey" TEXT NOT NULL,
    "uploadedById" TEXT NOT NULL,
    "uploadedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "removedAt" TIMESTAMP(3),
    "removedBy" TEXT,

    CONSTRAINT "call_log_attachments_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "tickets" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "ticketNo" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'new',
    "subStatusId" TEXT,
    "callLogId" TEXT,
    "refTicketId" TEXT,
    "requestType" TEXT NOT NULL,
    "jobTypeId" TEXT NOT NULL,
    "workTypeId" TEXT NOT NULL,
    "symptomId" TEXT,
    "priorityId" TEXT NOT NULL,
    "channelId" TEXT,
    "subject" TEXT NOT NULL,
    "detail" TEXT,
    "requestedAt" TIMESTAMP(3) NOT NULL,
    "customerId" TEXT,
    "unlistedCustomerName" TEXT,
    "locationId" TEXT,
    "locationText" TEXT,
    "contactId" TEXT,
    "contactName" TEXT,
    "contactPhone" TEXT,
    "contactEmail" TEXT,
    "callerName" TEXT,
    "callerPhone" TEXT,
    "callerEmail" TEXT,
    "onsiteContact" TEXT,
    "assetId" TEXT,
    "contractId" TEXT,
    "saleUserId" TEXT,
    "distance" DECIMAL(8,2),
    "assigneeUserId" TEXT,
    "assigneeOrgUnitId" TEXT,
    "appointmentAt" TIMESTAMP(3),
    "receivedAt" TIMESTAMP(3),
    "finishedAt" TIMESTAMP(3),
    "completedAt" TIMESTAMP(3),
    "workHours" DECIMAL(8,2),
    "causeId" TEXT,
    "problem" TEXT,
    "solutionTypeId" TEXT,
    "solution" TEXT,
    "result" TEXT,
    "summary" TEXT,
    "cancelReason" TEXT,
    "returnReason" TEXT,
    "returnedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdBy" TEXT NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "updatedBy" TEXT,

    CONSTRAINT "tickets_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "ticket_events" (
    "id" TEXT NOT NULL,
    "ticketId" TEXT NOT NULL,
    "seq" INTEGER NOT NULL,
    "type" TEXT NOT NULL,
    "actorId" TEXT,
    "actorLabel" TEXT,
    "fromStatus" TEXT,
    "toStatus" TEXT,
    "data" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ticket_events_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "ticket_comments" (
    "id" TEXT NOT NULL,
    "ticketId" TEXT NOT NULL,
    "authorId" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ticket_comments_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "ticket_attachments" (
    "id" TEXT NOT NULL,
    "ticketId" TEXT NOT NULL,
    "purpose" TEXT NOT NULL,
    "workLogId" TEXT,
    "fileName" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL,
    "sizeBytes" INTEGER NOT NULL,
    "storageKey" TEXT NOT NULL,
    "uploadedById" TEXT NOT NULL,
    "uploadedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "removedAt" TIMESTAMP(3),
    "removedBy" TEXT,

    CONSTRAINT "ticket_attachments_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "ticket_work_logs" (
    "id" TEXT NOT NULL,
    "ticketId" TEXT NOT NULL,
    "typeId" TEXT NOT NULL,
    "startedAt" TIMESTAMP(3) NOT NULL,
    "endedAt" TIMESTAMP(3) NOT NULL,
    "minutes" INTEGER NOT NULL,
    "note" TEXT,
    "userId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ticket_work_logs_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "ticket_sla_clocks" (
    "id" TEXT NOT NULL,
    "ticketId" TEXT NOT NULL,
    "startAt" TIMESTAMP(3) NOT NULL,
    "budgetHours" DECIMAL(8,2) NOT NULL,
    "coverage" TEXT NOT NULL,
    "dueAt" TIMESTAMP(3) NOT NULL,
    "pausedAt" TIMESTAMP(3),
    "accumulatedMs" BIGINT NOT NULL DEFAULT 0,
    "state" TEXT NOT NULL DEFAULT 'running',
    "result" TEXT,
    "alertsSent" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ticket_sla_clocks_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "ticket_job_types" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "requestTypes" TEXT[],
    "priorityIds" TEXT[],
    "hours" DECIMAL(8,2),
    "coverage" TEXT NOT NULL DEFAULT '8',
    "active" BOOLEAN NOT NULL DEFAULT true,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdBy" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "updatedBy" TEXT,

    CONSTRAINT "ticket_job_types_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "ticket_work_types" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "parentId" TEXT,
    "level" INTEGER NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "productCode" TEXT,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdBy" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "updatedBy" TEXT,

    CONSTRAINT "ticket_work_types_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "ticket_symptoms" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "workTypeId" TEXT NOT NULL,
    "requestType" TEXT,
    "name" TEXT NOT NULL,
    "priorityId" TEXT NOT NULL,
    "hours" DECIMAL(8,2) NOT NULL,
    "coverage" TEXT NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdBy" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "updatedBy" TEXT,

    CONSTRAINT "ticket_symptoms_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "ticket_team_members" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "orgUnitId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdBy" TEXT,

    CONSTRAINT "ticket_team_members_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "coordination_options" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "forStatus" TEXT,
    "requiresResult" BOOLEAN NOT NULL DEFAULT true,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdBy" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "updatedBy" TEXT,

    CONSTRAINT "coordination_options_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "call_logs_companyId_callLogNo_key" ON "call_logs"("companyId", "callLogNo");
CREATE INDEX "call_logs_companyId_status_contactedAt_idx" ON "call_logs"("companyId", "status", "contactedAt");
CREATE INDEX "call_logs_companyId_ownerUserId_idx" ON "call_logs"("companyId", "ownerUserId");
CREATE INDEX "call_logs_customerId_idx" ON "call_logs"("customerId");
CREATE INDEX "call_logs_followUpAt_idx" ON "call_logs"("followUpAt");
CREATE UNIQUE INDEX "call_log_events_callLogId_seq_key" ON "call_log_events"("callLogId", "seq");
CREATE INDEX "call_log_comments_callLogId_createdAt_idx" ON "call_log_comments"("callLogId", "createdAt");
CREATE INDEX "call_log_attachments_callLogId_idx" ON "call_log_attachments"("callLogId");
CREATE UNIQUE INDEX "tickets_callLogId_key" ON "tickets"("callLogId");
CREATE UNIQUE INDEX "tickets_companyId_ticketNo_key" ON "tickets"("companyId", "ticketNo");
CREATE INDEX "tickets_companyId_status_createdAt_idx" ON "tickets"("companyId", "status", "createdAt");
CREATE INDEX "tickets_companyId_assigneeUserId_idx" ON "tickets"("companyId", "assigneeUserId");
CREATE INDEX "tickets_companyId_assigneeOrgUnitId_idx" ON "tickets"("companyId", "assigneeOrgUnitId");
CREATE INDEX "tickets_companyId_createdBy_idx" ON "tickets"("companyId", "createdBy");
CREATE INDEX "tickets_customerId_idx" ON "tickets"("customerId");
CREATE INDEX "tickets_refTicketId_idx" ON "tickets"("refTicketId");
CREATE UNIQUE INDEX "ticket_events_ticketId_seq_key" ON "ticket_events"("ticketId", "seq");
CREATE INDEX "ticket_comments_ticketId_createdAt_idx" ON "ticket_comments"("ticketId", "createdAt");
CREATE INDEX "ticket_attachments_ticketId_idx" ON "ticket_attachments"("ticketId");
CREATE INDEX "ticket_attachments_workLogId_idx" ON "ticket_attachments"("workLogId");
CREATE INDEX "ticket_work_logs_ticketId_startedAt_idx" ON "ticket_work_logs"("ticketId", "startedAt");
CREATE UNIQUE INDEX "ticket_sla_clocks_ticketId_key" ON "ticket_sla_clocks"("ticketId");
CREATE INDEX "ticket_sla_clocks_state_dueAt_idx" ON "ticket_sla_clocks"("state", "dueAt");
CREATE UNIQUE INDEX "ticket_job_types_companyId_code_key" ON "ticket_job_types"("companyId", "code");
CREATE UNIQUE INDEX "ticket_work_types_companyId_code_key" ON "ticket_work_types"("companyId", "code");
CREATE INDEX "ticket_work_types_parentId_idx" ON "ticket_work_types"("parentId");
CREATE UNIQUE INDEX "ticket_symptoms_workTypeId_name_priorityId_key" ON "ticket_symptoms"("workTypeId", "name", "priorityId");
CREATE INDEX "ticket_symptoms_companyId_idx" ON "ticket_symptoms"("companyId");
CREATE UNIQUE INDEX "ticket_team_members_orgUnitId_userId_key" ON "ticket_team_members"("orgUnitId", "userId");
CREATE INDEX "ticket_team_members_companyId_userId_idx" ON "ticket_team_members"("companyId", "userId");
CREATE UNIQUE INDEX "coordination_options_companyId_kind_code_key" ON "coordination_options"("companyId", "kind", "code");

ALTER TABLE "call_logs" ADD CONSTRAINT "call_logs_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "customers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "call_logs" ADD CONSTRAINT "call_logs_typeId_fkey" FOREIGN KEY ("typeId") REFERENCES "coordination_options"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "call_logs" ADD CONSTRAINT "call_logs_channelId_fkey" FOREIGN KEY ("channelId") REFERENCES "coordination_options"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "call_logs" ADD CONSTRAINT "call_logs_workTypeId_fkey" FOREIGN KEY ("workTypeId") REFERENCES "ticket_work_types"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "call_log_events" ADD CONSTRAINT "call_log_events_callLogId_fkey" FOREIGN KEY ("callLogId") REFERENCES "call_logs"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "call_log_comments" ADD CONSTRAINT "call_log_comments_callLogId_fkey" FOREIGN KEY ("callLogId") REFERENCES "call_logs"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "call_log_attachments" ADD CONSTRAINT "call_log_attachments_callLogId_fkey" FOREIGN KEY ("callLogId") REFERENCES "call_logs"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "tickets" ADD CONSTRAINT "tickets_callLogId_fkey" FOREIGN KEY ("callLogId") REFERENCES "call_logs"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "tickets" ADD CONSTRAINT "tickets_refTicketId_fkey" FOREIGN KEY ("refTicketId") REFERENCES "tickets"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "tickets" ADD CONSTRAINT "tickets_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "customers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "tickets" ADD CONSTRAINT "tickets_assigneeUserId_fkey" FOREIGN KEY ("assigneeUserId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "tickets" ADD CONSTRAINT "tickets_assigneeOrgUnitId_fkey" FOREIGN KEY ("assigneeOrgUnitId") REFERENCES "org_units"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "tickets" ADD CONSTRAINT "tickets_jobTypeId_fkey" FOREIGN KEY ("jobTypeId") REFERENCES "ticket_job_types"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "tickets" ADD CONSTRAINT "tickets_workTypeId_fkey" FOREIGN KEY ("workTypeId") REFERENCES "ticket_work_types"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "tickets" ADD CONSTRAINT "tickets_symptomId_fkey" FOREIGN KEY ("symptomId") REFERENCES "ticket_symptoms"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "tickets" ADD CONSTRAINT "tickets_priorityId_fkey" FOREIGN KEY ("priorityId") REFERENCES "coordination_options"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "tickets" ADD CONSTRAINT "tickets_channelId_fkey" FOREIGN KEY ("channelId") REFERENCES "coordination_options"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "tickets" ADD CONSTRAINT "tickets_subStatusId_fkey" FOREIGN KEY ("subStatusId") REFERENCES "coordination_options"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "tickets" ADD CONSTRAINT "tickets_causeId_fkey" FOREIGN KEY ("causeId") REFERENCES "coordination_options"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "tickets" ADD CONSTRAINT "tickets_solutionTypeId_fkey" FOREIGN KEY ("solutionTypeId") REFERENCES "coordination_options"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ticket_events" ADD CONSTRAINT "ticket_events_ticketId_fkey" FOREIGN KEY ("ticketId") REFERENCES "tickets"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ticket_comments" ADD CONSTRAINT "ticket_comments_ticketId_fkey" FOREIGN KEY ("ticketId") REFERENCES "tickets"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ticket_attachments" ADD CONSTRAINT "ticket_attachments_ticketId_fkey" FOREIGN KEY ("ticketId") REFERENCES "tickets"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ticket_attachments" ADD CONSTRAINT "ticket_attachments_workLogId_fkey" FOREIGN KEY ("workLogId") REFERENCES "ticket_work_logs"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ticket_work_logs" ADD CONSTRAINT "ticket_work_logs_ticketId_fkey" FOREIGN KEY ("ticketId") REFERENCES "tickets"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ticket_work_logs" ADD CONSTRAINT "ticket_work_logs_typeId_fkey" FOREIGN KEY ("typeId") REFERENCES "coordination_options"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ticket_sla_clocks" ADD CONSTRAINT "ticket_sla_clocks_ticketId_fkey" FOREIGN KEY ("ticketId") REFERENCES "tickets"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ticket_work_types" ADD CONSTRAINT "ticket_work_types_parentId_fkey" FOREIGN KEY ("parentId") REFERENCES "ticket_work_types"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ticket_symptoms" ADD CONSTRAINT "ticket_symptoms_workTypeId_fkey" FOREIGN KEY ("workTypeId") REFERENCES "ticket_work_types"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ticket_symptoms" ADD CONSTRAINT "ticket_symptoms_priorityId_fkey" FOREIGN KEY ("priorityId") REFERENCES "coordination_options"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ticket_team_members" ADD CONSTRAINT "ticket_team_members_orgUnitId_fkey" FOREIGN KEY ("orgUnitId") REFERENCES "org_units"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ticket_team_members" ADD CONSTRAINT "ticket_team_members_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- ค่าที่ยอมรับ — คอลัมน์เป็น text เพื่อเพิ่มค่าได้โดยไม่ต้องแก้ชนิดข้อมูล
ALTER TABLE "call_logs" ADD CONSTRAINT "call_logs_status" CHECK ("status" IN ('new', 'closed', 'cancelled'));
ALTER TABLE "tickets" ADD CONSTRAINT "tickets_status" CHECK ("status" IN ('new', 'returned', 'in_progress', 'on_hold', 'finished', 'completed', 'cancelled'));
ALTER TABLE "tickets" ADD CONSTRAINT "tickets_request_type" CHECK ("requestType" IN ('Service', 'Incident', 'Preventive Maintenance', 'Internal Job'));
-- งานต้องมีคนหรือทีมรับเสมอ
ALTER TABLE "tickets" ADD CONSTRAINT "tickets_has_assignee" CHECK ("assigneeUserId" IS NOT NULL OR "assigneeOrgUnitId" IS NOT NULL);
ALTER TABLE "tickets" ADD CONSTRAINT "tickets_not_own_reference" CHECK ("refTicketId" <> "id");
ALTER TABLE "ticket_attachments" ADD CONSTRAINT "ticket_attachments_purpose" CHECK ("purpose" IN ('request', 'result', 'closing'));
ALTER TABLE "ticket_work_logs" ADD CONSTRAINT "ticket_work_logs_period" CHECK ("endedAt" > "startedAt");
ALTER TABLE "ticket_sla_clocks" ADD CONSTRAINT "ticket_sla_clocks_state" CHECK ("state" IN ('running', 'paused', 'stopped'));
ALTER TABLE "ticket_sla_clocks" ADD CONSTRAINT "ticket_sla_clocks_result" CHECK ("result" IN ('met', 'late'));
ALTER TABLE "ticket_sla_clocks" ADD CONSTRAINT "ticket_sla_clocks_coverage" CHECK ("coverage" IN ('24', '8'));
ALTER TABLE "ticket_job_types" ADD CONSTRAINT "ticket_job_types_coverage" CHECK ("coverage" IN ('24', '8'));
ALTER TABLE "ticket_symptoms" ADD CONSTRAINT "ticket_symptoms_coverage" CHECK ("coverage" IN ('24', '8'));
ALTER TABLE "ticket_work_types" ADD CONSTRAINT "ticket_work_types_level" CHECK ("level" BETWEEN 1 AND 3);
ALTER TABLE "coordination_options" ADD CONSTRAINT "coordination_options_kind" CHECK ("kind" IN ('call_log_type', 'channel', 'sub_status', 'cause', 'solution_type', 'priority', 'work_log_type'));
