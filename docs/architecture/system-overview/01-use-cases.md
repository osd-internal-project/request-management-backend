# 1. Use Case ของระบบ

> ทุก use case ในเอกสารนี้อ้างจาก controller / service ที่มีอยู่จริงในโค้ด ณ 9 ก.ย. 2569
> คอลัมน์ **Chat** บอกว่า Aiyara ทำ use case นั้นผ่าน External API ได้หรือยัง
> ✅ ทำได้ · ⚠️ ทำได้แต่มีข้อจำกัด · ❌ ยังทำไม่ได้ (ดู [06-gap-analysis.md](06-gap-analysis.md))

---

## 1.1 Actor

| Actor | คือใคร | ที่มาในระบบ |
|---|---|---|
| **requester** (ผู้ขอ) | คนเปิดคำขอ | `Request.requesterId` |
| **receiver** (ผู้รับเรื่อง) | คนที่ถูกระบุชื่อให้รับใบนี้ — คนเดียวเท่านั้นที่กด `receive` ได้ | `Request.receiverUserId` |
| **carrier** (ผู้ถืองาน) | receiver หรือ assignee — คนที่กำลังทำงานใบนี้ | `receiverUserId` หรือ `assigneeUserId` |
| **decider** (ผู้อนุมัติ) | candidate ของ approval step ที่ pending อยู่ตอนนี้ | `ApprovalStep.candidateUserIds` / `approverUserId` |
| **lead** (หัวหน้าทีม) | คนที่เป็น `managerUserId` ของ OrgUnit ที่คำขอสังกัด | `OrgUnit.managerUserId` |
| **admin** (ผู้ดูแลระบบ) | ตั้งค่าระบบ — **ไม่มีสิทธิ์อนุมัติแทนใคร** (SoD §5.4) | role `admin` |
| **auditor** (ผู้ตรวจสอบ) | อ่านอย่างเดียว ข้ามบริษัทได้ | role `auditor` |
| **integration / Aiyara** | service account ที่ถือ `integration.request.create` แล้วสวมตัวตนคนจริงผ่าน `X-Acting-User` | `Principal.isServiceAccount` + `ActingUserGuard` |

**ข้อสำคัญ:** `requester` / `receiver` / `carrier` / `decider` / `lead` **ไม่ใช่ role**
แต่เป็น *authority ต่อคำขอใบหนึ่ง ๆ* — คนเดียวกันเป็น requester ในใบหนึ่งและ decider ในอีกใบได้
ส่วน role (`employee`, `team_lead`, `receiver`, …) คือชุด permission ที่ติดตัวคน
ทั้งสองต้องผ่านพร้อมกัน: `hasAuthority()` + `PolicyGuard`

---

## 1.2 กลุ่ม UC-R — วงจรคำขอ (Request lifecycle)

### UC-R01 เปิดและยื่นคำขอ

| | |
|---|---|
| Actor | requester |
| Trigger | ต้องการให้ทีมอื่นทำงานให้ |
| Precondition | มี permission `request.create` · request type นั้น `active` และเปิดให้ org unit ของผู้ขอ |
| Main flow | เลือก type → ระบบคืน `formSchema` → กรอกฟอร์ม → ระบุ `receiver_user_id` → แนบเอกสารตาม `requiredDocs` → submit |
| ผลลัพธ์ | ออก `requestNo` (`DocNumberConfig.pattern`, ล็อกแถวใน `DocNumberCounter`) · เริ่ม `SlaClock` · สถานะ `submitted` หรือ `pending_approval` ถ้ามี matrix `request:<CODE>:pre` |
| Exception | `REQ_FIELD_MISSING` (required ว่าง) · `REQ_DOC_MISSING` (เอกสารบังคับไม่ครบ) · `REQ_FIELD_MISSING` ที่ `ref_id` เมื่อ type ตั้ง `refRequired: true` |
| Endpoint | `POST /requests` + `POST /requests/:id/submit` (web) · `POST /external/requests` (chat, ทำสองอย่างในครั้งเดียว) |
| หน้าจอ | `/pages/requests/new` |
| **Chat** | ⚠️ ทำได้ แต่แนบไฟล์ไม่ได้ → type ที่มี `requiredDocs` ยื่นไม่ผ่าน (G-04) และ options ของ select ต้องแปล JSON Schema เอง (G-01) |

### UC-R02 บันทึกร่าง / แก้ร่าง
Actor requester · แก้ได้เฉพาะสถานะใน `EDITABLE_STATUSES = [draft, returned]`
Endpoint `PATCH /requests/:id` · หน้าจอ `/pages/requests/new`
**Chat ❌** — External API ไม่มี endpoint สร้าง draft แยก (`POST /external/requests` create+submit ในครั้งเดียวโดยเจตนา)

