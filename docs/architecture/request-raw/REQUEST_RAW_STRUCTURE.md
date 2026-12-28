# โครงสร้างไฟล์ต้นทาง — BSD Request Log 2569 v1.6

เอกสารนี้อธิบายไฟล์ `source/BSD_Request_Log_2569_v1.6.xlsx` ทีละชีต และระบุว่าทุก
คอลัมน์ลงที่ฟิลด์ไหนของระบบนี้ ใช้เป็นสเปคของสคริปต์ import

ข้อมูลทั้งหมดในเอกสารนี้ได้จากการ parse ไฟล์จริงด้วย
`request-management-backend/scripts/extract-request-log.py` ไม่ใช่การอ่านด้วยตา
รันสคริปต์แล้วตัวเลขทุกตัวข้างล่างต้องตรงกับที่พิมพ์ออกมา

```
python3 request-management-backend/scripts/extract-request-log.py
```

ผลลัพธ์เป็น JSON ต่อชีตใน `source/extracted/BSD_Request_Log_2569_v1.6/` ซึ่ง commit
ลง git เพื่อให้ diff บอกได้ว่าข้อมูลต้นทางเปลี่ยนอะไรระหว่างสองรอบ import — สิ่งที่
ไฟล์ `.xlsx` ทำไม่ได้

---

## 1. ไฟล์นี้คืออะไร

`00_README` เขียนไว้ว่า:

> ใช้บันทึกคำขอทุกประเภทของแต่ละแผนกในช่วงที่ Module Request Management ยังพัฒนา
> ไม่เสร็จ **ข้อมูลในไฟล์นี้จะถูก import เข้าฐานข้อมูลของระบบโดยตรงเมื่อระบบพร้อม —
> ไม่ต้องคีย์ใหม่**

จุดที่ต้องเข้าใจก่อนอ่านต่อ:

- **หนึ่งไฟล์ = หนึ่งแผนก** ตั้งชื่อ `RequestLog_<รหัสแผนก>_2569.xlsx` ไฟล์ที่มีอยู่
  ตอนนี้เป็นของแผนก **BSD** เพียงแผนกเดียว จากทั้งหมด 12 แผนก
- **คำขอถูกบันทึกในไฟล์ของแผนกผู้ขอเสมอ** ไม่ใช่ไฟล์ของแผนกที่รับงาน แผนกปลายทาง
  บันทึกการดำเนินการในไฟล์ของตัวเอง โดยอ้างเลขที่คำขอของแผนกอื่น — นี่คือเหตุผลที่
  กติกา ② และ ⑪ สั่งให้ตรวจ FK ข้ามไฟล์ **หลังรวมครบ 12 ไฟล์แล้วเท่านั้น**
- ขอบเขต: คำขอใหม่ทุกรายการนับจากวันเริ่มใช้ไฟล์ · คำขอเก่าที่ยังค้างให้บันทึกย้อนหลัง
  และทำเครื่องหมาย `ย้อนหลัง = Y` · คำขอที่ปิดจบไปแล้วไม่ต้องบันทึก

**สีของช่องในไฟล์** — เหลือง = บังคับกรอก · ขาว = กรอกเมื่อมี · เทา = สูตร ห้ามพิมพ์ทับ ·
เขียวอ่อน = ระบบเติมให้แต่แก้ทับได้

---

## 2. ชีตในไฟล์

**14 ชีต** — เดิม 13 ชีต ผู้ใช้เพิ่ม `USERNAME_MAP` เข้ามาภายหลัง

