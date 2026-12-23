-- แยกสิทธิ์ CRM ตามหน้าจอ + ย้าย CRM ออกจากบทบาท "พนักงาน" (30 พ.ย. 2569, แผน BCD).
-- ไม่มีใครเสียสิทธิ์: ทุก role / key ที่ถือตัวเดิมได้ตัวใหม่คู่กัน (ตาราง SPLIT_GRANTS ใน
-- libs/share/src/policy/permission-split.ts) และทุกคนที่ถือ "พนักงาน" อยู่ได้บทบาท "CRM ทั่วไป"
-- ซึ่งถือสิทธิ์ CRM ที่พนักงานเคยมีครบ. crm.sales.* / crm.customer.* / crm.lead.* ยังอยู่.

-- 1) catalog rows (user-service เพิ่มตอน boot อยู่แล้ว แต่ข้อ 3 ต้องมีก่อนเพราะ FK)
INSERT INTO "permissions" ("code", "module", "type") VALUES
  ('crm.deal.read', 'crm', 'human'),
  ('crm.deal.manage', 'crm', 'human'),
  ('crm.quotation.read', 'crm', 'human'),
  ('crm.quotation.manage', 'crm', 'human'),
  ('crm.order.read', 'crm', 'human'),
  ('crm.order.manage', 'crm', 'human'),
  ('crm.target.read', 'crm', 'human'),
  ('crm.visit.manage', 'crm', 'human'),
  ('crm.keeper.read', 'crm', 'human'),
  ('crm.keeper.manage', 'crm', 'human'),
  ('crm.targetaccount.read', 'crm', 'human'),
  ('crm.targetaccount.manage', 'crm', 'human'),
  ('agent.find.read', 'agent', 'human'),
  ('agent.find.manage', 'agent', 'human'),
  ('agent.research.read', 'agent', 'human'),
  ('agent.research.manage', 'agent', 'human'),
  ('agent.products.read', 'agent', 'human'),
  ('agent.products.manage', 'agent', 'human'),
  ('agent.proposal.read', 'agent', 'human'),
  ('agent.proposal.manage', 'agent', 'human'),
  ('integration.crm.deal.read', 'integration', 'service'),
  ('integration.crm.deal.manage', 'integration', 'service'),
  ('integration.crm.quotation.read', 'integration', 'service'),
  ('integration.crm.quotation.manage', 'integration', 'service'),
  ('integration.crm.order.read', 'integration', 'service'),
  ('integration.crm.order.manage', 'integration', 'service'),
  ('integration.crm.target.read', 'integration', 'service'),
  ('integration.crm.targetaccount.read', 'integration', 'service'),
  ('integration.crm.targetaccount.manage', 'integration', 'service')
ON CONFLICT ("code") DO NOTHING;

-- 2) key: twin ใหม่ให้ key ที่ถือ twin เดิม
WITH map(old, new) AS (VALUES
  ('integration.crm.sales.read', 'integration.crm.deal.read'),
  ('integration.crm.sales.read', 'integration.crm.quotation.read'),
  ('integration.crm.sales.read', 'integration.crm.order.read'),
  ('integration.crm.sales.read', 'integration.crm.target.read'),
  ('integration.crm.sales.manage', 'integration.crm.deal.manage'),
  ('integration.crm.sales.manage', 'integration.crm.quotation.manage'),
  ('integration.crm.sales.manage', 'integration.crm.order.manage'),
  ('integration.crm.lead.read', 'integration.crm.targetaccount.read'),
  ('integration.crm.lead.manage', 'integration.crm.targetaccount.manage')
),
widened AS (
  SELECT k."id", array_agg(DISTINCT x ORDER BY x) AS scopes
  FROM "api_keys" k
  CROSS JOIN LATERAL (
    SELECT unnest(k."scopes")
    UNION
    SELECT m.new FROM map m WHERE m.old = ANY(k."scopes")
  ) AS u(x)
  WHERE k."scopes" && ARRAY(SELECT old FROM map)
  GROUP BY k."id"
)
UPDATE "api_keys" k SET "scopes" = w.scopes FROM widened w WHERE w."id" = k."id";