### UC-R03 รับเรื่อง (receive)
Actor **receiver เท่านั้น** — scope grant ก็แทนไม่ได้ (`scopePermission: null` ใน `available-actions.ts`)
`submitted → in_progress` · ระบบตั้ง `assigneeUserId` ให้อัตโนมัติ · SLA เริ่มนับเวลาทำงานจริง (`submitted` อยู่ใน `CLOCK_PAUSED_IN`)
Endpoint `POST /requests/:id/receive` · **Chat ✅**

### UC-R04 มอบหมายงานต่อ (assign)
Actor carrier (+ scope `request.complete`) · ไม่เปลี่ยนสถานะ · ทำได้ทุกสถานะที่ยังไม่ terminal
Endpoint `POST /requests/:id/assign` body `assignee_user_id` · **Chat ⚠️** — ต้องรู้ user id แต่ไม่มี endpoint หารายชื่อคน (G-03)

### UC-R05 พักงาน / ทำต่อ (hold / resume)
Actor carrier (+ scope `request.hold`) · `in_progress ⇄ on_hold` · `hold` บังคับ `reason`
`on_hold` อยู่ใน `CLOCK_PAUSED_IN` → SLA หยุดเดิน
**หมายเหตุ:** `on_hold` เป็นส่วนขยายที่ยังรอ PO เซ็น (ไม่อยู่ใน spec §7.1) · **Chat ✅**

### UC-R06 ทำงานเสร็จ (complete)
Actor carrier · `in_progress → completed` · ต้องกรอก `receiver_form_data` ตาม `receiverFormSchema`
**แตกเป็นสองทาง** ทันทีหลัง complete:
- type มี matrix `request:<CODE>` → `pending_approval`
- ไม่มี matrix → `approved` ตรง ๆ

ห้าม complete ถ้ายังมีคำขอลูกอยู่ใน `OPEN_STATUSES` (`REQ_CHILDREN_OPEN`)
Endpoint `POST /requests/:id/complete` · **Chat ⚠️** — ต้องดึง `receiver_form_schema` มาถามเองก่อน (G-01)

### UC-R07 ตีกลับให้ผู้ขอแก้ (return)
Actor carrier_or_lead (+ scope `request.return`) · `submitted | in_progress → returned`
บังคับ `reason_code` ที่ต้องอยู่ใน `returnReasonCodes` ของ type นั้น (REQ-04) — รหัสนอกรายการถูกปฏิเสธ
SLA หยุดเดินระหว่างอยู่ที่ `returned` · **Chat ✅**

### UC-R08 แก้แล้วส่งใหม่ (resubmit)
Actor requester · `returned → submitted | pending_approval`
**ส่ง `form_data` ทั้งใบ** — ระบบแทนที่ทั้งก้อนแล้วตรวจ required ใหม่หมด ส่งเฉพาะฟิลด์ที่แก้จะได้ `REQ_FIELD_MISSING` · **Chat ✅**

### UC-R09 อนุมัติ / ไม่อนุมัติ / ส่งกลับ (approve / reject / send_back)
Actor decider · จาก `pending_approval` เท่านั้น

| action | ปลายทาง | บังคับ note |
|---|---|---|
| `approve` | `approved` (ชั้นหลังงาน) หรือ `submitted` (ชั้นก่อนงาน) | ไม่ (แต่ FE บังคับ) |
| `reject` | `rejected` (terminal) | **ใช่** |
| `send_back` | `in_progress` (ชั้นหลังงาน) หรือ `returned` (ชั้นก่อนงาน) | **ใช่** |

`ApprovalCase.subjectType` เป็นตัวบอกว่าเป็นชั้นก่อนงาน (`request:<CODE>:pre`) หรือหลังงาน (`request:<CODE>`)
ห้ามอนุมัติคำขอของตัวเอง (`approval-chain.ts`) · แก้ฟอร์มแล้ว case ถูก void (`snapshot.ts`, APV-05) · **Chat ✅**

### UC-R10 ยกเลิก (cancel)
Actor requester_or_lead (+ scope `request.cancel.any`) · บังคับ `reason`
สถานะต้นทางไม่ได้เขียนมือ แต่ derive จาก `statusesLeadingTo('cancelled')` → `draft, submitted, returned, in_progress, on_hold, pending_approval, approved`
**`completed` ยกเลิกไม่ได้** · **Chat ✅**

### UC-R11 ปิดคำขอ (close)
Actor **requester เท่านั้น** · `approved → closed` (terminal) · `note` ไม่บังคับ
`closed` เป็นส่วนขยายที่ยังรอ PO เซ็น · **Chat ✅**

### UC-R12 คอมเมนต์
Actor viewer (ใครก็ตามที่เปิดใบนี้ได้) · ไม่เปลี่ยนสถานะ · append-only · body ≤ 4000 ตัวอักษร · **Chat ✅**