| ชีต | แถวที่มีข้อมูล | คืออะไร |
|---|---|---|
| `00_README` | 45 | วิธีใช้และกติกา |
| `01_REQUEST_LOG` | **28** คำขอ (แถว 6–33) | ทะเบียนคำขอหลัก · 1 แถว = 1 คำขอ |
| `02_ACTION_LOG` | **28** แถว (ใช้ได้ 4) | 1 แถว = 1 เหตุการณ์ที่เกิดกับคำขอ |
| `03_ITEM_LINE` | **0** | รายการย่อย เช่น รายการสินค้าใน PR |
| `04_EXTRA_FIELD` | **0** | ข้อมูลเฉพาะประเภท กรอกเป็นคู่ ชื่อ–ค่า |
| `05_ATTACHMENT_LOG` | **1** | ทะเบียนไฟล์แนบ (เก็บที่อยู่ ไม่ใช่ไฟล์) |
| `06_EXAMPLE` | 104 | ตัวอย่างอ่านอย่างเดียว — 1 เรื่องส่งต่อ 8 แผนก 10 คำขอ |
| `10_LIST_REQUEST_TYPE` | **40** ประเภท | catalog ประเภทคำขอ · Release 1 = **19** ตัว (README บอก 6 — ดูข้อบกพร่อง 11) |
| `11_LIST_DEPARTMENT` | **16** แผนก | |
| `USERNAME_MAP` | **102** รายการ | `employee_code` → `username` |
| `12_LIST_CODE` | 15 | code list 5 ชุด |
| `13_LIST_USER` | **1** แถว · **เป็นแถวตัวอย่าง** | ผู้ใช้ + สายบังคับบัญชา (แผนกกรอกเอง) — แผนกยังไม่ได้กรอก |
| `14_LIST_STAFF` | **102** คน | ทะเบียนพนักงานจากฝ่ายบุคคล |
| `20_FIELD_DICTIONARY` | 111 | ตาราง mapping สำหรับทีมพัฒนา |

> **การเพิ่มชีตทำให้ path ภายในเลื่อนทั้งหมด** — `USERNAME_MAP` เป็น `sheet10.xml`
> ทำให้ `14_LIST_STAFF` ย้ายจาก `sheet12.xml` ไป `sheet13.xml` สคริปต์ทุกตัวจึงต้อง
> resolve ชื่อชีตผ่าน `xl/workbook.xml` + rels **ห้าม hardcode `sheetN.xml`**

---

## 3. ตาราง mapping — คอลัมน์ → ฟิลด์ในระบบนี้

สี่คอลัมน์แรกคัดจาก `20_FIELD_DICTIONARY` ตามต้นฉบับ คอลัมน์สุดท้ายคือ**ปลายทางจริง
ในโปรเจกต์นี้** ซึ่งไม่ตรงกับต้นฉบับทุกช่อง เพราะ schema ของระบบนี้ต่างจาก RM-03

**หลักที่ใช้ตัดสิน:** ตาราง `requests` มีคอลัมน์น้อยกว่าที่ต้นฉบับสมมติไว้มาก
สิ่งที่ไม่มีคอลัมน์รองรับจะถูก **ประกาศเป็น property ใน `RequestType.formSchema`
ของแต่ละประเภทก่อน** แล้วค่าจึงลง `Request.formData` ตาม schema นั้น — ไม่ใช่โยน key
เข้า JSON ตามใจ ค่าที่ไม่มี property รองรับถือว่า import ไม่สำเร็จ

### 3.1 `01_REQUEST_LOG`

