# Login ผ่าน Platform IAM

สถานะ: อยู่ใน branch สำหรับ UAT · ยังไม่ใช้ Role / Scope ของ IAM (สิทธิ์มาจากฐานของระบบนี้เหมือนเดิม)

```
Browser ─► frontend (BFF) ─► user-service ─┬─ คน      ─► Platform IAM   (AUTH_PROVIDER=iam)
                                           └─ เครื่อง ─► Keycloak       (API key rfk_, MCP — เหมือนเดิม)

Organization connect-the-dot
└─ Application (type web) ของ Connect the Dot
   ├─ redirect URI / post-logout redirect URI ของแต่ละ environment
   └─ resource access → Resource ที่ใส่ใน IAM_LOGIN_RESOURCE
```

## สิ่งที่ IAM ต่างจาก Keycloak

| เรื่อง | IAM | ระบบเราจัดการอย่างไร |
|---|---|---|
| Access token | เป็น JWT เฉพาะเมื่อส่ง `resource` ไม่อย่างนั้นเป็น opaque | ส่ง `IAM_LOGIN_RESOURCE` ทุกครั้ง โดยไม่ขอ Scope ของ Resource นั้น |
| ลายเซ็น | ES256 | user-service รับสอง issuer และเลือกกุญแจตาม `iss` |
| ข้อมูลคนใน access token | มีแค่ `sub` ไม่มี username / email | ID token ก็ไม่มี จึงถาม email จาก `/oauth2/userinfo` ตอน login แล้วผูกกับ `users.iamUserId` |
| `client_id` ใน token ของคน | มี (Keycloak มีเฉพาะของเครื่อง) | ตรวจว่าเป็น IAM ก่อนตรวจว่าเป็น service account |
| Refresh token | หมุนทุกครั้ง ใช้ใบเดิมซ้ำ = token ทั้งหมดของคนนั้นถูกลบ | ใบเดียวกันภายใน 60 วินาทีได้คำตอบเดิม (จำใน memory จึงครอบคลุม 1 replica) |
| Logout | ไม่มี `id_token_hint` จะหยุดที่หน้ายืนยัน | BFF เก็บ ID token ใน httpOnly cookie แล้วส่งคืนตอน logout |

อ้างอิง: discovery ของ org, `/auth/v1/{org}/openapi.json` และซอร์สของ `@better-auth/oauth-provider`
ซึ่ง endpoint ของ IAM ตรงกัน — พฤติกรรม token และ refresh มาจากซอร์สนี้ ยังต้องยืนยันด้วย login จริง

## การผูกบัญชี

1. หา `users.iamUserId` = `sub`
2. ไม่เจอ → หา `users.email` (ไม่สนตัวพิมพ์) แล้วบันทึก `iamUserId` + audit `identity.relinked`
3. ไม่เจอเลย → สร้างผู้ใช้ใหม่ในคิว "รอจัดสังกัด"

ไม่ตรวจ `email_verified` ตามที่ตกลงไว้กับ Keycloak (15 ธ.ค. 2569) ข้อนี้ปลอดภัยเพราะ Organization ปิด
self sign-up อยู่ **ถ้าเปิด sign-up เมื่อไร ต้องบังคับ `email_verified` ก่อน** ไม่อย่างนั้นใครสมัครด้วยอีเมลคนอื่นก็ได้บัญชีนั้น

## ก่อน deploy

1. Application (type web): เพิ่ม redirect URI และ post-logout redirect URI ให้ตรงทุกตัวอักษร,
   เปิด `offline_access`, เปิดให้ client สั่ง end-session, มี resource access ถึง `IAM_LOGIN_RESOURCE`
2. `yarn prisma:migrate:deploy` (เพิ่มคอลัมน์ `users.iamUserId`) — ต้องทำก่อน pod ใหม่ขึ้น
3. ตั้ง env `AUTH_PROVIDER=iam` และ `IAM_*` ตาม `.env.example`
4. user-service ต้องออกเน็ตไปที่ `IAM_BASE_URL` ได้

ย้อนกลับ: ตั้ง `AUTH_PROVIDER=keycloak` แล้ว restart user-service ไม่ต้องแก้ข้อมูล ทุกคน login ใหม่หนึ่งครั้ง
