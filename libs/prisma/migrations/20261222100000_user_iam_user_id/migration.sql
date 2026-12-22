-- login ผ่าน Platform IAM (AUTH_PROVIDER=iam) — เก็บ Member id ของ IAM คู่กับผู้ใช้
-- เพิ่มคอลัมน์ว่างอย่างเดียว ระบบที่ยังใช้ Keycloak ไม่ได้รับผลกระทบ
ALTER TABLE "users" ADD COLUMN "iamUserId" TEXT;

CREATE UNIQUE INDEX "users_iamUserId_key" ON "users"("iamUserId");