| คอลัมน์ | หัวตาราง | ต้นฉบับ (ตาราง.ฟิลด์) | บังคับ | **ปลายทางในโปรเจกต์นี้** |
|---|---|---|---|---|
| A | ลำดับ | — | ใช่ | ไม่ import |
| B | เลขที่คำขอ | `REQUEST.request_id` | ใช่ | `formData.source_request_id` · ใช้เป็น idempotency key · เลขจริงระบบออกเองลง `Request.requestNo` |
| C | รหัสประเภท | `REQUEST.request_type_code` | ใช่ | `Request.typeCode` + `requestTypeId` (ตัด 5 ตัวหน้า ก่อน ` · `) |
| D | ชื่อประเภทคำขอ | (derived) | ไม่ | ไม่ import — ระบบดึงจาก `RequestType.name` |
| E | แผนกเจ้าของเรื่อง | (derived) | ไม่ | ไม่ import — คือ `RequestType.receiverOrgUnitId` |
| F | รหัสพนักงานผู้ขอ | `REQUEST.requester_emp_code` | ใช่ | `Request.requesterId` ผ่าน `USERNAME_MAP` → `User.username` |
| G | ชื่อผู้ขอ | (derived) | ไม่ | ไม่ import |
| H | แผนกผู้ขอ | `REQUEST.requester_dept_code` | ใช่ | `Request.requesterOrgUnitId` |
| I | เรื่องที่ขอ | `REQUEST.subject` | ใช่ | `formData.subject` — **ตาราง `requests` ไม่มีคอลัมน์ subject** |
| J | วัตถุประสงค์ | `REQUEST.objective` | ใช่ | `formData.objective` |
| K | ความต้องการ | `REQUEST.requirement_detail` | ไม่ | `formData.requirement_detail` |
| L | ผลลัพธ์ที่คาดหวัง | `REQUEST.expected_outcome` | ใช่ | `formData.expected_outcome` |
| M | ลูกค้า / โครงการ | `REQUEST_FIELD_VALUE.customer_project` | ไม่ | `formData.customer_project` |
| N | ศูนย์ต้นทุน | `REQUEST_FIELD_VALUE.cost_center` | ไม่ | `formData.cost_center` |
| O | มูลค่า (บาท) | `REQUEST.amount` | ไม่ | `formData.amount` → **[NOT_MEARGE ข้อ 8](./REQUEST_RAW_NOT_MEARGE.md)** — APV-02 ต้องอ่านจาก JSON |
| P | ความเร่งด่วน | `REQUEST.priority` | ใช่ | `formData.priority` (enum จาก `12_LIST_CODE`) |
| Q | ช่องทางที่รับเรื่อง | `REQUEST.source_channel` | ใช่ | `formData.source_channel` (enum จาก `12_LIST_CODE`) |
| R | วันที่ส่งคำขอ | `REQUEST.submitted_at` | ใช่ | **`Request.submittedAt`** |
| S | วันที่ต้องการได้รับ | `REQUEST.needed_by_date` | ไม่ | `formData.needed_by_date` · ตั้งแต่ 28 ธ.ค. 2569 อยู่ที่ **`Request.neededByDate`** |
| T | SLA (วัน) | (derived) | ไม่ | ไม่ import — คือ `RequestType.slaHours` |
| U | วันครบกำหนด | `SLA_CLOCK.due_at` | ไม่ | **`Request.dueAt`** |
| V | สถานะปัจจุบัน | `REQUEST.status` | ใช่ | **`Request.status`** · `CLOSED` → ค่า enum `closed` ที่เพิ่มใหม่ |
| W | ขณะนี้อยู่ที่ใคร | `REQUEST.current_owner_name` | ไม่ | `formData.current_owner_name` |
| X | ผู้รับผิดชอบปลายทาง | `REQUEST.assignee_name` | ไม่ | `formData.assignee_name` |
| Y | วันที่ปิดคำขอ | `REQUEST.closed_at` | ไม่ | **`Request.completedAt`** |
| Z | จำนวนวันที่ใช้จริง | (derived) | ไม่ | ไม่ import |
| AA | สรุปผลการดำเนินการ | `REQUEST.result_summary` | ไม่ | `formData.result_summary` |
| AB | เลขที่เอกสารอ้างอิงเดิม | `REQUEST.legacy_doc_no` | ไม่ | `formData.legacy_doc_no` |
| AC | เลขที่ในระบบปลายทาง | `LINKED_RECORD.external_id` | ไม่ | **`Request.refType = 'legacy_system'` + `Request.refId`** |
| AD | คำขอต้นเรื่อง | `REQUEST.parent_request_id` | ไม่ | **ยังไม่มี → [NOT_MEARGE ข้อ 2](./REQUEST_RAW_NOT_MEARGE.md)** |
| AE | บันทึกย้อนหลัง | `REQUEST.is_backfill` | ใช่ | `formData.is_backfill` |
| AF | จำนวนรายการดำเนินการ | (derived) | ไม่ | ไม่ import |
| AG | จำนวนไฟล์แนบ | (derived) | ไม่ | ไม่ import |
| AH | หมายเหตุ | `REQUEST.remark` | ไม่ | `formData.remark` |
| AI | ผู้บันทึก | `ACTIVITY_LOG.actor_name` | ใช่ | `RequestEvent.actorId` ของเหตุการณ์ `IMPORTED` |
| AJ | วันที่บันทึก | `ACTIVITY_LOG.occurred_at` | ใช่ | `RequestEvent.createdAt` ของเหตุการณ์ `IMPORTED` |

### 3.2 `02_ACTION_LOG`

