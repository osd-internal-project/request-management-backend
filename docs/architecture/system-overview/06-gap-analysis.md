# 6. Gap Analysis — ต่อ Chat ผ่าน External API ยังขาดอะไร

> คำถามที่เอกสารนี้ตอบ: *ถ้าจะให้ Aiyara เดิน requirement ได้ครบ loop จริง ๆ ยังต้องทำอะไรอีก*
> ทุกข้อมี **หลักฐานในโค้ด** — ไม่ใช่ความเห็น

---

## 6.0 สรุป

| id | หัวข้อ | ความรุนแรง | สถานะ |
|---|---|---|---|
| [G-01](#g-01) | form schema ดิบ + backend ไม่ validate `enum`/type/format | 🔴 สูง | **✅ ปิดแล้ว** |
| [G-02](#g-02) | ไม่มี endpoint สรุปจำนวนงานตามสถานะ | 🟡 กลาง | **✅ ปิดแล้ว** |
| [G-03](#g-03) | ไม่มี directory — หา user id ไม่ได้ | 🔴 สูง | **✅ ปิดแล้ว** |
| [G-04](#g-04) | แนบไฟล์ผ่าน API ไม่ได้เลย | 🔴 สูง | L |
| [G-05](#g-05) | `#4` ไม่รับ `overdue` (เว็บมี) | 🟢 ต่ำ | **✅ ปิดแล้ว** |
| [G-06](#g-06) | `#5` ไม่คืนชื่อผู้ขอ · `#4`/`#5` ไม่คืนชื่อผู้รับเรื่อง | 🟡 กลาง | **✅ ปิดแล้ว** |
| [G-07](#g-07) | ไม่มี webhook — แจ้งเตือนเชิงรุกทำไม่ได้ | 🟡 กลาง | **✅ ปิดแล้ว** |
| [G-08](#g-08) | **`X-Acting-User` ตรึงเป็นคนเดียว** ยังไม่มีการผูกตัวตน | 🔴 สูงสุด | M |
| [G-09](#g-09) | `create_child` อยู่ใน enum แต่ 400 เสมอ | 🟢 ต่ำ | **✅ ปิดแล้ว** |
| [G-10](#g-10) | ไม่มี tool schema แบบ machine-readable | 🟡 กลาง | **✅ ปิดแล้ว** |
| [G-11](#g-11) | role cache ผูกกับ login เว็บครั้งล่าสุด | 🟡 กลาง | **✅ ปิดแล้ว** |
| [G-12](#g-12) | `supervisorUserId` ว่างทั้งระบบ → บันได `supervisor` resolve ไม่ได้ | 🔴 สูง | M (ข้อมูล) |
| [G-13](#g-13) | ไม่มี draft — ล้มกลางทางแล้วบอทตามเก็บไม่ได้ | 🟢 ต่ำ | S |
| [G-14](#g-14) | รูปแบบเลขที่คำขอในเอกสารเดิมขัดกันเอง | 🟢 ต่ำ | XS (เอกสาร) |
| [G-15](#g-15) | โมดูล CRM (ลูกค้า/Lead/ดีล) ไม่มีใน External API เลย | 🟡 กลาง | L |
| [G-16](#g-16) | `ref_type`/`ref_id` กรองไม่ได้ — ถูก whitelist ตัดทิ้งเงียบ ๆ | 🟢 ต่ำ | XS |
| [G-17](#g-17) | `batch-decide` ไม่เปิดใน external (UC-A03) | 🟢 ต่ำ | S |
| [G-18](#g-18) | `delegations` ไม่เปิดใน external (UC-A04 · APV-03) | 🟡 กลาง | S |

> **อัปเดต 9 ก.ย. 2569 — ปิดไป 8 ข้อ**
> ปิดแล้ว: G-01 · G-02 · G-03 · G-05 · G-06 · G-09 · G-10 · G-11
> ยังเปิด: **G-04** แนบไฟล์ และ **G-07** webhook (เลื่อนโดยเจตนา ไม่ใช่ลืม —
> G-04 ติด open question G เรื่อง object store) · **G-08** ผูกตัวตนผู้ใช้ (งานฝั่ง chat platform) ·
> **G-12** สายบังคับบัญชา (งานข้อมูล) · **G-13** draft ค้าง · **G-14** เอกสารขัดกัน

> **อัปเดต 10 ก.ย. 2569 — เพิ่ม 4 ข้อจากระบบ v1.3 รวมเป็น 18 ข้อ ปิด 8 เปิด 10**
> v1.3 เพิ่มโมดูล CRM (ทะเบียนลูกค้า · Lead · ดีล · หน้า 360°) เข้า **หน้าเว็บ**
> โดยไม่ได้เปิดอะไรใน External API เลย → **G-15** · **G-16**
> ส่วน **G-17** และ **G-18** ไม่ใช่ของใหม่ — ถูกเขียนไว้ลอย ๆ ที่
> [`01-use-cases.md`](01-use-cases.md) UC-A03/UC-A04 และ
> [`04-chat-workflow.md`](04-chat-workflow.md) §4.2 มาตลอด
> ยกขึ้นเป็น G-entry เต็มรูปเพื่อให้ค้นเจอที่เดียวกับข้ออื่น
>
> ทั้งสี่ข้อ **ยังไม่เปิดโดยเจตนา** (ตัดสิน 10 ก.ย. 2569) —
> [`AIYARA_SYSTEM_PROMPT_V3.md`](../AIYARA_SYSTEM_PROMPT_V3.md) §11
> จึงบอกบอทให้ปฏิเสธตรง ๆ แทนที่จะพยายามเรียก

**ที่ต้องปิดก่อนขึ้น production:** ~~G-01 · G-03~~ · **G-08** · **G-12**

---

## G-01 form schema ดิบ + backend ไม่ validate {#g-01}

> ### ✅ ปิดแล้ว 9 ก.ย. 2569 — ทั้งสองครึ่ง
> **ครึ่งแรก** `GET external/request-types/{code}/form` คืน `form_fields[]` และ
> `receiver_form_fields[]` เพิ่มมา — แปลงจาก schema ด้วย `toFormFields()`
> (`services/core-service/src/requests/form-schema.ts`) เรียงตาม `x-order` แล้ว
> `options` มาพร้อม · `form_schema` เดิมยังอยู่ครบ client เก่าไม่พัง
> **ครึ่งหลัง** `invalidFields()` ใน `submit-rules.ts` ตรวจ `enum` · `type` ·
> `format: date` (รวมวันที่ที่ไม่มีจริงอย่าง 2026-02-31) · `maxLength` ·
> `minimum`/`maximum` — รายงานรวมก้อนเดียวกับฟิลด์ที่ขาด และใช้กับฟอร์มผู้รับด้วย
> **สำรวจก่อนบังคับ:** 81 คำขอ มีข้อมูลไม่ตรง schema 2 ใบ และ **ไม่มีใบไหนอยู่ใน
> `draft`/`returned`** จึงไม่มีอะไรที่ยัง submit ได้พังจากการเปิดใช้

**อาการ** `GET /external/request-types/{code}/form` คืน `form_schema` เป็น JSON Schema ตามที่เก็บ
ชั้น chat ต้องแปล `title` `required` `enum` `format` `maxLength` `type: array`/`items`/`maxItems`
`x-order` `x-multiline` เอง แล้ว **ตรวจความถูกต้องเองด้วย เพราะ backend ไม่ตรวจให้**

**หลักฐาน** `services/core-service/src/requests/submit-rules.ts`
`missingFields()` เช็คแค่ `required[]` ที่ `isBlank()` และคอลัมน์ required ในตาราง + `maxItems`
`isBlank` นับ `undefined` `null` string ว่าง และ array ว่าง — `0` และ `false` ไม่นับว่าว่าง
**ไม่มีที่ใดอ่าน `enum` `type` `maxLength` หรือ `format` เลย**
`EXTERNAL_API.md` ประกาศไว้เองว่า *"การอุดช่องนี้เป็นงานแยก"*

**ผลต่อบทสนทนา** ผู้ใช้ตอบ "ด่วนสุด ๆ" ในฟิลด์ที่ `enum: ['ปกติ','เร่งด่วน','เร่งด่วนมาก']`
→ บันทึกลงฐานข้อมูลเงียบ ๆ ไม่มี error ไม่มีใครรู้ จนกว่ารายงานจะนับไม่ตรง
ตอบ "อาทิตย์หน้า" ในฟิลด์ `format: date` → เก็บเป็นวันที่ที่ parse ไม่ได้

**ข้อเสนอ** ทำสองอย่างแยกกันได้

1. **เพิ่ม `form_fields[]` ที่ normalize แล้วใน `ExternalTypeFormDto`** (เก็บ `form_schema` ไว้เหมือนเดิม)
   ```jsonc
   "form_fields": [
     { "key": "urgency", "label": "ความเร่งด่วน", "type": "select",
       "required": false, "order": 30,
       "options": [ {"value": "ปกติ", "label": "ปกติ"}, … ] },
     { "key": "needed_by", "label": "ต้องการภายใน", "type": "date",
       "required": false, "order": 40, "hint": "ปปปป-ดด-วว" }
   ]
   ```
   ทำให้ client ทุกตัว (ไม่ใช่แค่ Aiyara) เห็นตัวเลือกเหมือนกัน ไม่ต้องเขียน parser ซ้ำ
2. **เพิ่มการตรวจ `enum` / `type` / `format` / `maxLength` ใน `assertSubmittable`**
   ต้องเป็นงานที่ตัดสินใจด้วยความระวัง — เข้มขึ้นแล้วข้อมูลเดิมที่ import มาอาจ submit ไม่ผ่าน

**หมายเหตุ** `AIYARA_SYSTEM_PROMPT_V2.md` §5.2 สั่งบอทให้แสดง `enum` เป็นตัวเลือกอยู่แล้ว
gap ไม่ใช่ว่า "prompt ลืม" แต่คือ **ไม่มีอะไรบังคับ** — บอทอ่านพลาดเมื่อไรก็ไม่มีด่านที่สอง

---

## G-02 ไม่มี endpoint สรุปจำนวนงาน {#g-02}

> ### ✅ ปิดแล้ว — `GET /api/v1/external/requests/summary`
> คืน `{ counts, open_total, total, overdue }` · `counts` มีเฉพาะสถานะที่นับได้ > 0
> `open_total` นับเฉพาะ `OPEN_STATUSES` 8 ตัว ไม่รวม terminal
> รับ filter ชุดเดียวกับ `#4` และ **สร้าง where ด้วย `RequestsService.scopedWhere()`
> ตัวเดียวกับที่ list ใช้** (SCOPE-02) · นับด้วย `RequestRepository.countByStatus()`
> ซึ่งเป็น `groupBy` คิวรีเดียว แทน 8 รอบที่ตัวเลขอาจไม่ตรงกันเอง

**อาการ** คำถาม *"งานค้างทั้งหมดกี่ใบ แยกตามสถานะ"* (C-09) ต้องยิง `#4` **8 ครั้ง** แล้วอ่าน `total`
คำทักทายเปิดบทสนทนา (C-01) ต้องยิงอีก 3 ครั้ง

**หลักฐาน** `external.controller.ts` มี 8 route ไม่มี route สรุปเลย ·
`ExternalRequestPageDto` คืน `{ data, total, page, page_size }` ต่อการเรียกหนึ่งครั้ง

**ผลต่อบทสนทนา** ช้า และ **ตัวเลขอาจไม่สอดคล้องกันเอง** ถ้ามีคนเปลี่ยนสถานะระหว่างที่ยิงชุดนั้น

**ข้อเสนอ**
```
GET /api/v1/external/requests/summary?view=involved
→ { "counts": { "submitted": 2, "in_progress": 3, "pending_approval": 2 },
    "open_total": 7, "overdue": 1 }
```
คิวรีเดียว `groupBy status` บน `visibleRequestsWhere` เดิม — ได้ G-05 ติดมาด้วยถ้าใส่ `overdue`

---

## G-03 ไม่มี directory — หา user id ไม่ได้ {#g-03}

> ### ✅ ปิดแล้ว — `GET /api/v1/external/users`
> รับ `q` (ค้นชื่อ/username/อีเมล) · `scope=company|team` · `org_unit_id` · paging
> **ทางแก้ไม่ใช่การอ่านตาราง `users` ในcore-service และไม่ใช่การเรียกข้าม service**
> แต่เป็น `DirectoryService` ใน `libs/share/src/directory/` ซึ่ง **user-service ก็ใช้
> ตัวเดียวกัน** — `UsersService.search()` เปลี่ยนมาเรียกมันแล้ว จึงเป็นคิวรีเดียวจริง ๆ
> ขอบเขตบริษัทมาจาก `visibleUsersWhere` ตัวเดิม ไม่มีใครเขียนเงื่อนไขเอง
> ผลพลอยได้: `GET /users` เลิกคืน `User` ทั้งแถว (เดิมส่ง `keycloakId`
> `keycloakRoles` `supervisorUserId` ออกไปด้วย) เหลือเฉพาะ 7 ฟิลด์ที่ใช้เลือกคน

**อาการ** คำถาม *"ใครอยู่ทีมเราบ้าง"* ตอบไม่ได้ และ `assign` ที่ต้องใช้ `assignee_user_id` (uuid)
ทำได้เฉพาะกรณีที่คนนั้นบังเอิญอยู่ใน `receiver_candidates` ของ type เดียวกัน

**หลักฐาน** `external.controller.ts` ไม่มี route ที่คืนรายชื่อคน ·
แหล่งเดียวคือ `ExternalTypeFormDto.receiver_candidates` (`{id, displayName, email}`)
ซึ่ง `receiverCandidates()` ดึงมาจากทีมผู้รับของ **type นั้นเท่านั้น** และ *ว่างได้*
เมื่อ type ไม่ได้ระบุทีมผู้รับ หรือทีมนั้นไม่มีคน
`GET /api/v1/users` มีอยู่ใน user-service แต่ต้อง `user.read` และไม่อยู่ในขอบเขต `external/*`

**ผลต่อบทสนทนา** `assign` (C-12) แทบใช้ไม่ได้ · พูดถึงคนในทีมไม่ได้เลย

**ข้อเสนอ**
```
GET /api/v1/external/users?scope=team|department|company&q=<คำค้น>
→ [{ id, displayName, email, position, orgUnitName }]
```
กรองด้วย visibility ของ `X-Acting-User` เหมือนทุก endpoint —
คนที่มี `visibilityLevel: TEAM` เห็นทีมตัวเอง คนที่ไม่มีเห็นเฉพาะตัวเอง
`user.read` ไม่จำเป็นต้องบังคับ เพราะขอบเขตถูกจำกัดด้วยผังองค์กรอยู่แล้ว (แต่ต้องตัดสินใจร่วมกับทีม security)

---

## G-04 แนบไฟล์ผ่าน API ไม่ได้ {#g-04}

**อาการ** type ที่มี `required_docs` **ยื่นผ่านแชทไม่ได้เลย** — ได้ `REQ_DOC_MISSING` แน่นอน

**หลักฐาน** `external.controller.ts` ไม่มี route attachment ·
`ExternalTypeFormDto.required_docs` เขียนไว้ตรง ๆ ว่า *"แนบผ่าน External API ไม่ได้ ต้องไปแนบที่หน้าเว็บ"* ·
แม้แต่ฝั่งเว็บก็เก็บเฉพาะ metadata: `AddAttachmentDto` รับ `file_name`/`mime_type`/`size_bytes`
และ `storageKey = pending://<uuid>` — **object store ยังไม่ถูกตัดสิน** (open question G)

**ผลต่อบทสนทนา** บอทต้องรู้ล่วงหน้าจาก `required_docs` ว่าเปิดผ่านแชทไม่จบ แล้วบอกผู้ใช้ตั้งแต่แรก
ไม่ใช่ปล่อยให้กรอกจนครบแล้วค่อยล้มที่ขั้นสุดท้าย

**ข้อเสนอ** เป็นงานใหญ่ ทำเป็นลำดับ
1. ตัดสิน object store ก่อน (S3 / MinIO / local volume) — ปิด open question G
2. `POST /external/requests/{ref}/attachments` แบบ presigned URL (ไม่ส่ง bytes ผ่าน API เรา)
3. ระหว่างที่ยังไม่มี: ให้ #2 คืน flag `attachable_via_api: false` เพื่อให้บอทเตือนได้ตั้งแต่ต้น

**ทางออกชั่วคราวที่ทำได้ทันที** ให้บอทตรวจ `required_docs` หลังเรียก #2 ถ้าไม่ว่าง
ให้ตอบว่า *"ประเภทนี้ต้องแนบ <ชื่อเอกสาร> ซึ่งแนบผ่านแชทไม่ได้ ขอเชิญเปิดที่หน้าเว็บครับ"* แล้วหยุด

---

## G-05 `#4` ไม่รับ `overdue` {#g-05}

> ### ✅ ปิดแล้ว — และแก้ predicate ที่ผิดอยู่เดิมด้วย
> เพิ่ม `overdue` เข้า `ExternalListRequestsDto` และเพิ่ม `awaiting` เข้า `EXTERNAL_VIEWS`
> **แต่ของที่สำคัญกว่าคือ predicate** ซึ่งเดิมเป็น `breachedAt != null` อย่างเดียว —
> เขียนโดย sweeper ที่กวาดทุก 60 วินาทีและปิดได้ ทำให้ "เฉพาะเกินกำหนด" ตอบ
> *ไม่มีอะไรเลย* ในสภาพแวดล้อมที่ปิด sweep ตอนนี้เป็น
> `breachedAt != null OR (state = running AND dueAt < now)` มี `@@index([state, dueAt])` รองรับ
> 🔴 **กระทบหน้าเว็บด้วย** — ตัวเลข "เฉพาะเกินกำหนด" จะเพิ่มขึ้น ซึ่งถูกต้องกว่าเดิม
> และ `slaClock.breachedAt` ติดมากับแถวแล้ว client จึงเรนเดอร์ป้ายจากข้อเท็จจริงเดียวกับ filter ได้

**อาการ** คำถาม *"งานที่เกินกำหนดมีกี่ใบ"* ทำไม่ได้ ทั้งที่เว็บมี filter นี้

**หลักฐาน** `ListRequestsQueryDto` (เว็บ) มี `overdue?: boolean` ·
`ExternalListRequestsDto` (external) **ไม่ประกาศ** ·
`services/core-service/src/main.ts:16` `new ValidationPipe({ whitelist: true, transform: true })`
→ ฟิลด์ที่ไม่ประกาศถูกตัดทิ้ง **เงียบ ๆ** ส่งไปได้ 200 แต่ไม่มีผล ซึ่งอันตรายกว่า 400

**ข้อเสนอ** เพิ่มสามบรรทัดใน `ExternalListRequestsDto`
```ts
@ApiPropertyOptional({ description: 'เฉพาะที่เกินกำหนด' })
@IsOptional() @IsBoolean()
overdue?: boolean;
```
`external.service.ts:list()` ส่ง query ต่อด้วย spread อยู่แล้ว ไม่ต้องแก้ service
พิจารณาเพิ่ม `view: 'awaiting'` (รอเราตัดสินจริง ๆ) เข้า `EXTERNAL_VIEWS` ในคราวเดียวกัน —
ตอนนี้ `view=approver` กว้างกว่านั้น (รวมชั้นที่ยังไม่ถึงคิวเรา) ทำให้ต้องเรียก #6 ทีละใบเพื่อแยก

---

## G-06 ชื่อคนขาดหายไม่สม่ำเสมอ {#g-06}

> ### ✅ ปิดแล้ว — ชื่อครบทั้งสามคน ทุก endpoint
> `RequestRepository.search()` เพิ่ม `receiver` และ `assignee` ·
> `REQUEST_DETAIL_INCLUDE` เพิ่มทั้ง `requester` `receiver` `assignee`
> (เดิม **ไม่มีสักคน** ทั้งที่ timeline ข้างล่างพิมพ์ชื่อคนอยู่)
> `ExternalRequestDto` ประกาศทั้งสามเป็น `ExternalNamedPersonDto { id, displayName }`

**อาการ** บอทพูดถึงคนไม่ได้ในบางหน้าจอ

**หลักฐาน** — ต่างกันจริงระหว่าง endpoint

| endpoint | คืนชื่อใคร |
|---|---|
| `#4` list | ✅ `requester.displayName` (`RequestListRow` ใน `request.repository.ts:27`) · ❌ ไม่มีชื่อผู้รับเรื่อง/ผู้ถืองาน |
| `#5` findOne | ❌ **ไม่มี `requester`/`receiver`/`assignee` เลย** — `REQUEST_DETAIL_INCLUDE` มีเฉพาะ `events[].actor.displayName`, `comments[].author.displayName`, `approvalCases[].steps[].approver.displayName` |
| `#8` tree | ✅ ครบทั้งสาม (`REQUEST_TREE_SELECT` ใน `requests.service.ts:70-80`) |

**ผลต่อบทสนทนา** การ์ดผลลัพธ์ §5.4 กำหนดให้แสดง "ผู้รับเรื่อง" — ทำได้เฉพาะตอนเปิดคำขอใหม่
(เพราะเพิ่งเลือกชื่อจาก `receiver_candidates` เอง) แต่พอเปิดใบเก่าดูด้วย #5 จะเหลือแต่ uuid
ทางแก้ที่บอททำได้ตอนนี้คือเรียก #8 มาประกอบ ซึ่งเป็น request เพิ่มโดยไม่จำเป็น

**ข้อเสนอ** เพิ่มใน `REQUEST_DETAIL_INCLUDE` และในแถวของ `#4`
```ts
requester: { select: { id: true, displayName: true } },
receiver:  { select: { id: true, displayName: true } },
assignee:  { select: { id: true, displayName: true } },
```
เป็น select ตื้น ๆ บน relation ที่มี FK อยู่แล้ว ไม่กระทบ query plan อย่างมีนัยสำคัญ

---

## G-07 ไม่มี webhook {#g-07}

> ### ✅ ปิดแล้ว 20 ต.ค. 2569 — เลือกทาง "ถูกทางกว่า"
> ผู้ดูแลตั้งปลายทางในหน้า **ผู้ดูแล → Webhook** (`/admin/webhooks`, `admin.integration.manage`)
> ทุก domain event ใน `event-catalog.ts` ถูกเขียนลงตาราง outbox `webhook_deliveries` แล้ว worker ใน core-service
> ส่งออกพร้อม HMAC (`X-Webhook-Signature`) และ retry 6 ครั้ง payload บาง มีแค่ id เอกสารอยู่ที่
> `request-management-backend/docs/openapi/external-webhook.json` และ `EXTERNAL_API_GUIDE.md` §8
> **ข้อจำกัดที่เหลือ:** ส่งแบบ at-least-once / best-effort เพราะ event เกิดหลัง commit และไม่อยู่ใน transaction เดียวกัน

**อาการ** แจ้งเตือนเชิงรุกทำไม่ได้ — บอทรู้ว่ามีคนอนุมัติต่อเมื่อผู้ใช้ถาม

**หลักฐาน** `EXTERNAL_API.md` ระบุว่ามีแต่ polling ·
มี `domain-events.service.ts` + `event-catalog.ts` (`request.submitted`, `approval.step.pending`,
`sla.warning`, `sla.breached`, …) แต่ปลายทางมีแค่ `Notification` ในฐานข้อมูล ไม่ยิงออกนอกระบบ

**ผลต่อบทสนทนา** use case ที่หายไปทั้งหมด: *"เตือนฉันเมื่อคำขอถูกอนุมัติ"* ·
*"บอกฉันเมื่อมีงานเข้าคิว"* · *"เตือนก่อนเกินกำหนด"* — SLA monitor ยิง event ทุก 60 วินาทีอยู่แล้ว แต่ไม่มีใครฟัง

**ข้อเสนอ** สองทางเลือก
- **เร็วกว่า:** `GET /external/notifications?since=<iso>` ให้ chat poll ทุก n นาที ต่อยอดจาก `Notification` ที่มีอยู่
- **ถูกทางกว่า:** webhook subscription (`POST /external/webhooks` + HMAC signature + retry with backoff) —
  งานใหญ่กว่ามาก ต้องคิดเรื่อง delivery guarantee และ replay

**ข้อควรระวัง** ถ้าเลือก polling ต้องอย่าให้กลายเป็น N คน × ทุกนาที — ยิงรวมทีเดียวต่อรอบ

---

## G-08 `X-Acting-User` ตรึงเป็นคนเดียว 🔴 {#g-08}

**อาการ** บอททำงาน **ในนามคนเดียวเสมอ** ไม่ว่าใครจะเป็นคนพิมพ์ในห้องแชท

**หลักฐาน** `docs/AIYARA_SYSTEM_PROMPT_V2.md:31`
> `X-Acting-User` | `taksapongk@osd.co.th`

และบรรทัดถัดมา
> "ค่าตั้งต้นของการติดตั้งชุดนี้ ไม่ใช่ตัวอย่าง — วันที่ platform มี login จริง
> ให้แทนด้วยอีเมลของคนที่กำลังคุยอยู่"

**ผลต่อบทสนทนา** นี่คือ **gap ที่ใหญ่ที่สุด** และทำให้ gap อื่นแทบไม่มีความหมาย

- ทุกคำขอที่เปิดผ่านแชทมีชื่อคนเดียวกันเป็นผู้ขอ
- timeline และ audit log บันทึกคนผิด — **ทำลายหลักฐานที่ระบบสร้างขึ้นมาเพื่อการนี้โดยเฉพาะ**
- คิว "งานของฉัน" เป็นของคนนั้นเสมอ ไม่ใช่ของคนที่ถาม
- คนที่ไม่มีสิทธิ์ทำอะไรได้ผ่านสิทธิ์ของคนนั้น — **เป็นการยกระดับสิทธิ์โดยปริยาย**

สถาปัตยกรรมฝั่ง backend **พร้อมอยู่แล้ว** — `ActingUserGuard` สลับตัวตนให้ถูกต้องทุกครั้ง
สิ่งที่ขาดอยู่ที่ **ชั้น chat platform** ล้วน ๆ

**ข้อเสนอ**
1. ชั้น chat ต้องรู้ว่าใครกำลังพิมพ์ (LINE userId / Slack member id / MS Teams AAD id)
2. ตารางผูก `<chat platform id> ↔ <email ในระบบ>` — ผูกครั้งแรกด้วยการยืนยันตัวตน ไม่ใช่ให้ผู้ใช้พิมพ์อีเมลเอง
3. ยิง API ด้วยอีเมลที่ผูกไว้ **ไม่ใช่ค่าใน prompt**
4. คงกติกา "ห้ามเปลี่ยน `X-Acting-User` กลางบทสนทนาแม้ผู้ใช้จะขอ" ไว้เหมือนเดิม
5. ถอดอีเมลจริงออกจากไฟล์ prompt

**ก่อนทำข้อนี้เสร็จ ไม่ควรเปิดใช้กับผู้ใช้จริงหลายคน**

---

## G-09 `create_child` อยู่ใน enum แต่ 400 เสมอ {#g-09}

> ### ✅ ปิดแล้ว — ถอดออกจากผิว external แล้วรายงานเป็นข้อเท็จจริงแทน
> `PERFORMABLE_ACTIONS` กรองออกจาก enum ของ path param (เหลือ 14 action) ·
> `actionsFor()` ไม่คืนใน `actions[]` แล้ว แต่เพิ่ม **`can_create_child: boolean`** ·
> `list()` กรองออกจาก `available_actions` ของทุกแถวด้วย
> **ไม่แตะ `ACTIONS`** — เว็บยังใช้ `create_child` ใน `available_actions` เพื่อโชว์ปุ่ม
> "เพิ่มคำขอย่อย" · handler ที่ throw ยังอยู่เผื่อ client เก่ายิงมา

**อาการ** `#6` อาจคืน `create_child` และ enum ของ `{action}` ก็มีค่านี้ แต่ยิงแล้วได้
`VALIDATION_FAILED` ทุกครั้ง

**หลักฐาน** `external.service.ts:301-313` — `case 'create_child':` throw ทันที
พร้อมคอมเมนต์ว่าจงใจปฏิเสธ เพราะคำขอลูกคือคำขอใหม่ที่มี type/form/ผู้รับของตัวเอง
การรับเส้นทางสร้างที่สองที่บางกว่าคือวิธีที่ทั้งสองเส้นจะเพี้ยนจากกัน
`external.controller.ts` derive enum จาก `ACTIONS.map(spec => spec.action)` จึงติดมาด้วย
และเขียนเตือนไว้แล้วใน `@ApiParam` ว่า *"`create_child` อยู่ในรายการแต่ยิงแล้วได้ 400 เสมอ"*

**ผลต่อบทสนทนา** บอทที่เชื่อ enum จะเสนอปุ่มที่กดแล้วพัง — ตรงกับที่ `available-actions.ts` เตือนไว้เองว่า
*"รายการที่เสนอ action ที่ handler จะปฏิเสธ แย่กว่าไม่เสนออะไรเลย"*

**ข้อเสนอ** สองทางที่ทำได้
- **ถูกที่สุด:** กรอง `create_child` ออกจาก `PERFORMABLE_ACTIONS` (enum ของ path param) และจาก
  `actionsFor()` แล้วเพิ่มฟิลด์ `can_create_child: true` ใน `ExternalActionsDto` แทน
- หรือให้ `create_child` ทำงานจริงโดย proxy ไปหา `createAndSubmit` พร้อม `parent_request_id`
  — แต่ขัดกับเหตุผลที่เขียนไว้ในโค้ด

---

## G-10 ไม่มี tool schema แบบ machine-readable {#g-10}

> ### ✅ ปิดแล้ว — `yarn tools`
> `scripts/generate-tools.ts` อ่าน `docs/openapi/external-request.json` แล้วเขียน
> `docs/openapi/external-tools.json` — **10 tool** พร้อม `input_schema` เป็น JSON Schema จริง
> resolve `$ref` ให้ในตัว (โมเดลตามพอยน์เตอร์ไม่ได้) · ตัด header ออก
> (โมเดลที่ถูกขอให้กรอก `Authorization` คือโมเดลที่กำลังแต่ง token) ·
> ชื่อ derive จาก path (`get_requests_summary`) ไม่ใช่ `operationId` ของ Nest
> (`ExternalController_summary` บอกแค่ชื่อคลาสที่บังเอิญเป็นเจ้าของ handler)

**อาการ** "เครื่องมือ" ของ Aiyara เป็น **ตารางร้อยแก้ว 8 แถวใน system prompt**
ไม่มี function-calling schema ให้ LLM ใช้

**หลักฐาน** grep หา `tools` / `function_call` / `parameters` แบบ JSON schema ทั้ง repo — ไม่มี
`AIYARA_SYSTEM_PROMPT.md` §3 และ `V2` §3 เป็นตาราง markdown
สิ่งที่ใกล้เคียงที่สุดคือ `request-management-backend/docs/openapi/external-api.json`

**ผลต่อบทสนทนา** โมเดลต้องประกอบ HTTP call จากคำอธิบายภาษาคน — ซึ่งเป็นสาเหตุตรง ๆ ที่ v1 ล้ม
(บันทึกไว้เองในหัวไฟล์ v2: *"v1 ไม่เคยบอกปลายทางที่จะยิง ⇒ บอทเรียกอะไรไม่ได้เลย จึงเดาคำตอบ"*)
v2 แก้ด้วยการเขียน endpoint ลง prompt ซึ่งดีขึ้น แต่ยังเป็น**คำอธิบาย ไม่ใช่ contract**

**ข้อเสนอ** generate tool definitions จาก `external-request.json` เป็นขั้นตอนใน `yarn openapi`
8 endpoint → 8 tool ที่มี `parameters` เป็น JSON Schema จริง เพิ่ม script เดียว ได้ผลทันที
และแก้ต้นตอของ hallucination ได้ตรงจุดกว่าการเขียนกติกาในภาษาคนเพิ่ม

---

## G-11 role cache ผูกกับ login เว็บครั้งล่าสุด {#g-11}

> ### ✅ ปิดแล้ว — backfill ครั้งเดียวใน `resolveByEmail`
> เมื่อ `user.keycloakRoles` ว่าง `PrincipalService` จะอ่าน realm role จาก Keycloak
> (`findUserByUsername` → `listUserRoles`) แล้ว **persist ลงคอลัมน์เดิม**
> จึงเสียหนึ่ง round trip ต่อชีวิตคนหนึ่ง ไม่ใช่ต่อการหมดอายุ cache
> **ล้มแบบเงียบโดยเจตนา** — Keycloak ล่มแล้ว External API ต้องไม่ล่มตาม
> ตกกลับไปได้ `[]` เหมือนเดิม แล้วลองใหม่ครั้งหน้า

**อาการ** คนที่ไม่เคยเข้าเว็บเลย → ไม่มี role → Aiyara ทำงานแทนเขาแทบไม่ได้

**หลักฐาน** `EXTERNAL_API.md` §1 *"role ของผู้ใช้อ่านจากค่าที่ cache ไว้ตอนคนนั้นเข้าสู่ระบบครั้งล่าสุด
ถ้าเพิ่ง grant role ใน Keycloak ให้ใครสักคน คนนั้นต้อง login ผ่านหน้าเว็บหนึ่งครั้งก่อน API ตัวนี้จึงจะเห็น role ใหม่"*
`User.keycloakRoles String[]` เขียนตอน JIT provision ใน `auth.controller.ts` callback

**ผลต่อบทสนทนา** ขัดกับเป้าหมายของ chat โดยตรง — จุดขายคือ *"ไม่ต้องเข้าเว็บ"*
แต่ต้องเข้าเว็บก่อนหนึ่งครั้งถึงจะใช้แชทได้

**ข้อเสนอ** ให้ `resolve-by-email` sync role จาก Keycloak Admin API เมื่อพบว่า `firstLoginAt` เป็น null
(หรือ `keycloakRoles` ว่าง) — user-service มี `keycloak-admin` module อยู่แล้ว
ระวัง: จะเพิ่ม latency ให้ทุก request ของคนใหม่ ควรทำครั้งเดียวแล้ว persist

---

## G-12 `supervisorUserId` ว่างทั้งระบบ 🔴 {#g-12}

**อาการ** บันไดอนุมัติแบบ `{ type: 'supervisor', up: N }` **resolve ไม่ได้เลย**

**หลักฐาน** `docs/architecture/request-raw/REQUEST_RAW_NOT_MEARGE.md` ข้อ #5 — *"`User.supervisorUserId` ว่างทั้งหมด
→ ทุกคนอยู่ในคิว `รอจัดสังกัด`"* tier-1 approver หาไม่เจอสำหรับผู้ใช้ทั้ง 73 คน
`ApprovalMatrix.levels` รองรับ `{type:'supervisor', up}` แต่ไม่มีข้อมูลป้อน

**ผลต่อบทสนทนา** ไม่ใช่ปัญหาของ chat โดยตรง แต่ทำให้ **flow ที่มีการอนุมัติเดินไม่ครบ loop**
คำขอที่ complete แล้วจะค้างที่ `pending_approval` โดยไม่มีใครตัดสินได้
ทดสอบ chat ครบ loop จริงจึงทำได้เฉพาะ type ที่ไม่มี matrix (Pattern C)

**ข้อเสนอ** เป็นงานข้อมูล ไม่ใช่งานโค้ด
- นำเข้าสายบังคับบัญชา หรือ
- ใช้ `{type:'org', orgUnitIds}` แทน ซึ่งอาศัย `OrgUnit.managerUserId` ที่มีข้อมูลแล้ว

---

## G-13 ไม่มี draft ผ่าน External API {#g-13}

**อาการ** `POST /external/requests` create+submit ในครั้งเดียวโดยเจตนา
ถ้าล้มระหว่าง create กับ submit จะเหลือ draft ที่ **บอทมองไม่เห็นและตามเก็บไม่ได้**

**หลักฐาน** `external.service.ts:createAndSubmit()` เรียก `create` แล้ว `submit` — ไม่ใช่ transaction เดียว
(submit ต้องข้าม service boundary ไป resolve approval chain จึง join transaction ไม่ได้)
คอมเมนต์ระบุว่าเป็นการออกแบบที่รู้ตัว: *"ล้มระหว่างสองขั้นเหลือ draft ที่คนเดิมเห็นและทำต่อได้ —
มองเห็นและกู้ได้ ดีกว่าออกเลขทิ้งไว้เปล่า ๆ"*
แต่ `EXTERNAL_VIEWS` ไม่มี view ไหนที่คืน draft ได้ตรง ๆ (ต้องใส่ `status=draft` เพิ่มเอง)

**ผลต่อบทสนทนา** ผู้ใช้เห็นว่าล้ม แล้วสั่งใหม่ → ได้ draft ค้างหนึ่งใบ + คำขอจริงหนึ่งใบ
draft ค้างนั้นไม่มีเลขที่ ไม่มีใครไปเก็บ

**ข้อเสนอ** เบา ๆ พอ — ให้บอทเรียก `#4` ด้วย `view=created&status=draft` ตอนเริ่มบทสนทนาการเปิดคำขอ
ถ้าเจอ draft ค้างของ type เดียวกัน ให้ถามผู้ใช้ว่าจะทำต่อหรือทิ้ง
(ทิ้งต้องใช้ `cancel` — `draft` ยกเลิกได้ตาม `statusesLeadingTo('cancelled')`)

---

## G-14 รูปแบบเลขที่คำขอในเอกสารขัดกันเอง {#g-14}

**อาการ** เอกสารสองไฟล์เขียนรูปแบบเลขที่คนละแบบ

| ที่มา | ตัวอย่าง |
|---|---|
| `EXTERNAL_API.md` §2, `external-response.dto.ts` | `REQ-OSD-PS01-26090003` |
| `SYSTEM_FLOW.md` §2.2 | `OSD-PC-01-202608-0001` |

**หลักฐาน / คำตัดสิน** `DocNumberConfig.pattern` ใน `schema.prisma` ตั้งค่าเริ่มต้นเป็น
`REQ-{PREFIX}-{TYPE}-{YYMM}{SEQ}` → **แบบแรกถูก**
`{PREFIX}` มาจาก `Company.docPrefix` (`OSD`) · `{TYPE}` จาก `typeCode` · `{YYMM}` ปี พ.ศ. 2 หลัก + เดือน ·
`{SEQ}` จาก `DocNumberCounter.lastSeq` ตาม `seqPadding`

**ข้อเสนอ** แก้ `SYSTEM_FLOW.md` §2.2 ให้ตรงกับ pattern จริง
เอกสารชุดนี้ใช้แบบแรกทุกที่ · ค่า `pattern` ตั้งค่าได้ต่อบริษัท ตัวอย่างจึงควรอ้างว่ามาจาก config ไม่ใช่ค่าตายตัว

---

## G-15 โมดูล CRM ไม่มีใน External API เลย {#g-15}

**อาการ** v1.3 เพิ่มทะเบียนลูกค้า · Lead · ดีล · หน้า 360° เข้าหน้าเว็บครบ
แต่แชตแตะไม่ได้สักอย่าง คำถามอย่าง *"ลูกค้ารายนี้เป็นใคร"* · *"ดีลนี้ถึงขั้นไหนแล้ว"*
ตอบไม่ได้ ทั้งที่คนถามเห็นข้อมูลนั้นบนเว็บอยู่ตรงหน้า

**หลักฐาน** `crm.module.ts` ลงทะเบียน `customers.controller.ts` ·
`sales.controllers.ts` · `crm-admin.controller.ts` ไว้ใต้ `/api/v1/` ทั้งหมด ·
`external.controller.ts` มี `@Get`/`@Post` รวม **10 ตัว ไม่มีตัวไหนขึ้นต้นด้วย `crm`
หรือ `customers` เลย** · permission ที่ v1.3 เพิ่มมา 10 ตัว (`crm.*` 9 ตัว +
`admin.crm.manage`) ไม่มีตัวไหนอยู่ใน scope ของ service account

**ผลต่อบทสนทนา** ถ้าไม่บอกบอทไว้ล่วงหน้า มันจะทำสิ่งที่ v1 เคยทำ — **แต่งคำตอบ**
เพราะผู้ใช้ถามด้วยน้ำเสียงที่ฟังดูเหมือนอยู่ในระบบเดียวกัน

**ข้อเสนอ** ยังไม่เปิด (ตัดสิน 10 ก.ย. 2569) ปิดช่องด้วยเอกสารก่อน:
`AIYARA_SYSTEM_PROMPT_V3.md` §11 แถวแรกสั่งให้ปฏิเสธตรง ๆ และชี้ไปหน้าเว็บ
วันที่จะเปิดจริง ให้เริ่มจาก **อ่านอย่างเดียว** — `GET external/customers`
และ `GET external/customers/{ref}` — เพราะเป็นสิ่งที่คำถามส่วนใหญ่ต้องการ
และไม่แตะกฎ dedup/KYC ที่ยากกว่ามาก

---

## G-16 `ref_type`/`ref_id` กรองไม่ได้ — ถูกตัดทิ้งเงียบ ๆ {#g-16}

**อาการ** *"ลูกค้ารายนี้มีคำขออะไรบ้าง"* — หน้าเว็บ 360° ตอบได้ แชตตอบไม่ได้
และถ้าบอทลองส่งไป **จะไม่มีอะไรเตือนเลย**

**หลักฐาน** `ListRequestsQueryDto` (เว็บ) ประกาศ `ref_type?` และ `ref_id?` ·
`requests.service.ts` แปลเป็น `narrowing.push({ refType: ... })` ·
`ExternalListRequestsDto` **ไม่ประกาศทั้งคู่** ·
`services/core-service/src/main.ts:16` `new ValidationPipe({ whitelist: true })`
→ ฟิลด์ที่ไม่ประกาศถูกตัดทิ้งเงียบ ๆ **ตอบ 200 พร้อมรายการที่ไม่ได้กรอง**

นี่คือรูปแบบเดียวกับ G-05 เป๊ะ ๆ ซึ่งตอนนั้นสรุปไว้แล้วว่า *อันตรายกว่า 400*

**ผลต่อบทสนทนา** ร้ายแรงกว่าตอบว่าทำไม่ได้ — บอทจะรายงานคำขอ **ของลูกค้ารายอื่น**
ว่าเป็นของรายที่ผู้ใช้ถาม โดยดูน่าเชื่อถือทุกประการ

**ข้อเสนอ** สามบรรทัดใน `ExternalListRequestsDto` แบบเดียวกับที่ปิด G-05
```ts
@ApiPropertyOptional({ description: 'กรองตามเอนทิตีต้นทาง เช่น customer' })
@IsOptional() @IsString()
ref_type?: string;   // และ ref_id คู่กัน
```
`external.service.ts:list()` ส่ง query ต่อด้วย spread อยู่แล้ว ไม่ต้องแก้ service
`ExternalSummaryDto` สืบทอดจาก DTO ตัวเดียวกันจึงได้ไปด้วย
**ระหว่างที่ยังไม่ทำ** V3 §11 สั่งไว้ว่า **ห้ามส่ง** ไม่ใช่แค่ "ยังไม่รองรับ"

---

## G-17 `batch-decide` ไม่เปิดใน external {#g-17}

**อาการ** ผู้อนุมัติที่มี 20 ใบรออยู่ ต้องเดิน `#5 → #6 → #7` ทีละใบ
= 60 คำสั่งสำหรับงานที่หน้าเว็บออกแบบให้จบในครั้งเดียว

**หลักฐาน** `POST /api/v1/approvals/batch-decide` มีใน `core-service.json` ·
`approvals.service.ts` ทำเป็น **หนึ่ง transaction ต่อหนึ่งใบ** โดยเจตนา
(ใบที่ 20 ซ้ำต้องไม่ทำให้ 19 ใบแรกเสีย) · `external.controller.ts` ไม่มี route นี้ ·
บันทึกไว้แล้วที่ `01-use-cases.md` UC-A03 และ `04-chat-workflow.md` §4.2

**ผลต่อบทสนทนา** ทำได้อยู่ แต่ยาวจนผู้ใช้เลิกกลางคัน แล้วเหลือใบที่ตัดสินไปครึ่งเดียว

**ข้อเสนอ** ยังไม่เปิด (ตัดสิน 10 ก.ย. 2569) ถ้าเปิดวันหลัง สิ่งที่ต้องระวังคือ
**การยืนยัน** — V3 §9.4 บังคับให้ทวนก่อนทุก action ที่เปลี่ยนสถานะ
การอนุมัติ 20 ใบด้วยคำยืนยันเดียวขัดกับข้อนั้น ต้องออกแบบการทวนแบบสรุปรายการก่อน
ไม่ใช่ยกมาทั้ง endpoint

---

## G-18 `delegations` ไม่เปิดใน external {#g-18}

**อาการ** *"พรุ่งนี้ผมลา ให้ `<ชื่อ>` อนุมัติแทน"* เป็นประโยคที่คนพูดกับแชตเป็นธรรมชาติที่สุด
ประโยคหนึ่ง แต่ตั้งไม่ได้ · V2 ไม่ได้บอกไว้ด้วยซ้ำว่าทำไม่ได้ บอทจึงมีสิทธิ์รับปาก

**หลักฐาน** `GET`/`POST`/`DELETE /api/v1/approvals/delegations` มีใน `core-service.json` ·
`approval-chain.ts` resolve delegation **ตอนตัดสิน ไม่ใช่ตอนยื่น** (`03-user-matrix.md` §3.3)
จึงมีผลกับงานที่ค้างอยู่แล้วทันที · `external.controller.ts` ไม่มี route นี้ ·
บันทึกไว้ที่ `01-use-cases.md` UC-A04 (APV-03)

**ผลต่อบทสนทนา** สองชั้น — ตั้งไม่ได้ **และ** ถ้าบอทไม่รู้ว่าตั้งไม่ได้ มันจะตอบว่า
"จัดให้แล้วครับ" ซึ่งเป็นความเสียหายที่คนจะรู้ตัวก็ต่อเมื่องานค้างจริง

**ข้อเสนอ** ยังไม่เปิด (ตัดสิน 10 ก.ย. 2569) — V3 §11 บอกให้ปฏิเสธและชี้หน้าเว็บ
พร้อมย้ำว่า **การมอบอำนาจที่ตั้งไว้แล้วยังมีผลตามปกติ** เพราะบอทเห็นแค่ผลของมัน
(ใบโผล่ใน `view=awaiting` ของผู้รับมอบ) ไม่ได้เห็นตัวการตั้งค่า

---

## 6.1 ลำดับที่แนะนำให้ทำ

```mermaid
graph LR
  P0["ก่อนใช้จริง"] --> G08["G-08 ผูกตัวตนผู้ใช้"]
  P0 --> G12["G-12 นำเข้าสายบังคับบัญชา"]
  G08 --> P1["รอบถัดไป"]
  G12 --> P1
  P1 --> G01["G-01 form_fields + validate"]
  P1 --> G03["G-03 directory endpoint"]
  P1 --> Q["G-02 · G-05 · G-06 · G-09<br/>(4 ข้อเล็ก ทำรวดเดียวได้)"]
  Q --> P2["ขยายผล"]
  G01 --> P2
  G03 --> P2
  P2 --> G04["G-04 แนบไฟล์ (ต้องปิด open question G ก่อน)"]
  P2 --> G07["G-07 webhook / notification polling"]
  P2 --> G10["G-10 generate tool schema"]
  P2 --> G11["G-11 sync role โดยไม่ต้อง login เว็บ"]
```

**G-13 และ G-14 ทำเมื่อไรก็ได้** — G-13 แก้ที่ชั้น chat ล้วน ๆ · G-14 เป็นการแก้เอกสาร

---

## 6.2 ข้อจำกัดของเอกสารนี้

- เป็นภาพ ณ **9 ก.ย. 2569** ไม่มีกลไก auto-sync กับโค้ด
  ต่างจาก `yarn spec:check` ที่ตรวจ spec ต้นฉบับได้จริงและ CI จับได้เมื่อ stale
  ถ้าต้องการ checker แบบเดียวกันสำหรับเอกสารชุดนี้ ต้องเป็นงานแยก
- **`on_hold` · `closed` · การอนุมัติหลังทำงาน ยังรอ PO เซ็น** (ดู [02-dataflow.md §2.4](02-dataflow.md))
  เอกสารเขียนตามโค้ดที่รันจริง ไม่ใช่ตาม spec §7.1 — ถ้า PO ไม่เซ็น ส่วนนั้นต้องแก้ตาม
- gap ที่ระบุว่า "ไม่มี" หมายถึงไม่มีใน `/api/v1/external/*`
  บางอย่างมีอยู่ในเว็บแล้ว (เช่น `overdue`, `view=awaiting`, batch approve, delegation, attachment)
  — ช่องว่างคือช่องว่างของ **External API** ไม่ใช่ของทั้งระบบ

**กลับไป:** [README.md](README.md)
