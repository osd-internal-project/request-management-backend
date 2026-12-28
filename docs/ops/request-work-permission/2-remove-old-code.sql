-- ขั้นที่ 2: ลบ `request.complete` เมื่อ user, core, external และ frontend รุ่นใหม่ขึ้นครบแล้ว.
-- ใครที่ยังถือแค่ชื่อเดิมได้ชื่อใหม่ก่อนลบ จึงใช้กับฐานใหม่ที่ลงจาก osd-snapshot (ซึ่งยังเป็นชื่อเดิม) ได้ด้วย.
-- ห้ามลงก่อน deploy: code รุ่นเก่าจะรับเรื่อง โอน และทำเสร็จไม่ได้. รันซ้ำได้.
BEGIN;

INSERT INTO "permissions" ("code", "module", "type") VALUES
  ('request.work', 'request', 'human'),
  ('integration.request.work', 'integration', 'service')
ON CONFLICT ("code") DO NOTHING;

-- 1) สิทธิ์ของบทบาท
INSERT INTO "role_permissions" ("roleId", "permissionCode")
SELECT "roleId", 'request.work' FROM "role_permissions" WHERE "permissionCode" = 'request.complete'
ON CONFLICT ("roleId", "permissionCode") DO NOTHING;
DELETE FROM "role_permissions" WHERE "permissionCode" = 'request.complete';

-- 2) สิทธิ์รายคน: แถวที่มีผลอยู่และมีชื่อใหม่คู่กันแล้วลบทิ้ง ที่เหลือ (รวมประวัติที่ถอนแล้ว) เปลี่ยนชื่อ
DELETE FROM "user_permission_overrides" o
 WHERE o."permissionCode" = 'request.complete' AND o."revokedAt" IS NULL
   AND EXISTS (
     SELECT 1 FROM "user_permission_overrides" n
      WHERE n."userId" = o."userId" AND n."companyId" = o."companyId"
        AND n."permissionCode" = 'request.work' AND n."revokedAt" IS NULL);
UPDATE "user_permission_overrides" SET "permissionCode" = 'request.work' WHERE "permissionCode" = 'request.complete';

-- 3) สิทธิ์มองข้ามสาย
UPDATE "org_unit_scopes"
   SET "permissions" = CASE WHEN 'request.work' = ANY("permissions")
                            THEN array_remove("permissions", 'request.complete')
                            ELSE array_replace("permissions", 'request.complete', 'request.work') END
 WHERE 'request.complete' = ANY("permissions");

-- 4) กุญแจ API
UPDATE "api_keys"
   SET "scopes" = CASE WHEN 'integration.request.work' = ANY("scopes")
                       THEN array_remove("scopes", 'integration.request.complete')
                       ELSE array_replace("scopes", 'integration.request.complete', 'integration.request.work') END
 WHERE 'integration.request.complete' = ANY("scopes");

-- 5) catalog
DELETE FROM "permissions" WHERE "code" IN ('request.complete', 'integration.request.complete');

COMMIT;