| คอลัมน์ | หัวตาราง | ต้นฉบับ | บังคับ | **ปลายทางในโปรเจกต์นี้** |
|---|---|---|---|---|
| A | ลำดับ | — | ไม่ | ไม่ import |
| B | เลขที่คำขอ | `ACTIVITY_LOG / APPROVAL_STEP.request_id` | ใช่ | `RequestEvent.requestId` (หาโดย `formData.source_request_id`) |
| C | ชั้นอนุมัติที่ | `APPROVAL_STEP.level_no` | ใช่* | `ApprovalStep.stepNo` — **ต้นทางว่างทุกแถว จึงไม่สร้าง ApprovalStep** |
| D | รหัสพนักงานผู้ดำเนินการ | `ACTIVITY_LOG.actor_emp_code` | ใช่ | `RequestEvent.actorId` ผ่าน `USERNAME_MAP` |
| E | ชื่อผู้ดำเนินการ | (derived) | ไม่ | ไม่ import |
| F | แผนกผู้ดำเนินการ | `ACTIVITY_LOG.actor_dept_code` | ใช่ | `RequestEvent.data.actor_dept_code` |
| G | ตำแหน่ง / บทบาท | `ACTIVITY_LOG.actor_role` | ไม่ | `RequestEvent.data.actor_role` |
| H | ประเภทการดำเนินการ | `ACTIVITY_LOG.action_type` | ใช่ | **`RequestEvent.type`** — คอลัมน์เป็น String จึงรับได้ครบทั้ง 11 ค่า |
| I | วันที่ดำเนินการ | `ACTIVITY_LOG.occurred_at` | ใช่* | `RequestEvent.createdAt` |
| J | ความเห็น / บันทึก | `ACTIVITY_LOG.comment` | ไม่ | `RequestEvent.data.comment` |
| K | รับมอบอำนาจจาก | `APPROVAL_STEP.delegated_from_name` | ไม่ | `RequestEvent.data.delegated_from` — ไม่สร้าง `Delegation` เพราะไม่มีช่วงเวลา |
| L | หมายเหตุ | `ACTIVITY_LOG.remark` | ไม่ | `RequestEvent.data.remark` |

### 3.3 `03_ITEM_LINE` · `04_EXTRA_FIELD` · `05_ATTACHMENT_LOG`

| ชีต | **ปลายทางในโปรเจกต์นี้** |
|---|---|
| `03_ITEM_LINE` (ทั้งชีต) | **ยังไม่มี model → [NOT_MEARGE ข้อ 1](./REQUEST_RAW_NOT_MEARGE.md)** · รอบนี้ 0 แถว จึงยังไม่บล็อก |
| `04_EXTRA_FIELD` | `formData.<field_key>` โดยต้องประกาศ property ใน `formSchema` ก่อน · รอบนี้ 0 แถว |
| `05_ATTACHMENT_LOG` (ทั้งชีต) | **ข้าม → [NOT_MEARGE ข้อ 3](./REQUEST_RAW_NOT_MEARGE.md)** · `RequestAttachment` บังคับ `mimeType`/`sizeBytes`/`storageKey` แต่ต้นทางมีแค่ URL |

### 3.4 ชีตรายชื่อคน

| ชีต · คอลัมน์ | ต้นฉบับ | **ปลายทางในโปรเจกต์นี้** |
|---|---|---|
| `USERNAME_MAP` A · B | (ไม่มีในต้นฉบับ) | `employee_code` → `User.username` และ username ของบัญชี Keycloak |
| `14_LIST_STAFF` B | `USER.employee_code` | **ไม่มีที่เก็บ → [NOT_MEARGE ข้อ 4](./REQUEST_RAW_NOT_MEARGE.md)** · ใช้เป็น key ระหว่าง import เท่านั้น |
| `14_LIST_STAFF` C | `USER.full_name` | `User.displayName` |
| `14_LIST_STAFF` E | `USER.position` | **ไม่มีคอลัมน์ → NOT_MEARGE ข้อ 4** |
| `14_LIST_STAFF` G | `USER.department_code` | `User.orgUnitId` |
| `13_LIST_USER` F | `USER.email` | `User.email` |
| `13_LIST_USER` G | `USER.approval_level` | **ไม่มีคอลัมน์ → NOT_MEARGE ข้อ 4** |
| `13_LIST_USER` H | `USER.manager_name` | `User.supervisorUserId` — **ไม่มีข้อมูลให้ import** ดูข้อบกพร่องข้อ 10 |

