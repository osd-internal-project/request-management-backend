-- อ่านอย่างเดียว: ใครถือชื่อเดิมและชื่อใหม่กี่แถว.
--   ก่อนเริ่ม            old = N  new = 0
--   หลังขั้นที่ 1        old = N  new = N  และ missing_new = 0 ทุกแถว
--   หลังขั้นที่ 2        old = 0  new = N
SELECT 'roles' AS what,
       count(DISTINCT "roleId") FILTER (WHERE "permissionCode" = 'request.complete') AS old,
       count(DISTINCT "roleId") FILTER (WHERE "permissionCode" = 'request.work') AS new,
       (SELECT count(*) FROM "role_permissions" o WHERE o."permissionCode" = 'request.complete'
          AND NOT EXISTS (SELECT 1 FROM "role_permissions" n WHERE n."roleId" = o."roleId" AND n."permissionCode" = 'request.work')) AS missing_new
  FROM "role_permissions"
UNION ALL
SELECT 'person overrides (live)',
       count(*) FILTER (WHERE "permissionCode" = 'request.complete'),
       count(*) FILTER (WHERE "permissionCode" = 'request.work'),
       (SELECT count(*) FROM "user_permission_overrides" o WHERE o."permissionCode" = 'request.complete' AND o."revokedAt" IS NULL
          AND NOT EXISTS (SELECT 1 FROM "user_permission_overrides" n WHERE n."userId" = o."userId" AND n."companyId" = o."companyId"
                             AND n."permissionCode" = 'request.work' AND n."revokedAt" IS NULL))
  FROM "user_permission_overrides" WHERE "revokedAt" IS NULL
UNION ALL
SELECT 'org unit scopes',
       count(*) FILTER (WHERE 'request.complete' = ANY("permissions")),
       count(*) FILTER (WHERE 'request.work' = ANY("permissions")),
       count(*) FILTER (WHERE 'request.complete' = ANY("permissions") AND NOT 'request.work' = ANY("permissions"))
  FROM "org_unit_scopes"
UNION ALL
SELECT 'api keys',
       count(*) FILTER (WHERE 'integration.request.complete' = ANY("scopes")),
       count(*) FILTER (WHERE 'integration.request.work' = ANY("scopes")),
       count(*) FILTER (WHERE 'integration.request.complete' = ANY("scopes") AND NOT 'integration.request.work' = ANY("scopes"))
  FROM "api_keys"
UNION ALL
SELECT 'catalog',
       count(*) FILTER (WHERE "code" IN ('request.complete', 'integration.request.complete')),
       count(*) FILTER (WHERE "code" IN ('request.work', 'integration.request.work')),
       0
  FROM "permissions";
