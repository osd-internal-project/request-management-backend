-- สิทธิ์เห็นการ์ด "งานขายอัตโนมัติ" (มุมมอง debug ของ workflow งานขาย) บนหน้า Lead
-- และหน้าโอกาสการขาย (23 ธ.ค. 2569):
--   crm.salesautomation.read
-- ไม่ลบแถวใด ไม่แตะสิทธิ์เดิม. ต่างจาก crm.phonenumber.read: ไม่คัดลอก grant จาก
-- crm.lead.read / crm.deal.read — หลัง deploy เฉพาะ role `admin` เห็นการ์ด
-- แล้ว admin ให้รายบทบาทบนหน้าบทบาท.

-- 1) catalog row (user-service เพิ่มตอน boot อยู่แล้ว แต่ข้อ 2 ต้องมีก่อนเพราะ FK)
INSERT INTO "permissions" ("code", "module", "type") VALUES
  ('crm.salesautomation.read', 'crm', 'human')
ON CONFLICT ("code") DO NOTHING;

-- 2) admin ได้เสมอ (ตรงกับ adminPermissions())
INSERT INTO "role_permissions" ("roleId", "permissionCode")
SELECT r."id", 'crm.salesautomation.read'
FROM "roles" r
WHERE r."code" = 'admin'
ON CONFLICT ("roleId", "permissionCode") DO NOTHING;

-- ย้อนกลับ: DELETE FROM "role_permissions" WHERE "permissionCode" = 'crm.salesautomation.read';
--          DELETE FROM "permissions" WHERE "code" = 'crm.salesautomation.read';