### UC-R13 คำขอลูก (child request)
Actor viewer · สร้างด้วย `POST /requests` + `parent_request_id` (uuid ของใบแม่ ไม่ใช่ requestNo)
ระบบเติม `ancestorIds` ให้เอง · การมองเห็นไล่ลงตามสาย
**`create_child` อยู่ใน action enum แต่ยิงแล้ว 400 เสมอ** — เป็นข้อมูลบอกว่ามีอะไรทำได้ ไม่ใช่ endpoint · **Chat ✅** (ผ่าน `POST /external/requests`)

### UC-R14 ดูสายคำขอ (tree)
คืนใบแม่ + ใบลูกทั้งหมด · เป็น **endpoint เดียวที่คืน `displayName` ของคน** (G-06) · **Chat ✅**

### UC-R15 แนบ / ลบเอกสาร
Actor requester · เก็บ **metadata อย่างเดียว** — `storageKey = pending://<uuid>` ยังไม่มี object store (open question G)
ลบเป็น soft delete (`deletedAt`) · Endpoint `POST|DELETE /requests/:id/attachments` · **Chat ❌ (G-04)**

### UC-R16 ดูคิวงานของฉัน
4 view: `involved` (ค่าตั้งต้น) · `created` · `incoming` · `approver`
เว็บมีเพิ่ม `awaiting`, `led` และ filter `overdue` — **External API ไม่มีสองอย่างนี้** (whitelist ตัดทิ้ง, G-05)
Endpoint `GET /requests` · หน้าจอ `/pages`, `/pages/approvals` · **Chat ⚠️**

### UC-R17 ดูรายละเอียด + timeline
`GET /requests/:ref` รับได้ทั้ง uuid และ `requestNo` · `GET /requests/:id/events` คืน timeline (append-only, `RequestEvent.seq`)
ฟิลด์อ่อนไหวถูก mask ตาม `SensitiveFieldRule` (SCOPE-04) — คีย์หายไปเลย FE แสดง `••••••` · **Chat ✅**

---

## 1.3 กลุ่ม UC-A — การอนุมัติ

| id | use case | actor | endpoint | Chat |
|---|---|---|---|---|
| UC-A01 | ดู inbox งานที่รอฉันตัดสิน | decider | `GET /approvals/inbox` | ⚠️ ใช้ `GET /external/requests?view=approver` แทน |
| UC-A02 | ดูสายอนุมัติล่วงหน้าก่อนยื่น | requester | `POST /approvals/preview` | ❌ |
| UC-A03 | อนุมัติหลายใบพร้อมกัน | decider | `POST /approvals/batch-decide` | ❌ (ยังไม่มีหน้าจอด้วย) |
| UC-A04 | มอบอำนาจ (delegation, APV-03) | decider | `GET/POST/DELETE /approvals/delegations` | ❌ (ยังไม่มีหน้าจอด้วย) |
| UC-A05 | ดูประวัติการอนุมัติ | `approval.history.read` | `GET /approvals/history` | ❌ |

**Delegation resolve ตอนตัดสิน ไม่ใช่ตอนยื่น** — งานที่ค้างอยู่แล้วจึงถูก route ใหม่ได้
ประวัติเก็บทั้ง `approverUserId` (คนที่ควรตัดสิน) และ `decidedByUserId` (คนที่ตัดสินจริง)

---

## 1.4 กลุ่ม UC-S — SLA / รายงาน / แจ้งเตือน

| id | use case | รายละเอียด | Chat |
|---|---|---|---|
| UC-S01 | SLA นับเวลาทำการ | `SlaClock` + `HolidayCalendar` · coverage `H24X7` / `H8X7` / `H8X5` · เวลาทำงาน default 08:30–17:30 (`workdayStartMinute 510` – `workdayEndMinute 1050`) | ❌ |
| UC-S02 | เตือนก่อนครบ / เกินกำหนด | `sla-monitor.service.ts` กวาดทุก 60 วินาที ยิง event `sla.warning` / `sla.breached` · `escalatedAt` กันเตือนซ้ำ | ❌ ไม่มี webhook (G-07) |
| UC-S03 | รายงานคอขวด (REQ-09) | `GET /reports/request-bottleneck` · หน้าจอ `/pages/reports/bottleneck` | ❌ |
| UC-S04 | แดชบอร์ด Metabase (CD-92) | `GET /bi/menu` → signed embed URL · หน้าจอ `/pages/bi/[key]` | ❌ |
| UC-S05 | แจ้งเตือนในระบบ | in-app บังคับและใช้งานได้ · email ยัง block ที่ SMTP (open question B) ใช้ `LoggingEmailTransport` | ❌ |