---

## 4. code list (`12_LIST_CODE`)

**สถานะคำขอ — 11 ค่า** (ระบบนี้มี 10 ก่อนหน้านี้ ขาด `CLOSED`)

`DRAFT` ร่าง · `SUBMITTED` ส่งแล้วรอตรวจ · `PENDING_APPROVAL` รออนุมัติ ·
`RETURNED` ตีกลับให้แก้ · `APPROVED` อนุมัติครบทุกชั้น · `IN_PROGRESS` กำลังดำเนินการ ·
`ON_HOLD` พักไว้รอปัจจัยภายนอก · `COMPLETED` เสร็จ รอปิด · `CLOSED` ปิดคำขอแล้ว ·
`REJECTED` ไม่อนุมัติ · `CANCELLED` ยกเลิกโดยผู้ขอ

**ความเร่งด่วน** `LOW` · `NORMAL` · `HIGH` · `URGENT`

**ช่องทางที่รับคำขอ** `EMAIL` · `LINE` · `PAPER` · `VERBAL` · `MEETING` ·
`SYSTEM` (ระบบเดิม D-Service / Odoo) · `FORM` (แบบฟอร์มเดิมของแผนก)

**ประเภทการดำเนินการ — 11 ค่า**

`RECEIVED` แผนกปลายทางรับเรื่อง — เริ่มนับเวลาทำงานจริง · `ASSIGNED` มอบหมายผู้รับผิดชอบ ·
`APPROVED` · `REJECTED` · `RETURNED` · `INFO_REQUESTED` ขอข้อมูลเพิ่มโดยไม่ตีกลับ ·
`PENDING` ยังไม่ตัดสินใจ · `SKIPPED` ข้ามชั้นอนุมัติ · `HANDOVER` ส่งต่อคนอื่นในแผนก ·
`ON_HOLD` · `COMPLETED`

**ใช่/ไม่ใช่** `Y` · `N`

---

## 5. รูปแบบ workflow (`10_LIST_REQUEST_TYPE` แถว 51–57)

| รูปแบบ | ชื่อ | เส้นทาง | ต้องมีในชีต 02 |
|---|---|---|---|
| **A** | อนุมัติชั้นเดียว | ผู้ขอ → หัวหน้างาน → จบ | `RECEIVED` + `APPROVED` (ชั้น 1) + `COMPLETED` |
| **B** | หลายชั้นตามวงเงิน / ความเสี่ยง | ผู้ขอ → หัวหน้า → เจ้าของกระบวนการ → ผู้บริหาร | `APPROVED` หลายชั้น ใส่เลขชั้นทุกแถว |
| **C** | ส่งตรงถึงผู้ทำ ไม่มีชั้นอนุมัติ | ผู้ขอ → แผนกปลายทางรับไปทำ → ส่งผลกลับ | `RECEIVED` + `COMPLETED` · เว้นเลขชั้น |
| **D** | งานที่มีนาฬิกาแบบ incident | จัดระดับความรุนแรง → route ตาม priority → escalate เร็ว | `RECEIVED` + `COMPLETED` · อาจมี `ON_HOLD` |

> **ทุกรูปแบบต้องมี `RECEIVED` และ `COMPLETED` เสมอ — สองแถวนี้ใช้แยก "เวลารอคิว"
> ออกจาก "เวลาทำงานจริง"** ซึ่งระบบนี้ยังทำไม่ได้ ดู
> [NOT_MEARGE ข้อ 6](./REQUEST_RAW_NOT_MEARGE.md)

ระบบนี้รองรับเฉพาะแบบ B (`standard_chain`) — ดู
[NOT_MEARGE ข้อ 7](./REQUEST_RAW_NOT_MEARGE.md)

---

## 6. กติกาการตรวจสอบก่อน import

จาก `20_FIELD_DICTIONARY` แถว 97–112 · เครื่องหมาย ✅ คือสคริปต์ import บังคับแล้ว
· ⚠️ คือต้องรอไฟล์ครบ 12 แผนก · ❌ คือยังบังคับไม่ได้

