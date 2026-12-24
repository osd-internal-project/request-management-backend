# 5. การเชื่อม Chat กับระบบในเชิงข้อมูล

เอกสารนี้เป็นคู่มือของ **ชั้นที่เรียก API** — ไม่ใช่ prompt ของบอท
prompt อยู่ที่ [`AIYARA_SYSTEM_PROMPT_V5.md`](../../product/aiyara-prompt/AIYARA_SYSTEM_PROMPT_V5.md) · contract เต็มอยู่ที่
[`request-management-backend/docs/api/EXTERNAL_API.md`](../../api/EXTERNAL_API.md)
และ `request-management-backend/docs/openapi/external-request.json`

> **เส้นทางย้ายไปแล้ว** — ตอนเขียนเอกสารนี้ API ชุดนี้อยู่บน core-service ใต้ prefix
> `external` ตอนนี้ย้ายไป **external-service พอร์ต 3003** (publish เป็น 3503) ใต้
> `/api/v1/request/*` ตารางข้างล่างแก้ตามแล้ว แต่ย่อหน้าอื่นในไฟล์นี้ยังเขียน
> `external/…` อยู่ อ่านว่า `request/…` และอ่าน `docs/openapi/external-request.json`
> เป็นตัวตัดสินเสมอ

---

## 5.1 เครื่องมือทั้ง 10 ตัว

Base URL `<host>/api/v1` — controller prefix `request`
ที่มา: `services/external-service/src/request/`

| # | method + path | ใช้ตอนไหนในบทสนทนา | คืนอะไรที่ต้องเก็บไว้ใช้ต่อ |
|---|---|---|---|
| 1 | `GET request/request-types` | ผู้ใช้บอกว่าอยากเปิดคำขอ | `code` → ใช้เรียก #2 และเป็น `type_code` |
| 2 | `GET request/request-types/{code}/form` | หลังเลือกประเภท · ก่อน `complete` · ก่อน `return` | **`form_fields[]`** และ `receiver_form_fields[]` (แปลงพร้อมถามแล้ว) · `return_reason_codes` · `receiver_candidates[].id` · `form_schema` ดิบยังอยู่ |
| 3 | `POST request/requests` | ยืนยันเปิดคำขอ (สร้าง+ยื่นในครั้งเดียว) | `id` (uuid, ใช้เป็น `parent_request_id`), `requestNo`, `status`, `dueAt` |
| 4 | `GET request/requests` | ดูคิวงาน | `data[].requestNo` · `total` · `available_actions` · **`requester`/`receiver`/`assignee` พร้อมชื่อ** · `slaClock.breachedAt` |
| 5 | `GET request/requests/{ref}` | ดูรายละเอียดหนึ่งใบ | `id` · `status` · `formData` · `comments[]` · `approvalCases[]` · **ชื่อครบสามคน** |
| 6 | `GET request/requests/{ref}/actions` | **ก่อนเสนอตัวเลือกทุกครั้ง** | `actions[].action` · `actions[].fields[]` · **`can_create_child`** |
| 7 | `POST request/requests/{ref}/actions/{action}` | ลงมือทำ | คำขอหลังเปลี่ยนสถานะ (หรือ comment ถ้า action = `comment`) |
| 8 | `GET request/requests/{ref}/tree` | ดูสายแม่-ลูก · บอกว่าใบไหนยังไม่จบ | ใบแม่ + ใบลูก พร้อม `displayName` |
| **9** | `GET request/requests/summary` | ตอบ "งานค้างกี่ใบ" ในครั้งเดียว | `counts` แยกสถานะ · `open_total` · `total` · `overdue` |
| **10** | `GET request/users` | แปลงชื่อ/อีเมลที่คนพิมพ์ → `id` ที่ API รับ | `id` `displayName` `username` `email` `position` `orgUnitId` `orgUnitName` |

