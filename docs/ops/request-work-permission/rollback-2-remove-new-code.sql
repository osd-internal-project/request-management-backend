-- ย้อนกลับขั้นที่ 2: ลบ `request.work` เมื่อถอย code ครบทุก service แล้ว. รันซ้ำได้.
BEGIN;

INSERT INTO "permissions" ("code", "module", "type") VALUES
  ('request.complete', 'request', 'human'),
  ('integration.request.complete', 'integration', 'service')
ON CONFLICT ("code") DO NOTHING;

-- 1) สิทธิ์ของบทบาท
INSERT INTO "role_permissions" ("roleId", "permissionCode")
SELECT "roleId", 'request.complete' FROM "role_permissions" WHERE "permissionCode" = 'request.work'
ON CONFLICT ("roleId", "permissionCode") DO NOTHING;
DELETE FROM "role_permissions" WHERE "permissionCode" = 'request.work';

-- 2) สิทธิ์รายคน: แถวที่มีผลอยู่และมีชื่อใหม่คู่กันแล้วลบทิ้ง ที่เหลือ (รวมประวัติที่ถอนแล้ว) เปลี่ยนชื่อ
DELETE FROM "user_permission_overrides" o
 WHERE o."permissionCode" = 'request.work' AND o."revokedAt" IS NULL
   AND EXISTS (
     SELECT 1 FROM "user_permission_overrides" n
      WHERE n."userId" = o."userId" AND n."companyId" = o."companyId"
        AND n."permissionCode" = 'request.complete' AND n."revokedAt" IS NULL);
UPDATE "user_permission_overrides" SET "permissionCode" = 'request.complete' WHERE "permissionCode" = 'request.work';

-- 3) สิทธิ์มองข้ามสาย
UPDATE "org_unit_scopes"
   SET "permissions" = CASE WHEN 'request.complete' = ANY("permissions")
                            THEN array_remove("permissions", 'request.work')
                            ELSE array_replace("permissions", 'request.work', 'request.complete') END
 WHERE 'request.work' = ANY("permissions");

-- 4) กุญแจ API
UPDATE "api_keys"
   SET "scopes" = CASE WHEN 'integration.request.complete' = ANY("scopes")
                       THEN array_remove("scopes", 'integration.request.work')
                       ELSE array_replace("scopes", 'integration.request.work', 'integration.request.complete') END
 WHERE 'integration.request.work' = ANY("scopes");

-- 5) catalog
DELETE FROM "permissions" WHERE "code" IN ('request.work', 'integration.request.work');

COMMIT;
