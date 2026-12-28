-- `request.complete` เปลี่ยนชื่อเป็น `request.work` (28 ธ.ค. 2569): สิทธิ์ดำเนินการคำขอ — รับ โอน ทำเสร็จ.
-- ขั้นที่ 1 จาก 2: ทุกที่ที่ถือชื่อเดิมได้ชื่อใหม่เพิ่ม ชื่อเดิมยังอยู่ code รุ่นเก่าจึงทำงานต่อได้.
-- ลง **ก่อน** deploy. ขั้นที่ 2 (ลบชื่อเดิม) อยู่ที่ docs/ops/request-work-permission/ ลงหลัง deploy ครบทุก service.
-- รันซ้ำได้ ไม่เปลี่ยนอะไร.

-- 1) catalog (user-service เติมเองตอนเริ่มด้วย)
INSERT INTO "permissions" ("code", "module", "type") VALUES
  ('request.work', 'request', 'human'),
  ('integration.request.work', 'integration', 'service')
ON CONFLICT ("code") DO NOTHING;

-- 2) สิทธิ์ของบทบาท
INSERT INTO "role_permissions" ("roleId", "permissionCode")
SELECT "roleId", 'request.work' FROM "role_permissions" WHERE "permissionCode" = 'request.complete'
ON CONFLICT ("roleId", "permissionCode") DO NOTHING;

-- 3) สิทธิ์รายคน (GRANT / REVOKE) ที่ยังมีผล
INSERT INTO "user_permission_overrides"
  ("id", "userId", "companyId", "permissionCode", "effect", "reason", "expiresAt", "grantedByUserId", "createdAt")
SELECT gen_random_uuid()::text, o."userId", o."companyId", 'request.work', o."effect", o."reason", o."expiresAt",
       o."grantedByUserId", o."createdAt"
  FROM "user_permission_overrides" o
 WHERE o."permissionCode" = 'request.complete' AND o."revokedAt" IS NULL
   AND NOT EXISTS (
     SELECT 1 FROM "user_permission_overrides" n
      WHERE n."userId" = o."userId" AND n."companyId" = o."companyId"
        AND n."permissionCode" = 'request.work' AND n."revokedAt" IS NULL);

-- 4) สิทธิ์มองข้ามสาย
UPDATE "org_unit_scopes" SET "permissions" = array_append("permissions", 'request.work')
 WHERE 'request.complete' = ANY("permissions") AND NOT 'request.work' = ANY("permissions");

-- 5) กุญแจ API
UPDATE "api_keys" SET "scopes" = array_append("scopes", 'integration.request.work')
 WHERE 'integration.request.complete' = ANY("scopes") AND NOT 'integration.request.work' = ANY("scopes");

-- ย้อนกลับ: docs/ops/request-work-permission/README.md
