-- Hours before the SLA deadline the holder is warned. NULL = system default (4).
ALTER TABLE "request_types" ADD COLUMN "slaWarnHours" INTEGER;
