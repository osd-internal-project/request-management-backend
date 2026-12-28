-- ย้อนกลับขั้นที่ 1: ให้ชื่อเดิม `request.complete` กลับมาคู่กับชื่อใหม่ ลง **ก่อน** ถอย code. รันซ้ำได้.

-- 1) catalog (user-service เติมเองตอนเริ่มด้วย)
INSERT INTO "permissions" ("code", "module", "type") VALUES
  ('request.complete', 'request', 'human'),
  ('integration.request.complete', 'integration', 'service')
ON CONFLICT ("code") DO NOTHING;

-- 2) สิทธิ์ของบทบาท
INSERT INTO "role_permissions" ("roleId", "permissionCode")
SELECT "roleId", 'request.complete' FROM "role_permissions" WHERE "permissionCode" = 'request.work'
ON CONFLICT ("roleId", "permissionCode") DO NOTHING;

-- 3) สิทธิ์รายคน (GRANT / REVOKE) ที่ยังมีผล
INSERT INTO "user_permission_overrides"
  ("id", "userId", "companyId", "permissionCode", "effect", "reason", "expiresAt", "grantedByUserId", "createdAt")
SELECT gen_random_uuid()::text, o."userId", o."companyId", 'request.complete', o."effect", o."reason", o."expiresAt",
       o."grantedByUserId", o."createdAt"
  FROM "user_permission_overrides" o
 WHERE o."permissionCode" = 'request.work' AND o."revokedAt" IS NULL
   AND NOT EXISTS (
     SELECT 1 FROM "user_permission_overrides" n
      WHERE n."userId" = o."userId" AND n."companyId" = o."companyId"
        AND n."permissionCode" = 'request.complete' AND n."revokedAt" IS NULL);

-- 4) สิทธิ์มองข้ามสาย
UPDATE "org_unit_scopes" SET "permissions" = array_append("permissions", 'request.complete')
 WHERE 'request.work' = ANY("permissions") AND NOT 'request.complete' = ANY("permissions");

-- 5) กุญแจ API
UPDATE "api_keys" SET "scopes" = array_append("scopes", 'integration.request.complete')
 WHERE 'integration.request.work' = ANY("scopes") AND NOT 'integration.request.complete' = ANY("scopes");
