-- request_types.description: what the type is for, shown to requesters. Nullable, no backfill.
ALTER TABLE "request_types" ADD COLUMN "description" TEXT;
