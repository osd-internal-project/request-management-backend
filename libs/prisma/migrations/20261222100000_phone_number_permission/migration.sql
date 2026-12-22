-- สิทธิ์เห็นการ์ด "เลขหมายที่จอง" (CD-78) บนหน้าโอกาสการขาย (22 ธ.ค. 2569):
--   crm.phonenumber.read
-- ไม่ลบแถวใด ไม่แตะสิทธิ์เดิม. ไม่มีใครเสียการ์ด: role ที่ถือ crm.deal.read (ที่เห็นการ์ดอยู่แล้ว)
-- ได้รหัสใหม่ — ตรงกับ SPLIT_GRANTS ใน libs/share/src/policy/permission-split.ts.
-- จากนี้ admin ถอด/ให้รายบทบาทได้บนหน้าบทบาท.

-- 1) catalog row (user-service เพิ่มตอน boot อยู่แล้ว แต่ข้อ 2 ต้องมีก่อนเพราะ FK)
INSERT INTO "permissions" ("code", "module", "type") VALUES
  ('crm.phonenumber.read', 'crm', 'human')
ON CONFLICT ("code") DO NOTHING;

-- 2) role ที่เปิดหน้าโอกาสการขายได้อยู่แล้ว
INSERT INTO "role_permissions" ("roleId", "permissionCode")
SELECT DISTINCT rp."roleId", 'crm.phonenumber.read'
FROM "role_permissions" rp
WHERE rp."permissionCode" = 'crm.deal.read'
ON CONFLICT ("roleId", "permissionCode") DO NOTHING;

-- 3) admin ได้เสมอ
INSERT INTO "role_permissions" ("roleId", "permissionCode")
SELECT r."id", 'crm.phonenumber.read'
FROM "roles" r
WHERE r."code" = 'admin'
ON CONFLICT ("roleId", "permissionCode") DO NOTHING;

-- ย้อนกลับ: DELETE FROM "role_permissions" WHERE "permissionCode" = 'crm.phonenumber.read';
--          DELETE FROM "permissions" WHERE "code" = 'crm.phonenumber.read';