`{ref}` = **เลขที่คำขอ หรือ uuid** ก็ได้ ทั้ง 4 route ที่รับ `{ref}` (#5 #6 #7 #8)
**ยกเว้น `parent_request_id` ใน #3 ที่ต้องเป็น uuid เท่านั้น**

### พารามิเตอร์ที่รับจริง

**#1 `ExternalTypeQueryDto`**

| param | ชนิด | หมายเหตุ |
|---|---|---|
| `q` | string | จับคู่กับ `code` หรือ `name` (case-insensitive, substring) |
| `department` | string | id ของ org unit ผู้รับ |

**#4 `ExternalListRequestsDto`**

| param | ชนิด | หมายเหตุ |
|---|---|---|
| `view` | `involved` \| `created` \| `incoming` \| `approver` \| **`awaiting`** | ค่าตั้งต้น `involved` · `awaiting` = รอเราตัดสิน *ตอนนี้* ต่างจาก `approver` ที่กว้างกว่า |
| `status` | หนึ่งใน 11 สถานะ | `@IsIn` — ค่าผิดได้ **400 ไม่ใช่ 200 พร้อมหน้าว่าง** |
| `type_code` | string | |
| `q` | string | ค้นเลขที่ / อ้างอิง |
| `page`, `page_size` | number | จาก `PageQueryDto` |
| `overdue` | boolean | เฉพาะที่เกินกำหนด — นับทั้งที่ถูกทำเครื่องหมายแล้วและที่เลยกำหนดจริงแต่ระบบยังไม่ได้กวาด |

**`led` ยังไม่มีที่นี่** — เว็บมีแต่ไม่ได้เพิ่มค่าอะไรให้ chat เพราะ `involved` ครอบอยู่แล้ว

**#7 `ExternalActionDto`** — DTO เดียวรวมทุก action ฟิลด์ที่ใช้จริงขึ้นกับ `{action}`

| ฟิลด์ | ใช้กับ action | บังคับ |
|---|---|---|
| `form_data` | `submit`, `resubmit` | ✱ **ต้องส่งทั้งใบ** |
| `receiver_form_data` | `complete` | ✱ |
| `assignee_user_id` | `assign` | ✱ uuid เท่านั้น |
| `reason_code` | `return` | ✱ ต้องอยู่ใน `return_reason_codes` ของ type |
| `reason` (≤2000) | `hold`, `cancel` | ✱ |
| `sub_requests` (`cancel`/`keep`) | `cancel` | ✱ เมื่อมีคำขอลูกที่ยังไม่จบ |
| `sub_request_ids` | `assign`, `transfer` | ไม่บังคับ — คำขอลูกที่โอนไปด้วย |
| `note` (≤2000) | `reject`, `send_back` | ✱ |
| `note` | `approve`, `resume`, `close`, `return` | ไม่บังคับ |
| `body` (≤4000) | `comment` | ✱ |

**กับดัก `reason` vs `note`** — สองคำนี้ไม่ใช่คำเดียวกัน
`hold`/`cancel` ใช้ `reason` · `approve`/`reject`/`send_back` ใช้ `note` · ส่งผิดชื่อ = ฟิลด์บังคับหาย

---

## 5.2 การยืนยันตัวตน — สามชั้น

```mermaid
sequenceDiagram
  participant A as Chat client
  participant G1 as RemotePrincipalGuard
  participant K as Keycloak
  participant G2 as ActingUserGuard
  participant U as user-service
  participant H as Handler

  A->>G1: Authorization: Bearer rfk_xxx<br/>X-Acting-User: somchai@osd.co.th
  Note over G1: ชั้น 1 — API key<br/>sha256 → ตาราง ApiKey<br/>active? expiresAt? revokedAt?
  G1->>K: client_credentials (INTEGRATION_CLIENT_ID/SECRET)
  K-->>G1: service-account token
  Note over G1: เขียนทับ Authorization header
  G1->>U: GET /internal/policy/resolve
  U-->>G1: Principal(service account)
  Note over G1: ชั้น 2 — @ServiceAccountOnly<br/>+ integration.request.create
  G2->>U: GET /internal/principal/resolve-by-email
  U-->>G2: Principal(somchai)
  Note over G2: ชั้น 3 — สลับ principal
  G2->>H: handler เดียวกับที่เว็บเรียก
```

| header | บังคับ | ค่า |
|---|---|---|
| `Authorization` | ✱ | `Bearer rfk_…` (API key) **หรือ** access token ของ service account จาก Keycloak โดยตรง |
| `X-Acting-User` | ✱ | อีเมลของคนจริงที่กำลังทำรายการ |
| `X-Company-Id` | | บริษัทที่ทำงานอยู่ · ไม่ใส่ = บริษัทหลักของคนนั้น |
| `Idempotency-Key` | | เฉพาะ POST · หนึ่ง uuid ต่อหนึ่งเจตนา |

**API key** — ออกด้วย `yarn apikey:issue` · เพิกถอนด้วย `yarn apikey:revoke` · ดูรายการด้วย `yarn apikey:list`
เก็บเป็น sha256 ไม่เคยเก็บค่าจริง · prefix `rfk_` ไว้ให้มนุษย์แยกออก · `lastUsedAt` ประทับไม่เกินนาทีละครั้ง

**service account ต้องถือ `integration.request.create` ตัวเดียวเท่านั้น — ห้ามให้ `admin.*`**
ถ้าให้ `admin.*` service account จะกลายเป็นทางลัดข้าม separation of duties ทั้งระบบ

**ระบบไม่รับ password ที่ไหนเลย และ API นี้ไม่ต้องใช้ token ของผู้ใช้แต่ละคน**

---

## 5.3 สิ่งที่การสลับตัวตนเปลี่ยน และไม่เปลี่ยน

| | ค่า |
|---|---|
| แถวที่มองเห็น | ของ `X-Acting-User` |
| สิทธิ์ลงมือทำ | ของ `X-Acting-User` |
| ชื่อบน timeline | ของ `X-Acting-User` — **ไม่ใช่ชื่อบอท** |
| audit log | ของ `X-Acting-User` |
| SLA | กติกาเดียวกับหน้าเว็บ |
| `Request.source` | `USER` |

**ที่ยังไม่เป็นแบบนั้น:** `AIYARA_SYSTEM_PROMPT_V2.md` บรรทัด 31 ตรึง `X-Acting-User` ไว้เป็นอีเมลเดียว
พร้อมหมายเหตุว่าเป็น "ค่าตั้งต้นของการติดตั้งชุดนี้ ไม่ใช่ตัวอย่าง"
แปลว่า **ตอนนี้บอททำงานในนามคนเดียวเสมอ** ยังไม่มีการผูกตัวตนในห้องแชทเข้ากับอีเมลในระบบ (G-08)

**เรื่อง role** — `resolveByEmail` จะ backfill realm role จาก Keycloak ให้อัตโนมัติเมื่อ
`keycloakRoles` ยังว่าง (คนที่ไม่เคยเข้าเว็บ) แล้ว persist ไว้ จึงเสียหนึ่ง round trip
ต่อชีวิตคนหนึ่งเท่านั้น — G-11 ปิดแล้ว
**แต่คนที่เคยเข้าเว็บแล้วและเพิ่งได้ role ใหม่ ยังต้องเข้าเว็บอีกครั้ง** เพราะ backfill
ทำงานเฉพาะตอน `keycloakRoles` ว่าง ไม่ใช่ทุกครั้ง
permission ที่ resolve แล้ว cache ไว้อีกชั้นราว 60 วินาทีใน core-service

---

## 5.4 State ที่ chat ต้องจำระหว่างเทิร์น

API เป็น stateless ทั้งหมด — ทุกอย่างที่ต้องจำอยู่ที่ชั้น chat

| ตัวแปร | ได้มาจาก | ใช้ตอนไหน | หมดอายุเมื่อ |
|---|---|---|---|
| `type_code` | #1 | เรียก #2 · ส่งใน #3 | เปลี่ยนเรื่องคุย |
| `form_schema` | #2 | สร้างคำถาม · ตรวจก่อนยิง | จบการเปิดคำขอ |
| `receiver_candidates` | #2 | แปลงชื่อ/อีเมลที่ผู้ใช้พิมพ์ → `id` | จบการเปิดคำขอ |
| `return_reason_codes` | #2 | ให้เลือกตอน `return` | จบ action |
| ร่างคำตอบที่สะสม | ผู้ใช้ | ทวนใน §5.3 แล้วส่งใน #3 | ยืนยันหรือยกเลิก |
| `request ref` ที่กำลังคุยถึง | #3/#4/#5 | ใช้กับ #5 #6 #7 #8 | ผู้ใช้เปลี่ยนใบ |
| `request id` (uuid) | #3/#5 | `parent_request_id` เท่านั้น | เปลี่ยนใบ |
| `Idempotency-Key` | สร้างเอง | ผูกกับ **เจตนา** ไม่ใช่กับ HTTP call | ผู้ใช้เปลี่ยนใจ |
| `actions` ล่าสุด | #6 | เสนอตัวเลือก | **ทุกครั้งที่ยิง #7 สำเร็จ — ต้องเรียกใหม่** |

**`actions` เก่าคือข้อมูลเน่า** — สถานะขยับแล้วสิ่งที่ทำได้เปลี่ยนทันที
เก็บไว้ใช้ข้ามเทิร์นได้ แต่ก่อนยิง #7 ต้องมั่นใจว่ามาจาก #6 หลังการเปลี่ยนสถานะครั้งล่าสุด

---

## 5.5 Idempotency

`IdempotencyInterceptor` (`libs/share/src/http/idempotency.interceptor.ts`) แตะเฉพาะ POST สองตัว (#3 และ #7)

- ส่ง key เดิม + body เดิม → คืน response เดิม **ไม่เกิดรายการที่สอง**
- ส่ง key เดิม + body ต่าง → `IDEMPOTENCY_KEY_REUSED` (409)
- ไม่ส่ง key → **ทำงานปกติ** ไม่มี error — นี่คือเหตุผลที่ header ประกาศ `required: false`

**หนึ่ง uuid ต่อหนึ่งเจตนา ไม่ใช่ต่อหนึ่ง HTTP call**
retry จากการที่ response หายกลางทาง ต้องใช้ค่าเดิม ไม่ใช่ค่าใหม่ ไม่อย่างนั้น key ไม่ช่วยอะไรเลย
ผู้ใช้เปลี่ยนใจแล้วสั่งใหม่ = เจตนาใหม่ = key ใหม่

---

## 5.6 รูปแบบ Error

```json
{
  "code": "REQ_STATE_INVALID",
  "message": "รับเรื่องได้เฉพาะผู้ที่ถูกระบุเป็นผู้รับเรื่อง",
  "details": [{ "field": "status", "reason": "completed" }]
}
```

**แยกกรณีด้วย `code` ห้ามแยกด้วย `message`** — ข้อความเปลี่ยนได้ code เป็นสัญญา

| code | HTTP | ความหมาย |
|---|---|---|
| `UNAUTHORIZED` | 401 | token / API key ไม่ถูกต้องหรือหมดอายุ |
| `FORBIDDEN` | 403 | ไม่ใช่ service account **หรือ** คนที่ระบุไม่มีสิทธิ์ทำสิ่งนั้น |
| `NOT_FOUND` | 404 | ไม่พบคำขอ/ประเภทคำขอ **หรือไม่พบอีเมลใน `X-Acting-User`** |
| `VALIDATION_FAILED` | 400 | body / query ผิดรูปแบบ (จาก `ValidationPipe`) |
| `REQ_FIELD_MISSING` | 422 | ฟิลด์บังคับว่าง — `details` มีครบทุกฟิลด์ที่ขาด |
| `REQ_DOC_MISSING` | 422 | เอกสารบังคับไม่ครบ |
| `REQ_STATE_INVALID` | 409 | transition ที่ขอไม่ได้รับอนุญาตจากสถานะปัจจุบัน |
| `REQ_SUB_CHOICE_REQUIRED` | 409 | ยกเลิกใบที่มีคำขอลูกค้างโดยไม่ส่ง `sub_requests` |
| `REQ_TYPE_INACTIVE` | 409 | ประเภทคำขอถูกปิดใช้งาน |
| `APV_NOT_YOUR_TURN` | 409 | ไม่ใช่ชั้นของคนนี้ หรือ case ถูก void ไปแล้ว |
| `IDEMPOTENCY_KEY_REUSED` | 409 | key เดิมแต่ body ต่าง |

**`FORBIDDEN` มีสองสาเหตุที่ต่างกันมาก** — ระบบภายนอกไม่ได้รับอนุญาต (ปัญหาการตั้งค่า)
กับคนนั้นไม่มีสิทธิ์ (ปัญหาปกติที่บอทควรจัดการเอง) แยกไม่ได้จาก code
วิธีแยกในทางปฏิบัติ: ถ้า **ทุก** call ได้ 403 = ปัญหาการตั้งค่า · ถ้าได้เฉพาะบาง call = สิทธิ์ของคน

---

## 5.7 สิ่งที่ backend ตรวจ และไม่ตรวจ

**ตรวจให้:**
- `required` ของ `form_schema` ต้องไม่ว่าง (ว่าง = `undefined`, `null`, string ที่มีแต่ช่องว่าง, array ว่าง — **แต่ `0` และ `false` ไม่นับว่าว่าง**)
- คอลัมน์ `required` ในตาราง รายงานเป็น `lines[2].qty`
- `maxItems` ของตาราง
- `requiredDocs` ครบ (เทียบกับ `docCode` ของ attachment ที่ยังไม่ถูกลบ)
- `ref_id` เมื่อ type ตั้ง `refRequired: true`
- `reason_code` ต้องอยู่ใน `returnReasonCodes` ของ type นั้น (REQ-04)
- `status` ใน query ต้องเป็นหนึ่งใน 11 ค่า
- transition ถูกต้อง (`assertTransition`)
- authority ถูกต้อง (`assertMayAct` → `hasAuthority`)

**ตรวจให้แล้วตั้งแต่ 9 ก.ย. 2569** (G-01 ครึ่งหลัง — `invalidFields()`)
- ✅ `enum` — ค่านอกตัวเลือกถูกปฏิเสธพร้อมรายชื่อตัวเลือกที่รับ
- ✅ `type` — `number` `integer` `boolean` `string` ตรวจชนิดจริง
- ✅ `format: 'date'` — ต้อง `ปปปป-ดด-วว` และต้องเป็นวันที่ที่มีอยู่จริง (`2026-02-31` ตก)
- ✅ `maxLength` · `minimum` · `maximum`
- ✅ ในตารางด้วย รายงานเป็น `lines[2].qty`
- ✅ ใช้กับฟอร์มผู้รับตอน `complete` เหมือนกัน

**ยังไม่ตรวจ**
- ❌ ฟิลด์ที่ไม่อยู่ใน schema เลย — ยังถูกบันทึกลง `formData` ตามที่ส่งมา

ชั้น chat จึงไม่ใช่ด่านเดียวอีกต่อไป แต่ยังควรตรวจฝั่งตัวเองก่อนยิง เพราะ
error ที่ผู้ใช้อ่านรู้เรื่องดีกว่า 422 ที่ต้องแปล

---

## 5.8 ข้อจำกัดเชิงโครงสร้างที่ต้องออกแบบรอบตัว

| ข้อจำกัด | ผลต่อการออกแบบบทสนทนา |
|---|---|
| **ไม่มี webhook** | แจ้งเตือนเชิงรุกทำไม่ได้ ต้อง poll #4 ตามรอบ หรือรอผู้ใช้ถาม |
| **แนบไฟล์ไม่ได้** | type ที่มี `required_docs` เปิดผ่านแชทไม่จบ ต้องส่งต่อไปหน้าเว็บ |
| **ไม่มี directory** | ทุกที่ที่ต้องการ user id ต้องอาศัย `receiver_candidates` จาก #2 เท่านั้น |
| **ไม่คืนชื่อคนใน #4/#5** | พูดถึงคนได้เฉพาะเมื่อเรียก #8 มาประกอบ |
| **ไม่มี draft** | เก็บร่างที่ชั้น chat เอง ยิงเมื่อครบเท่านั้น |
| **ไม่มี summary** | นับจำนวนต้องยิงหลายรอบ |
| **permission cache ~60 วินาที** | เปลี่ยนสิทธิ์แล้วอาจยังไม่มีผลทันที |
| **`createAndSubmit` ไม่ใช่ transaction เดียว** | ล้มกลางทางเหลือ draft ที่คนเดิมเห็นและทำต่อได้ |

---

## 5.9 Checklist ก่อนต่อ chat จริง

**ฝั่งระบบ**
- [ ] ออก API key ด้วย `yarn apikey:issue` และเก็บใน secret store ของ platform — **ห้ามใส่ในไฟล์ prompt**
- [ ] ยืนยันว่า service account ถือ `integration.request.create` **ตัวเดียว**
- [ ] ตั้ง `INTEGRATION_CLIENT_ID` / `INTEGRATION_CLIENT_SECRET` ให้ core-service
- [ ] ทดสอบว่าอีเมลที่จะใช้ใน `X-Acting-User` มีอยู่จริงและเคย login เว็บแล้ว (role ต้องถูก cache)

**ฝั่ง chat**
- [ ] ผูกตัวตนผู้ใช้ในห้องแชท → อีเมล เพื่อเลิกใช้ค่า hardcode (G-08)
- [ ] สร้างและจัดการ `Idempotency-Key` ต่อเจตนา ไม่ใช่ต่อ call
- [ ] แปล JSON Schema → คำถาม รวมถึง `enum` `format` `maxLength` และ**ตรวจฝั่ง client เอง**
- [ ] เรียก #6 ใหม่ทุกครั้งหลังยิง #7 สำเร็จ
- [ ] แปล error code ทั้ง 11 ตัวเป็นประโยคที่ทำต่อได้
- [ ] แปลง 11 สถานะเป็นภาษาคน และวันที่เป็นวันที่ไทย

**อ่านต่อ:** [06-gap-analysis.md](06-gap-analysis.md)