---

## 1.5 กลุ่ม UC-M — ผู้ดูแลระบบ (ทั้งหมด Chat ❌ โดยเจตนา)

service account ถือได้เฉพาะ `integration.request.create` — `EXTERNAL_API.md` เขียนไว้ชัดว่า **ห้ามให้ `admin.*`**

| id | use case | endpoint | หน้าจอ |
|---|---|---|---|
| UC-M01 | จัดการประเภทคำขอ (2 ฟอร์ม, SLA, เหตุผลตีกลับ, ทีมผู้รับ, จำกัดกลุ่มที่เปิดได้) | `/admin/request-types` | `/pages/admin/request-types` |
| UC-M02 | เผยแพร่ตารางอำนาจอนุมัติ (versioned, เผยแพร่แล้วแก้ไม่ได้) | `POST /admin/approval-matrix` | `/pages/admin/approval-matrix` |
| UC-M03 | ผังทีม — CRUD กลุ่ม, ย้ายคน, ตั้งหัวหน้า, จัดสังกัดคนที่ยังไม่มีทีม | `/admin/org-units` | `/pages/admin/org` แท็บผังทีม |
| UC-M04 | Role & Permission + ดูว่าใครถือ role ไหน | `/admin/roles` | `/pages/admin/org` แท็บ Role |
| UC-M05 | Scope ข้ามสายงาน (`OrgUnitScope`) | `PUT /admin/org-units/:id/scopes` | `/pages/admin/org` แท็บ Scope |
| UC-M06 | Keycloak role mapping | `PUT /admin/keycloak-role-mappings` | `/pages/admin/org` แท็บ Mapping |
| UC-M07 | ตั้งเวลาทำการ / วันหยุด | `/admin/sla-configs`, `/admin/holiday-calendars` | `/pages/admin/sla` |
| UC-M08 | ดู audit log (SUP-04, append-only) | `GET /audit-logs` | `/pages/admin/audit` |
| UC-M09 | ตั้งค่าแดชบอร์ด BI + audience | `/admin/bi/dashboards` | `/pages/admin/bi` |
| UC-M10 | ออก / เพิกถอน API key ของ integration | `yarn apikey:issue` / `revoke` / `list` (CLI) | ไม่มีหน้าจอ |

---

## 1.6 กลุ่ม UC-U — ตัวตนและบริษัท

| id | use case | หมายเหตุ |
|---|---|---|
| UC-U01 | เข้าสู่ระบบด้วย Keycloak PKCE | ไม่มีหน้า login ของเราเอง · middleware `proxy.ts` เด้งไป `/api/auth/login` · **ไม่มีที่ใดในระบบรับ password** |
| UC-U02 | ต่ออายุ session อัตโนมัติ (AUTH-02) | idle timeout 60 นาที (ตั้งได้ด้วย `SESSION_IDLE_TIMEOUT_SECONDS`) เป็น `maxAge` ของ cookie เขียนใหม่ทุกครั้งที่ refresh; เตือน 2 นาทีก่อนหมดเวลา และนับ activity รวมทุก tab |
| UC-U03 | ออกจากระบบทุกที่ (AUTH-03) | revoke refresh token + `end_session_url` ของ Keycloak |
| UC-U04 | สลับบริษัท (AUTH-05) | backend validate ก่อน แล้วจึงเขียน cookie `active_company` |
| UC-U05 | คนที่ยังไม่ถูกจัดสังกัด | `orgUnitId = null` → `pending_org_assignment` → หน้าแรกถูกแทนด้วยประกาศ "รอผู้ดูแลจัดสังกัดทีม" |

**ผลต่อ chat:** role ของผู้ใช้อ่านจากค่าที่ cache ไว้ตอน **login เว็บครั้งล่าสุด**
คนที่ไม่เคยเข้าเว็บเลยจะไม่มี role → Aiyara ทำงานแทนเขาแทบไม่ได้ (G-11)

---

## 1.7 สรุปความครอบคลุมของ Chat

| กลุ่ม | ทั้งหมด | ✅ | ⚠️ | ❌ |
|---|---|---|---|---|
| UC-R วงจรคำขอ | 17 | 9 | 5 | 3 |
| UC-A การอนุมัติ | 5 | 0 | 1 | 4 |
| UC-S SLA/รายงาน | 5 | 0 | 0 | 5 |
| UC-M ผู้ดูแลระบบ | 10 | 0 | 0 | 10 (โดยเจตนา) |
| UC-U ตัวตน | 5 | — | — | — (ไม่ใช่ขอบเขต chat) |

**อ่านต่อ:** [02-dataflow.md](02-dataflow.md) · [03-user-matrix.md](03-user-matrix.md) · [04-chat-workflow.md](04-chat-workflow.md)
