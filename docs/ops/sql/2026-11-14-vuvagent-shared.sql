-- ย้าย Vuvagent เป็นการเชื่อมต่อกลาง (14 พ.ย. 2569) — 192.168.31.55:5432/osd_request_form_v1
-- รันหลัง backend ที่มี SystemOutboundConnectionsController + connectionOf แบบใหม่ขึ้น labs แล้วเท่านั้น
-- (โค้ดเก่าหาเฉพาะแถวรายบริษัท ถ้ารันก่อน การส่งงาน agent บน labs จะพังทุกบริษัท)
BEGIN;

INSERT INTO integrations (id, "companyId", name, description, modes, "allowActingUser", "keycloakClientIds", "allowedCompanyIds", active, "createdBy", "createdAt", "updatedAt")
VALUES ('2e1c8891-e24c-48ad-a3e2-70185d68b12b', NULL, 'Vuvagent', 'การเชื่อมต่อ agent กลาง — ย้ายจากแถวรายบริษัท 14 พ.ย. 2569', ARRAY['app'], false, ARRAY[]::text[],
        ARRAY['1a047646-addb-4635-a82f-e7bc248cee7c','1531195f-c65e-4597-b9e3-4dc94f65324c','4fa7bac8-8ebf-4f7e-be05-b50bae8273a1'],
        true, 'ops:vuvagent-shared', now(), now());

-- แถวของ OSD_DEMO ทั้ง 4 action กลายเป็นแถวกลาง (baseUrl/endpoint/secret เหมือนอีกสองบริษัททุกตัว)
UPDATE outbound_connections SET "companyId" = NULL, "integrationId" = '2e1c8891-e24c-48ad-a3e2-70185d68b12b', "updatedAt" = now()
 WHERE id IN ('e90342bc-77eb-4d2b-ba7a-6df0f12c9610','c8727e37-5e1e-48ee-a7fa-63d30412f279','7b4ead00-cae7-43c4-bcb0-8dfcf952e0db','ceb91766-59a0-4283-a594-ba00d4f09a6e');

-- อีก 8 แถวปิดไว้ ไม่ลบ
UPDATE outbound_connections SET active = false, "updatedAt" = now()
 WHERE id IN ('fc0a4c92-55e4-4914-8ab4-6231e0ac6dd2','9d7fa4bc-64f2-4eac-ad02-fcb7ca51ada6','35f63e5c-2eec-46c6-a6ed-1945e31526d8','b4a07182-d450-4837-9d33-43e6a0f588c7',
              'fb904039-e7c1-411c-8a74-7ff2d1284bfa','0a811f2b-cfae-4633-9aa5-59f77733079d','856ba900-73f3-40ec-842e-d182b8679459','a852f49c-9c88-46d1-8004-52e69aabdcf3');

-- ตรวจ: ต้องได้ 4 แถวกลางที่ active และ 0 แถวรายบริษัทที่ active
SELECT count(*) FILTER (WHERE "companyId" IS NULL AND active) AS shared_active,
       count(*) FILTER (WHERE "companyId" IS NOT NULL AND active) AS company_active
  FROM outbound_connections;

COMMIT;

-- ย้อนกลับ (ถ้าต้องการ):
-- BEGIN;
-- UPDATE outbound_connections SET "companyId" = '1531195f-c65e-4597-b9e3-4dc94f65324c', "integrationId" = '80a66e61-2a44-4aed-847d-c29ac7193d6d', "updatedAt" = now()
--  WHERE "integrationId" = '2e1c8891-e24c-48ad-a3e2-70185d68b12b';
-- UPDATE outbound_connections SET active = true WHERE id IN (<8 แถวข้างบน>);
-- UPDATE integrations SET active = false WHERE id = '2e1c8891-e24c-48ad-a3e2-70185d68b12b';
-- COMMIT;
