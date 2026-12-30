-- เก็บค่าตั้งหมวด "ระบบภายนอกและ AI" ไว้ใน schema keep_ext ก่อนลง dump ใหม่ทับฐานนี้.
--
--   psql "$TARGET_URL" -f 1-save.sql
--   pg_dump "$TARGET_URL" -n keep_ext -f keep_ext.sql     # สำเนานอกฐาน เผื่อ dump ลบทั้ง database
--   … ลง dump ใหม่ … แล้ว prisma migrate deploy …
--   psql "$TARGET_URL" -f keep_ext.sql                    # เฉพาะเมื่อ schema keep_ext หายไปกับ dump
--   psql "$TARGET_URL" -v apply=0 -f 2-restore.sql        # ซ้อม ดูตัวเลข
--   psql "$TARGET_URL" -v apply=1 -f 2-restore.sql        # ลงจริง
--
-- ไม่มี DROP SCHEMA โดยตั้งใจ: รันซ้ำหลังลง dump แล้วจะเก็บของ dump ทับของจริง
-- — ถ้า keep_ext มีอยู่ สคริปต์นี้หยุดที่ CREATE SCHEMA ให้ลบเองเมื่อแน่ใจ.
\set ON_ERROR_STOP on

SELECT current_database() AS db, inet_server_addr() AS host, inet_server_port() AS port;

BEGIN;

CREATE SCHEMA keep_ext;

DO $$
DECLARE
  t text;
  n bigint;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'integrations', 'api_keys', 'webhook_subscriptions', 'outbound_connections',
    'workflow_triggers', 'mail_settings', 'line_settings', 'user_line_accounts',
    'llm_task_settings', 'llm_model_prices', 'ai_audit_policies',
    'chat_widget_settings', 'chat_widget_groups', 'user_chat_widgets',
    'softphone_extensions', 'company_documents'
  ] LOOP
    EXECUTE format('CREATE TABLE keep_ext.%I AS SELECT * FROM public.%I', t, t);
    EXECUTE format('SELECT count(*) FROM keep_ext.%I', t) INTO n;
    RAISE NOTICE '% : % แถว', rpad(t, 24), n;
  END LOOP;
END $$;

-- ใช้เทียบ id ข้าม env ตอนลงคืนเท่านั้น (บริษัทตาม code, ผู้ใช้ตาม email) ไม่ลงคืนสองตารางนี้
CREATE TABLE keep_ext.ref_companies AS SELECT id, code FROM public.companies;
CREATE TABLE keep_ext.ref_users AS SELECT id, email FROM public.users WHERE email IS NOT NULL;

COMMIT;
