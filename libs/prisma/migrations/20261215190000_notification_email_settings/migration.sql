-- The admin's email switch per notification event, per company. No row = off.
CREATE TABLE "notification_email_settings" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "eventType" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "updatedBy" TEXT,

    CONSTRAINT "notification_email_settings_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "notification_email_settings_companyId_eventType_key" ON "notification_email_settings"("companyId", "eventType");

ALTER TABLE "notification_email_settings" ADD CONSTRAINT "notification_email_settings_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