| # | กติกา | สถานะ |
|---|---|---|
| ① | `request_id` ไม่ซ้ำทั้งไฟล์ และไม่ซ้ำข้ามไฟล์แผนกอื่น | ✅ |
| ② | ทุกแถวในชีต 02–05 ต้องมี `request_id` ที่พบในชีต 01 ของไฟล์ใดไฟล์หนึ่ง | ⚠️ ตรวจได้หลังรวม 12 ไฟล์ |
| ③ | `status` ต้องเป็นค่าใน `12_LIST_CODE` เท่านั้น | ✅ |
| ④ | `status = CLOSED / REJECTED / CANCELLED` แล้ว `closed_date` ต้องไม่ว่าง | ✅ |
| ⑤ | `action_type = REJECTED / RETURNED / ON_HOLD` แล้ว `comment` ต้องไม่ว่าง | ✅ |
| ⑥ | `level_no` เรียงจาก 1 เฉพาะแถวอนุมัติ · แถว `RECEIVED`/`ASSIGNED`/`COMPLETED` เว้นว่าง | ❌ ต้นทางว่างทุกแถว |
| ⑦ | `amount` ต้องไม่ว่างสำหรับ `PC-01` · `FI-01` · `FI-03` เพราะใช้กำหนดสายอนุมัติ | ❌ ต้นทางว่างทั้ง 28 ใบ |
| ⑧ | `submitted_date` ต้องไม่เป็นอนาคต และไม่มากกว่า `closed_date` | ✅ |
| ⑨ | `contains_pii = Y` ตั้ง `retention_until` อัตโนมัติ | ❌ ระบบยังไม่มีแนวคิด retention |
| ⑩ | แถวตัวอย่าง (ฟอนต์เทาเอียง) ต้องถูกลบก่อนส่งไฟล์ | ⚠️ ตรวจจากสีไม่ได้ใน JSON |
| ⑪ | `parent_request_id` ต้องชี้ไป `request_id` ที่มีจริง | ⚠️ + ❌ ไม่มีคอลัมน์รองรับ |
| ⑫ | ห้ามเกิดวงรอบใน `parent_request_id` | ✅ ตรวจแล้ว — **พบ 2 ใบผิดกติกา** |
| ⑬ | ทุก `request_id` ต้องมีแถว `RECEIVED` อย่างน้อย 1 แถว (ยกเว้น `DRAFT`) | ⚠️ ตรวจได้หลังรวมไฟล์ |
| ⑭ | `CLOSED` ต้องมีแถว `COMPLETED` และวันที่ไม่หลังวันปิด | ⚠️ ตรวจได้หลังรวมไฟล์ |
| ⑮ | dropdown แบบ `รหัส · ชื่อ` (`01!C`, `01!X`, `02!K`) แยกด้วย ` · ` ใช้ส่วนหน้าเป็นรหัส | ✅ |

**ลำดับ import ที่ต้นฉบับแนะนำ:** `13_LIST_USER` → `01_REQUEST_LOG` →
`02_ACTION_LOG` → `03_ITEM_LINE` → `04_EXTRA_FIELD` → `05_ATTACHMENT_LOG`

---

## 7. สถิติของข้อมูลจริง

**คำขอ 28 ใบ** (แถว 6–33) ส่งระหว่าง **19–27 สิงหาคม 2026** ทั้งหมดเป็นของแผนก BSD

| มิติ | การกระจาย |
|---|---|
| สถานะ | `IN_PROGRESS` 22 · `CLOSED` 4 · `COMPLETED` 1 · `SUBMITTED` 1 |
| ความเร่งด่วน | `NORMAL` 19 · `HIGH` 9 |
| ช่องทาง | `EMAIL` 24 · `LINE` 3 · `PAPER` 1 |
| ประเภท | `CR-02` 5 · `PC-01` 4 · `CR-16` 3 · `CR-13` 3 · `BS-01` 3 · `BS-03` 2 · `LG-01` 2 · `CR-03` 2 · `EN-02` · `BS-02` · `FI-01` · `CR-12` อย่างละ 1 |
| ผู้ขอ | มีแค่ 3 คน — `EMP-094`, `EMP-099`, `EMP-178` |
| ย้อนหลัง | `Y` 8 ใบ |
| มูลค่า | **0 ใบ** |

