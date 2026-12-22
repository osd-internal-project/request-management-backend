# curl — DC-RQ-001 D Call คำขอทั่วไป (บริษัท D CALL) · เปิดคำขอ · ดูคำขอ

ยิงจริงบน ctd-uat 17 พ.ย. 2569 19:16 (backend 1.5.53) — **ไม่ส่งผู้ยื่นและผู้รับ**:
ผู้ยื่น = บัญชีระบบของ key (`system (help)`), ผู้รับ = ระบบเลือกคนในทีม RND ของ D CALL ที่งานค้างน้อยที่สุด
ทุก response ในไฟล์นี้เป็นผลจริง

## 0. ก่อนเริ่ม

curl ข้างล่างใส่ URL และ key ไว้แล้ว ก็อปไปยิงได้เลย (key "help" ผูกบริษัท D CALL — อย่า commit ไฟล์นี้ทั้งที่มี key)

- URL: `https://ctd-uat.osd.co.th/external-api/api/v1`
- `company_id` ของ D CALL บน UAT: `9f9e6bf4-ece9-49f8-a5e7-8b678a406f88` — ต้องตรงกับบริษัทของ key
- หัวที่ใช้มีแค่ `Authorization: Bearer <key>` — **ห้ามส่ง `X-Acting-User`** (integration นี้ไม่เปิด → 403)
- `Idempotency-Key` ใส่เฉพาะตอนสร้าง: เน็ตหลุดแล้วยิงซ้ำด้วย key เดิมได้คำตอบเดิม ไม่ได้คำขอใบที่สอง
  (`$(date +%s)` ทำให้ทุกครั้งที่กดเป็นคำขอใหม่)

### input ที่ส่งได้ — `POST /request/intake`

| ช่อง | บังคับ | ความหมาย |
|---|---|---|
| `type_code` | ✔ | `DC-RQ-001` |
| `company_id` | ✔ | `9f9e6bf4-ece9-49f8-a5e7-8b678a406f88` (D CALL) — บริษัทอื่นได้ 403 `COMPANY_FORBIDDEN` |
| `form_data.problem` | ✔ | ปัญหา (ข้อความ) |
| `form_data.customerId` | — | Customer Id (ข้อความหลายบรรทัด) เช่น `mock-dcall-cus-01` |
| `requester_user_id` | — | ไม่ส่ง = ผู้ยื่นเป็น `system (help)` |
| `severity`, `ref_type`, `ref_id` | — | ไม่ใช้กับ DC-RQ-001 (`ref_required: false`) |

ไม่มีช่องผู้รับ — ผู้รับมาจากทีมผู้รับของประเภทคำขอ (RND ของ D CALL, 19 คน)

## 1. เปิดคำขอ

```bash
curl -s -X POST "https://ctd-uat.osd.co.th/external-api/api/v1/request/intake" \
  -H "Authorization: Bearer rfk_Md7w3ggvqjseWoBe_aiTiFYQb48DtCAHACbW8jAVF7Q" \
  -H "Idempotency-Key: dc-rq-001-$(date +%s)" \
  -H "Content-Type: application/json" \
  -d '{
    "type_code": "DC-RQ-001",
    "company_id": "9f9e6bf4-ece9-49f8-a5e7-8b678a406f88",
    "form_data": {
      "problem": "ลูกค้าโทรเข้า Call Center ไม่ติด สายตัดหลังรอ 30 วินาที",
      "customerId": "mock-dcall-cus-01"
    }
  }'
```

### 201 — เก็บ `requestNo` (หรือ `id`) ไว้ใช้ในข้อ 2

