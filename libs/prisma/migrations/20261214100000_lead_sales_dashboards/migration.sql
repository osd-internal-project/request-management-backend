-- แดชบอร์ดงานขายบน Lead (14 ธ.ค. 2569) — สี่หน้า สี่รหัสสิทธิ์:
--   crm.salesexecutive.read  ผู้บริหาร (CEO Sales Overview)
--   crm.salesoverview.read   Sales Overview
--   crm.followup.read        Follow-up & Action Center
--   crm.weeklysummary.read   Weekly Summary
-- ไม่ลบแถวใด ไม่แตะสิทธิ์เดิม. ตรงกับ SPLIT_GRANTS ใน libs/share/src/policy/permission-split.ts:
--   ผู้ถือ crm.lead.read      ได้ Follow-up + Weekly Summary (รายการทำงานของ Lead ที่ตัวเองเห็น)
--   ผู้ถือ crm.lead.read.all  ได้ Sales Overview + ผู้บริหาร (ภาพรวมและเทียบรายคน)
-- role `admin` ได้ครบสี่ตัว (ตรงกับ adminPermissions()).

-- 1) catalog rows (user-service เพิ่มตอน boot อยู่แล้ว แต่ข้อ 2 ต้องมีก่อนเพราะ FK)
INSERT INTO "permissions" ("code", "module", "type") VALUES
  ('crm.salesexecutive.read', 'crm', 'human'),
  ('crm.salesoverview.read', 'crm', 'human'),
  ('crm.followup.read', 'crm', 'human'),
  ('crm.weeklysummary.read', 'crm', 'human')
ON CONFLICT ("code") DO NOTHING;

-- 2) role ที่ถือสิทธิ์ Lead ได้หน้าที่คู่กัน
INSERT INTO "role_permissions" ("roleId", "permissionCode")
SELECT rp."roleId", m.new
FROM "role_permissions" rp
JOIN (VALUES
  ('crm.lead.read', 'crm.followup.read'),
  ('crm.lead.read', 'crm.weeklysummary.read'),
  ('crm.lead.read.all', 'crm.salesoverview.read'),
  ('crm.lead.read.all', 'crm.salesexecutive.read')
) AS m(old, new) ON m.old = rp."permissionCode"
ON CONFLICT ("roleId", "permissionCode") DO NOTHING;

-- 3) admin ได้ครบ
INSERT INTO "role_permissions" ("roleId", "permissionCode")
SELECT r."id", t.code
FROM "roles" r
CROSS JOIN (VALUES
  ('crm.salesexecutive.read'), ('crm.salesoverview.read'),
  ('crm.followup.read'), ('crm.weeklysummary.read')
) AS t(code)
WHERE r."code" = 'admin'
ON CONFLICT ("roleId", "permissionCode") DO NOTHING;

-- ย้อนกลับ: DELETE FROM "role_permissions" WHERE "permissionCode" IN ('crm.salesexecutive.read','crm.salesoverview.read','crm.followup.read','crm.weeklysummary.read');
--          DELETE FROM "permissions" WHERE "code" IN (เหมือนบน);
