-- ลงค่าตั้งหมวด "ระบบภายนอกและ AI" จาก keep_ext คืน ทับของที่มากับ dump.
-- รันหลังลง dump และ prisma migrate deploy แล้ว (ลำดับเต็มอยู่หัวไฟล์ 1-save.sql).
--
--   psql "$TARGET_URL" -v apply=0 -f 2-restore.sql   # ซ้อม: ทำครบแล้ว ROLLBACK
--   psql "$TARGET_URL" -v apply=1 -f 2-restore.sql   # ลงจริง
--
-- keep_ext ไม่ถูกแก้ — ทำงานบนสำเนาชั่วคราว จึงรันซ้ำได้.
\set ON_ERROR_STOP on
\if :{?apply}
\else
  \set apply 0
\endif

SELECT current_database() AS db, inet_server_addr() AS host, inet_server_port() AS port;

BEGIN;

-- dump มาจากคนละ env: id ไม่ตรงกัน จึงจับคู่บริษัทด้วย code และผู้ใช้ด้วย email
CREATE TEMP TABLE company_map ON COMMIT DROP AS
  SELECT o.id AS old_id, n.id AS new_id
  FROM keep_ext.ref_companies o JOIN public.companies n USING (code);

CREATE TEMP TABLE user_map ON COMMIT DROP AS
  SELECT o.id AS old_id, n.id AS new_id
  FROM keep_ext.ref_users o JOIN public.users n USING (email);

CREATE TEMP TABLE restore_report (ord int, tbl text, kept bigint, restored bigint) ON COMMIT DROP;

DO $$
DECLARE
  -- แม่ก่อนลูก; ลบย้อนลำดับนี้
  tables text[] := ARRAY[
    'integrations', 'api_keys', 'webhook_subscriptions', 'outbound_connections',
    'workflow_triggers', 'mail_settings', 'line_settings', 'user_line_accounts',
    'llm_task_settings', 'llm_model_prices', 'ai_audit_policies',
    'chat_widget_settings', 'chat_widget_groups', 'user_chat_widgets',
    'softphone_extensions', 'company_documents'
  ];
  t text;
  k text;
  c text;
  cols text;
  cond text;
  kept bigint;
  restored bigint;
  i int;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM company_map) THEN
    RAISE EXCEPTION 'ไม่มีบริษัทใดใน keep_ext ที่ code ตรงกับฐานนี้ — ผิดฐาน หรือยังไม่ได้ลง dump';
  END IF;

  -- 1) สำเนาชั่วคราว + แปลง id บริษัท/ผู้ใช้เป็นของฐานใหม่
  FOREACH t IN ARRAY tables LOOP
    k := 'k_' || t;
    EXECUTE format('CREATE TEMP TABLE %I ON COMMIT DROP AS SELECT * FROM keep_ext.%I', k, t);
    FOR c IN
      SELECT column_name FROM information_schema.columns
      WHERE table_schema = 'keep_ext' AND table_name = t
        AND column_name IN ('companyId', 'createdBy', 'updatedBy', 'revokedBy', 'userId', 'uploadedBy', 'archivedBy')
    LOOP
      EXECUTE format('UPDATE %I k SET %I = m.new_id FROM %I m WHERE k.%I = m.old_id',
        k, c, CASE WHEN c = 'companyId' THEN 'company_map' ELSE 'user_map' END, c);
    END LOOP;
  END LOOP;

  -- id ที่หาคู่ไม่ได้คงไว้ ไม่ตัดทิ้ง: array ว่าง = "ทุกบริษัท" การตัดจะขยายสิทธิ์ของ key กลางเงียบ ๆ
  UPDATE k_integrations k SET "allowedCompanyIds" = ARRAY(
    SELECT COALESCE(m.new_id, x.id)
    FROM unnest(k."allowedCompanyIds") WITH ORDINALITY x(id, ord)
    LEFT JOIN company_map m ON m.old_id = x.id
    ORDER BY x.ord
  );

  -- 2) ลบของที่มากับ dump — ประวัติ/คิวที่ชี้มาก่อน แล้วลูกก่อนแม่
  DELETE FROM public.workflow_starts;
  DELETE FROM public.integration_calls;
  FOR i IN REVERSE array_length(tables, 1)..1 LOOP
    EXECUTE format('DELETE FROM public.%I', tables[i]);
  END LOOP;

  -- 3) ลงคืนแม่ก่อนลูก ตามชื่อคอลัมน์; ข้ามแถวที่ปลายทางของ id ไม่มีในฐานใหม่
  FOR i IN 1..array_length(tables, 1) LOOP
    t := tables[i];
    k := 'k_' || t;

    SELECT string_agg(format('%I', p.column_name), ', ' ORDER BY p.ordinal_position) INTO cols
    FROM information_schema.columns p
    JOIN information_schema.columns s
      ON s.table_schema = 'keep_ext' AND s.table_name = t AND s.column_name = p.column_name
    WHERE p.table_schema = 'public' AND p.table_name = t;

    SELECT COALESCE(string_agg(
      format('(k.%1$I IS NULL OR EXISTS (SELECT 1 FROM public.%2$I r WHERE r.id = k.%1$I))', ref.col, ref.target),
      ' AND '), 'true') INTO cond
    FROM (VALUES
      ('companyId', 'companies'), ('userId', 'users'), ('orgUnitId', 'org_units'),
      ('integrationId', 'integrations'), ('widgetId', 'chat_widget_settings')
    ) AS ref(col, target)
    JOIN information_schema.columns s
      ON s.table_schema = 'keep_ext' AND s.table_name = t AND s.column_name = ref.col;

    EXECUTE format('SELECT count(*) FROM %I', k) INTO kept;
    EXECUTE format('INSERT INTO public.%I (%s) SELECT %s FROM %I k WHERE %s', t, cols, cols, k, cond);
    GET DIAGNOSTICS restored = ROW_COUNT;
    INSERT INTO restore_report VALUES (i, t, kept, restored);
  END LOOP;
END $$;

\echo '--- ต่อตาราง: เก็บไว้ / ลงคืน / ข้าม'
SELECT tbl AS "ตาราง", kept AS "เก็บไว้", restored AS "ลงคืน", kept - restored AS "ข้าม"
FROM restore_report ORDER BY ord;

\echo '--- บริษัทใน keep_ext ที่ไม่มี code นี้ในฐานใหม่ (ค่าของบริษัทเหล่านี้ถูกข้าม)'
SELECT o.code FROM keep_ext.ref_companies o
WHERE NOT EXISTS (SELECT 1 FROM public.companies n WHERE n.code = o.code);

\if :apply
  COMMIT;
  \echo 'ลงจริงแล้ว (COMMIT)'
\else
  ROLLBACK;
  \echo 'ซ้อมเท่านั้น (ROLLBACK) — ลงจริงใช้ -v apply=1'
\endif
