-- รหัสสิทธิ์ของเมนูที่เคยเปิดทุกคนในโค้ด (2 ธ.ค. 2569) — admin ถอดจากบทบาทพนักงานได้บนหน้าบทบาท.
-- ไม่มีใครเสียเมนู: ทุก role `employee` และ `admin` ได้ 7 รหัสนี้ (ตรงกับ seed / adminPermissions()).
-- ไม่ลบแถวใด.

-- 1) catalog rows (user-service เพิ่มตอน boot อยู่แล้ว แต่ข้อ 2 ต้องมีก่อนเพราะ FK)
INSERT INTO "permissions" ("code", "module", "type") VALUES
  ('hr.self.read', 'hr', 'human'),
  ('hr.team.read', 'hr', 'human'),
  ('pm.workspace.read', 'pm', 'human'),
  ('kb.article.read', 'kb', 'human'),
  ('crm.brand.read', 'crm', 'human'),
  ('crm.handover.read', 'crm', 'human'),
  ('disbursement.list.read', 'disbursement', 'human')
ON CONFLICT ("code") DO NOTHING;

-- 2) ทุกคนยังเห็นเมนูเท่าเดิม
INSERT INTO "role_permissions" ("roleId", "permissionCode")
SELECT r."id", t.code
FROM "roles" r
CROSS JOIN (VALUES
  ('hr.self.read'), ('hr.team.read'), ('pm.workspace.read'),
  ('kb.article.read'), ('crm.brand.read'), ('crm.handover.read'), ('disbursement.list.read')
) AS t(code)
WHERE r."code" IN ('employee', 'admin')
ON CONFLICT ("roleId", "permissionCode") DO NOTHING;

-- ย้อนกลับ: DELETE FROM "role_permissions" WHERE "permissionCode" IN ('hr.self.read','hr.team.read','pm.workspace.read','kb.article.read','crm.brand.read','crm.handover.read','disbursement.list.read');
--          DELETE FROM "permissions" WHERE "code" IN (เหมือนบน);