```json
{
  "id": "14b1bc4c-b05e-40bb-94dd-4bfbc87c9147",
  "requestNo": "REQ-DC-DC-RQ-001-26110001",
  "typeCode": "DC-RQ-001",
  "companyId": "9f9e6bf4-ece9-49f8-a5e7-8b678a406f88",
  "status": "submitted",
  "source": "SYSTEM",
  "requesterId": "031717a3-9c75-4fcd-b972-73ab9a879f60",
  "receiverUserId": "1a8a478b-9c8c-4ebc-a552-5a1122030a35",
  "receiverOrgUnitId": "32b03193-f7ba-46f8-aa68-a661e5d86f46",
  "formData": {
    "problem": "ลูกค้าโทรเข้า Call Center ไม่ติด สายตัดหลังรอ 30 วินาที",
    "customerId": "mock-dcall-cus-01"
  },
  "submittedAt": "2026-11-17T12:16:41.066Z",
  "dueAt": null,
  "createdAt": "2026-11-17T12:16:40.767Z",
  "requester": { "id": "031717a3-9c75-4fcd-b972-73ab9a879f60", "displayName": "system (help)", "email": null, … },
  "receiver": { "id": "1a8a478b-9c8c-4ebc-a552-5a1122030a35", "displayName": "ทักษพงศ์ ก.", "email": "uat.taksapongk@uat.local", … },
  "events": [ { "type": "request.receiver_auto_assigned", … }, { "type": "request.submitted", … } ],
  …
}
```

- `receiverOrgUnitId` = ทีม RND ของ D CALL · `request.receiver_auto_assigned` = ระบบเลือกผู้รับจากทีมให้
- `dueAt: null` เพราะ DC-RQ-001 ไม่ได้ตั้ง SLA

## 2. ดูคำขอ

ใส่ได้ทั้ง `requestNo` และ `id` — เปลี่ยน `REQ-DC-DC-RQ-001-26110001` เป็นเลขที่ที่ได้จากข้อ 1

```bash
curl -s "https://ctd-uat.osd.co.th/external-api/api/v1/request/requests/REQ-DC-DC-RQ-001-26110001" \
  -H "Authorization: Bearer rfk_Md7w3ggvqjseWoBe_aiTiFYQb48DtCAHACbW8jAVF7Q"
```

### 200 — คำขอเต็มใบ (ค่าเดียวกับข้อ 1)

```json
{
  "id": "14b1bc4c-b05e-40bb-94dd-4bfbc87c9147",
  "requestNo": "REQ-DC-DC-RQ-001-26110001",
  "typeCode": "DC-RQ-001",
  "status": "submitted",
  "source": "SYSTEM",
  "receiverUserId": "1a8a478b-9c8c-4ebc-a552-5a1122030a35",
  "receiverOrgUnitId": "32b03193-f7ba-46f8-aa68-a661e5d86f46",
  "formData": { "problem": "ลูกค้าโทรเข้า Call Center ไม่ติด สายตัดหลังรอ 30 วินาที", "customerId": "mock-dcall-cus-01" },
  "submittedAt": "2026-11-17T12:16:41.066Z",
  "requester": { "displayName": "system (help)", … },
  "receiver": { "displayName": "ทักษพงศ์ ก.", "email": "uat.taksapongk@uat.local", … },
  "requestType": { "code": "DC-RQ-001", "name": "D Call คำขอทั่วไป", … },
  "slaClock": …, "events": [ … ], "comments": [], "attachments": [],
  …
}
```

## error ที่อาจเจอ (ทุก error เป็น `{ code, message, details }`)

| เมื่อ | HTTP · `code` | `message` |
|---|---|---|
| ดูเลขที่หรือ id ที่ไม่มี / ของบริษัทอื่น | 404 `NOT_FOUND` | ไม่พบคำขอที่ระบุ |
| ส่ง `X-Acting-User` มาด้วย | 403 `FORBIDDEN` | ระบบภายนอกนี้ไม่ได้เปิดให้ระบุผู้ใช้ด้วย X-Acting-User — ส่ง X-User-Token แทน |
| `company_id` ไม่ใช่ D CALL | 403 `COMPANY_FORBIDDEN` | API key นี้ผูกกับบริษัทอื่น — company_id ต้องเป็นบริษัทของ key |
| ทีมผู้รับไม่มีคนและไม่มีหัวหน้าทีม | 400 `VALIDATION_FAILED` | ต้องระบุผู้รับเรื่องก่อนยื่นคำขอ |