**`02_ACTION_LOG`** 28 แถว — `APPROVED` 17 · `RECEIVED` 6 · `COMPLETED` 5 ·
**ไม่มีแถวไหนกรอกชั้นอนุมัติเลย**

**`USERNAME_MAP` เทียบกับ `14_LIST_STAFF`**

| | จำนวน |
|---|---|
| มีทั้งชื่อและ username → สร้างบัญชีได้ | **73** |
| อยู่ใน staff แต่ไม่มี username | **29** |
| มี username แต่ไม่มีแถวใน staff → ไม่รู้ชื่อ | **29** |

ผู้ทำรายการทั้ง 3 คนในข้อมูลจริงมี username ครบ — `EMP-094 → wanatpornj` ·
`EMP-099 → jakkitt` · `EMP-178 → tiandutsadeenons` จึง import คำขอ 28 ใบได้

---

## 8. ข้อบกพร่องของข้อมูลต้นทาง

ทุกข้อยืนยันด้วยการ parse ไฟล์ ไม่ใช่การคาดเดา เลขแถวคือเลขแถวจริงใน Excel

1. **ไม่มีคำขอใบไหนกรอกมูลค่าเลย** 0/28 — ผิดกติกา ⑦ สำหรับ `PC-01` 4 ใบ และ
   `FI-01` 1 ใบ ผลคือ `standard_chain` ไม่มีตัวเลขวัดกับเพดาน ทุกใบจะตกที่ชั้นอนุมัติ
   ต่ำสุด **นี่ไม่ใช่บั๊กของระบบ แต่เป็นผลของข้อมูลที่ขาด**

2. **คำขอต้นเรื่องเสียทั้ง 3 ใบที่กรอกมา** — ผิดกติกา ⑫

   | แถว | เลขที่คำขอ | ค่าในช่อง AD |
   |---|---|---|
   | 12 | `REQ-BSD-00007` | `REQ-BSD-00007` — ชี้หาตัวเอง |
   | 21 | `REQ-BSD-00016` | `REQ-BSD-00016` — ชี้หาตัวเอง |
   | 28 | `REQ-BSD-00023` | `ใส่เลขพี่เพียว` — ข้อความแทนเลขที่ |

3. **`02_ACTION_LOG` ใช้ได้จริง 4 จาก 28 แถว**
   - 20 แถวไม่มีเลขที่คำขอเลย
   - แถว 21 ใส่ `EN-02` ซึ่งเป็น **รหัสประเภทคำขอ ไม่ใช่เลขที่คำขอ**
   - แถว 17, 26, 28 ชี้ไป `REQ-BCD-00002`, `REQ-BCD-00005 ` (มีช่องว่างท้าย),
     `REQ-BCD-00014` ซึ่งอยู่ในไฟล์ของแผนก BCD ที่ยังไม่ได้ส่งมา — ถูกต้องตามกติกา ②
     แต่ resolve ไม่ได้จนกว่าไฟล์ BCD จะมาถึง

4. **ไม่มีแถวไหนกรอกชั้นอนุมัติ** ทั้งที่มี 17 แถวเป็น `APPROVED` — ผิดกติกา ⑥
   ทำให้สร้าง `ApprovalStep` จากข้อมูลนี้ไม่ได้ ลงได้แค่ `RequestEvent`

5. **13 รหัสแผนกใน `14_LIST_STAFF` ไม่มีใน `11_LIST_DEPARTMENT`** — `SSD` · `VCD` ·
   `NID` · `NWD` · `SSD/VCD` · `Executive` · `IT and Development` ·
   `Unstructured Analytics Solution` · `Managing Directror` (สะกดผิดในต้นฉบับ) ·
   `Business Consultancy` · `Office Administration` · `Insight Analyst` · `แผนก`
   ส่วนใหญ่เป็นชื่อฝ่ายแบบข้อความอิสระที่หลุดเข้ามาในช่องรหัสแผนก