-- 3) role: ทุก role ที่ถือสิทธิ์เดิมได้สิทธิ์ใหม่
INSERT INTO "role_permissions" ("roleId", "permissionCode")
SELECT rp."roleId", m.new
FROM "role_permissions" rp
JOIN (VALUES
  ('crm.sales.read', 'crm.deal.read'),
  ('crm.sales.read', 'crm.quotation.read'),
  ('crm.sales.read', 'crm.order.read'),
  ('crm.sales.read', 'crm.target.read'),
  ('crm.sales.manage', 'crm.deal.manage'),
  ('crm.sales.manage', 'crm.quotation.manage'),
  ('crm.sales.manage', 'crm.order.manage'),
  ('crm.sales.manage', 'crm.visit.manage'),
  ('crm.customer.read', 'crm.keeper.read'),
  ('crm.customer.manage', 'crm.keeper.manage'),
  ('crm.lead.read', 'crm.targetaccount.read'),
  ('crm.lead.read', 'agent.find.read'),
  ('crm.lead.read', 'agent.research.read'),
  ('crm.lead.read', 'agent.products.read'),
  ('crm.lead.read', 'agent.proposal.read'),
  ('crm.lead.manage', 'crm.targetaccount.manage'),
  ('crm.lead.manage', 'agent.find.manage'),
  ('crm.lead.manage', 'agent.research.manage'),
  ('crm.lead.manage', 'agent.products.manage'),
  ('crm.lead.manage', 'agent.proposal.manage')
) AS m(old, new) ON m.old = rp."permissionCode"
ON CONFLICT ("roleId", "permissionCode") DO NOTHING;

-- 4) บทบาท "CRM ทั่วไป" คู่กับ "พนักงาน" ทุกตัว (บริษัทเดียวกัน)
INSERT INTO "roles" ("id", "companyId", "code", "name", "description", "isSystem", "updatedAt")
SELECT gen_random_uuid(), e."companyId", 'crm_general', 'CRM ทั่วไป',
       'สิทธิ์ CRM ที่เคยอยู่ในบทบาทพนักงาน — ถอนจากแผนกที่ต้องเห็นเฉพาะบางหน้า เช่น BCD', true, now()
FROM "roles" e
WHERE e."code" = 'employee'
  AND NOT EXISTS (
    SELECT 1 FROM "roles" g
    WHERE g."code" = 'crm_general' AND g."companyId" IS NOT DISTINCT FROM e."companyId"
  );

-- 5) "CRM ทั่วไป" ถือสิทธิ์ CRM ทุกตัวที่ "พนักงาน" ถืออยู่ตอนนี้ (หลังข้อ 3)
INSERT INTO "role_permissions" ("roleId", "permissionCode")
SELECT g."id", rp."permissionCode"
FROM "roles" e
JOIN "roles" g ON g."code" = 'crm_general' AND g."companyId" IS NOT DISTINCT FROM e."companyId"
JOIN "role_permissions" rp ON rp."roleId" = e."id"
WHERE e."code" = 'employee'
  AND (rp."permissionCode" LIKE 'crm.%' OR rp."permissionCode" LIKE 'agent.%')
ON CONFLICT ("roleId", "permissionCode") DO NOTHING;

-- 6) ทุกคนที่ถือ "พนักงาน" ได้ "CRM ทั่วไป" ในบริษัทเดียวกัน
INSERT INTO "user_roles" ("id", "userId", "roleId", "companyId", "source")
SELECT gen_random_uuid(), ur."userId", g."id", ur."companyId", 'MANUAL'
FROM "user_roles" ur
JOIN "roles" e ON e."id" = ur."roleId" AND e."code" = 'employee'
JOIN "roles" g ON g."code" = 'crm_general' AND g."companyId" IS NOT DISTINCT FROM e."companyId"
ON CONFLICT ("userId", "roleId", "companyId") DO NOTHING;

-- 7) เอาสิทธิ์ CRM ออกจาก "พนักงาน" — ทุกคนได้คืนผ่านข้อ 6 แล้ว
DELETE FROM "role_permissions" rp
USING "roles" e
WHERE rp."roleId" = e."id"
  AND e."code" = 'employee'
  AND (rp."permissionCode" LIKE 'crm.%' OR rp."permissionCode" LIKE 'agent.%');

-- ย้อนกลับ: คืนสิทธิ์ของ crm_general ให้ employee, ลบ user_roles + role_permissions + roles ของ crm_general,
-- ลบ role_permissions ที่ข้อ 3 เพิ่ม (รหัสในข้อ 1), ถอด twin ที่ข้อ 2 เพิ่มออกจาก api_keys.scopes.
