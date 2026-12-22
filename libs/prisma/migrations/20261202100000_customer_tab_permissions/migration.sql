-- สิทธิ์รายแท็บหน้าลูกค้า 360° (2 ธ.ค. 2569, แผน BCD Phase 7).
-- ไม่มีใครเสียแท็บ: ทุก role ที่ถือ crm.customer.read ได้รหัสของแท็บที่เห็นอยู่แล้ว —
-- แท็บข้อมูลของลูกค้าเองทุกตัว + แท็บที่ข้อมูลมาจาก module ที่ role ถืออยู่
-- (ตาราง CUSTOMER_TABS ใน libs/share/src/policy/customer-tabs.ts). ไม่ลบแถวใด.

-- 1) catalog rows (user-service เพิ่มตอน boot อยู่แล้ว แต่ข้อ 2 ต้องมีก่อนเพราะ FK)
INSERT INTO "permissions" ("code", "module", "type") VALUES
  ('c360.contacts.read', 'c360', 'human'),
  ('c360.account.read', 'c360', 'human'),
  ('c360.locations.read', 'c360', 'human'),
  ('c360.branches.read', 'c360', 'human'),
  ('c360.segments.read', 'c360', 'human'),
  ('c360.deals.read', 'c360', 'human'),
  ('c360.quotations.read', 'c360', 'human'),
  ('c360.pricing-exceptions.read', 'c360', 'human'),
  ('c360.versions.read', 'c360', 'human'),
  ('c360.installed-base.read', 'c360', 'human'),
  ('c360.entitlements.read', 'c360', 'human'),
  ('c360.orders.read', 'c360', 'human'),
  ('c360.requests.read', 'c360', 'human'),
  ('c360.contracts.read', 'c360', 'human'),
  ('c360.projects.read', 'c360', 'human'),
  ('c360.cases.read', 'c360', 'human'),
  ('c360.history.read', 'c360', 'human'),
  ('c360.timeline.read', 'c360', 'human'),
  ('c360.kyc.read', 'c360', 'human'),
  ('c360.financials.read', 'c360', 'human'),
  ('c360.assets.read', 'c360', 'human')
ON CONFLICT ("code") DO NOTHING;

-- 2) role: แท็บที่ role เห็นอยู่ตอนนี้ (pair NULL = ต้องการแค่ crm.customer.read)
INSERT INTO "role_permissions" ("roleId", "permissionCode")
SELECT c."roleId", t.tab
FROM "role_permissions" c
CROSS JOIN (VALUES
  ('c360.contacts.read', NULL),
  ('c360.account.read', 'crm.keeper.read'),
  ('c360.locations.read', NULL),
  ('c360.branches.read', NULL),
  ('c360.segments.read', NULL),
  ('c360.deals.read', 'crm.deal.read'),
  ('c360.quotations.read', 'crm.quotation.read'),
  ('c360.pricing-exceptions.read', 'crm.sales.read'),
  ('c360.versions.read', 'crm.sales.read'),
  ('c360.installed-base.read', 'service.asset.read'),
  ('c360.entitlements.read', 'service.asset.read'),
  ('c360.orders.read', 'crm.order.read'),
  ('c360.requests.read', 'request.read'),
  ('c360.contracts.read', NULL),
  ('c360.projects.read', NULL),
  ('c360.cases.read', 'request.read'),
  ('c360.history.read', NULL),
  ('c360.timeline.read', NULL),
  ('c360.kyc.read', NULL),
  ('c360.financials.read', 'crm.customer.financial.read'),
  ('c360.assets.read', 'service.asset.read')
) AS t(tab, pair)
WHERE c."permissionCode" = 'crm.customer.read'
  AND (t.pair IS NULL OR EXISTS (
    SELECT 1 FROM "role_permissions" p
    WHERE p."roleId" = c."roleId" AND p."permissionCode" = t.pair
  ))
ON CONFLICT ("roleId", "permissionCode") DO NOTHING;

-- ย้อนกลับ: DELETE FROM "role_permissions" WHERE "permissionCode" LIKE 'c360.%';
--          DELETE FROM "permissions" WHERE "module" = 'c360';