6. **`14_LIST_STAFF` มีสองตารางซ้อนกันในชีตเดียว**
   - แถว 6–77 = พนักงานรหัส `EMP-*` 72 คน
   - **แถว 78 เป็นหัวตารางซ้ำ** (`รหัส` · `ชื่อ - นามสกุล` · …) ไม่ใช่ข้อมูล
   - แถว 79–108 = `Consult-*` และ `L-*` อีก 30 คน ซึ่งเกือบทั้งบล็อกไม่มี username

7. **ผู้รับผิดชอบปลายทาง 2 ใบไม่ใช่รูปแบบ `รหัส · ชื่อ`** — ผิดกติกา ⑮ ·
   แถว 6 `Tawankorn Wongprathet` · แถว 8 `Provider NT` (ตัวหลังเป็นชื่อผู้ให้บริการ
   ภายนอก ไม่ใช่พนักงาน จึงไม่มีวันหาใน `USERNAME_MAP` เจอ)

8. **แถว 6 กับ 7 เป็นคำขอซ้ำกัน** — `REQ-BSD-00001` และ `REQ-BSD-00002` มีเรื่องที่ขอ
   วัตถุประสงค์ ผู้ขอ วันที่ และลูกค้าเหมือนกันทุกช่อง ต่างกันแค่ผู้รับผิดชอบและจำนวนไฟล์แนบ

9. **`13_LIST_USER` มีแต่แถวตัวอย่าง — ไม่มีข้อมูลสายบังคับบัญชาเลย** ผิดกติกา ⑩
   ชีตนี้เป็นแหล่งเดียวของ `หัวหน้าโดยตรง` แต่มีแถวเดียวคือ `EMP-0873 · สราวุธ รุ่งเรือง`
   ซึ่ง **ไม่มีอยู่ใน `14_LIST_STAFF` และไม่มีใน `USERNAME_MAP`** และหัวหน้าที่ระบุ
   (`วิทยา สมบูรณ์`) ก็ไม่ปรากฏชื่อในทะเบียนพนักงานเช่นกัน — เป็นแถวตัวอย่างที่ต้นฉบับ
   สั่งให้ลบก่อนส่งไฟล์แต่ยังไม่ได้ลบ

   ผลกระทบตรง ๆ: **`User.supervisorUserId` จะว่างทั้ง 73 คนที่ import** ซึ่งแปลว่า
   ทุกคนเข้าคิว `รอจัดสังกัด` และ **สายอนุมัติชั้นที่ 1 (§8.1 หัวหน้าทีมของผู้ยื่น)
   หาผู้อนุมัติไม่เจอ** ต้องขอผังสายบังคับบัญชาจากฝ่ายบุคคลเพิ่ม

10. **`USERNAME_MAP` มี employee_code ที่ไม่ถูกรูปแบบ** — `-`, `888`, `Consult-005`,
   `M-008` โดยสองตัวแรกไม่มีทางจับคู่กับแถวใดใน `14_LIST_STAFF` ได้

11. **`00_README` กับคอลัมน์ `Release` ไม่ตรงกัน** — README แถว 46–48 บอกว่า
    Release 1 มี **6 ประเภท** (`PC-01` · `FI-01` · `HR-01` · `PR-01` · `EN-03` ·
    `LG-02`) แต่คอลัมน์ `Release` มาร์ก `R1` ไว้ **19 ประเภท** โดยอีก 13 ตัวคือ
    `CR-01`–`CR-13` ซึ่งทุกตัวมีหมายเหตุ `ใหม่ · CRM ขอเพิ่ม` — น่าจะเพิ่มหลัง README
    ถูกเขียน สคริปต์ import จึงเชื่อคอลัมน์ ดู
    [NOT_MEARGE ข้อ 9](./REQUEST_RAW_NOT_MEARGE.md)

---

## 9. เอกสารที่เกี่ยวข้อง

- [`REQUEST_RAW_NOT_MEARGE.md`](./REQUEST_RAW_NOT_MEARGE.md) — สิ่งที่ต้นทางมี
  แต่ระบบยังรองรับไม่ได้ พร้อมข้อเสนอสำหรับรอบถัดไป
- `request-management-backend/docs/spec/ctd-foundation-spec.md` — สเปคของระบบ
- `request-management-backend/docs/architecture/data-model.md` — โครงสร้างข้อมูลของระบบ
