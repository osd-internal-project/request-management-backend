-- กติกา SLA ของ Request (28 ธ.ค. 2569): วันที่ต้องการ · โอนแล้วต้องกดรับ · วันติดตาม · การเตือน
-- ของเดิมไม่เปลี่ยน: ทุกช่องใหม่ว่าง และคำขอเดิม slaRules ว่าง = ใช้กติกาเดิมทั้งใบ

ALTER TABLE "requests" ADD COLUMN "neededByDate" DATE,
ADD COLUMN "slaRules" INTEGER,
ADD COLUMN "handoverAt" TIMESTAMP(3),
ADD COLUMN "handoverFromUserId" TEXT,
ADD COLUMN "handoverByUserId" TEXT,
ADD COLUMN "holdUntil" DATE;

ALTER TABLE "sla_clocks" ADD COLUMN "dueFixed" BOOLEAN,
ADD COLUMN "terms" JSONB;

CREATE TABLE "request_reminders" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "requestId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "since" TIMESTAMP(3) NOT NULL,
    "sentAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "request_reminders_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "request_reminders_requestId_kind_since_key" ON "request_reminders"("requestId", "kind", "since");

ALTER TABLE "request_reminders" ADD CONSTRAINT "request_reminders_requestId_fkey" FOREIGN KEY ("requestId") REFERENCES "requests"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- accumulatedMs 32 → 64 บิต. PostgreSQL ไม่ให้เปลี่ยนชนิดช่องที่ view ใช้อยู่ (Metabase: reporting.sla_clocks
-- และ view ที่ต่อจากมัน) จึงเก็บคำสั่งของ view เจ้าของ และสิทธิ์ แล้วสร้างคืนเหมือนเดิมใน transaction เดียวกัน
DO $$
DECLARE
  v record;
  g record;
BEGIN
  CREATE TEMP TABLE _sla_views ON COMMIT DROP AS
  WITH RECURSIVE dep(oid, depth) AS (
    SELECT DISTINCT r.ev_class, 1
      FROM pg_depend d
      JOIN pg_rewrite r ON r.oid = d.objid
      JOIN pg_attribute a ON a.attrelid = d.refobjid AND a.attnum = d.refobjsubid
     WHERE d.classid = 'pg_rewrite'::regclass AND d.refclassid = 'pg_class'::regclass
       AND d.refobjid = '"sla_clocks"'::regclass AND a.attname = 'accumulatedMs'
    UNION ALL
    SELECT r.ev_class, dep.depth + 1
      FROM dep
      JOIN pg_depend d ON d.refobjid = dep.oid AND d.classid = 'pg_rewrite'::regclass
                      AND d.refclassid = 'pg_class'::regclass
      JOIN pg_rewrite r ON r.oid = d.objid AND r.ev_class <> dep.oid
     WHERE dep.depth < 20
  )
  SELECT c.oid, format('%I.%I', n.nspname, c.relname) AS name, c.relkind,
         pg_get_viewdef(c.oid) AS body, pg_get_userbyid(c.relowner) AS owner,
         c.relacl AS acl, obj_description(c.oid, 'pg_class') AS note, max(dep.depth) AS depth
    FROM dep
    JOIN pg_class c ON c.oid = dep.oid
    JOIN pg_namespace n ON n.oid = c.relnamespace
   GROUP BY c.oid, n.nspname, c.relname, c.relkind, c.relowner, c.relacl;

  IF EXISTS (SELECT 1 FROM _sla_views WHERE relkind <> 'v') THEN
    RAISE EXCEPTION 'มี materialized view ใช้ sla_clocks.accumulatedMs: % — ต้องจัดการเองก่อน',
      (SELECT string_agg(name, ', ') FROM _sla_views WHERE relkind <> 'v');
  END IF;

  FOR v IN SELECT * FROM _sla_views ORDER BY depth DESC LOOP
    EXECUTE format('DROP VIEW %s', v.name);
  END LOOP;

  ALTER TABLE "sla_clocks" ALTER COLUMN "accumulatedMs" SET DATA TYPE BIGINT;

  FOR v IN SELECT * FROM _sla_views ORDER BY depth LOOP
    EXECUTE format('CREATE VIEW %s AS %s', v.name, v.body);
    EXECUTE format('ALTER VIEW %s OWNER TO %I', v.name, v.owner);
    IF v.note IS NOT NULL THEN
      EXECUTE format('COMMENT ON VIEW %s IS %L', v.name, v.note);
    END IF;
    FOR g IN SELECT x.privilege_type, x.is_grantable,
                    CASE WHEN x.grantee = 0 THEN 'PUBLIC' ELSE quote_ident(pg_get_userbyid(x.grantee)) END AS grantee
               FROM aclexplode(v.acl) x
    LOOP
      EXECUTE format('GRANT %s ON %s TO %s%s', g.privilege_type, v.name, g.grantee,
                     CASE WHEN g.is_grantable THEN ' WITH GRANT OPTION' ELSE '' END);
    END LOOP;
  END LOOP;
END $$;
