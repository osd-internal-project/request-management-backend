# 4. Workflow พฤติกรรม User × Chat Aiyara

เอกสารนี้ตอบคำถามเดียว: **user พิมพ์อะไร → Aiyara ตอบอะไร → ยิง endpoint ไหน**
ครบทุก action ที่ทำให้เดิน requirement ได้ครบ loop

- endpoint อ้างด้วยหมายเลขเครื่องมือ **#1–#8** (ตารางเต็มที่ [05-chat-integration.md](05-chat-integration.md))
- รูปแบบการแสดงผลอ้าง §8.1–§8.5 ของ `AIYARA_SYSTEM_PROMPT_V3.md` (เดิมคือ §5.1–§5.5 ของ V2)
- สถานะ: ✅ ทำได้แล้ว · ⚠️ ทำได้แต่มีเงื่อนไข · ❌ ยังทำไม่ได้ (ดู [06-gap-analysis.md](06-gap-analysis.md))

---

## 4.0 ผังบทสนทนา

### โครงจริง — สองขั้น ไม่ใช่เมนูขนาน

`availableActions()` กรองด้วย **`status` + `authority`** เท่านั้น และ action ทั้ง 15 ตัวยิงที่
`POST /external/requests/{ref}/actions/{action}` — **ต้องมี request ref ก่อนทุกตัว**

แปลว่า `คอมเมนต์` · `เปิดคำขอลูก` · `ดูสายคำขอ` **ไม่ใช่เมนูระดับบนสุด** ต้องเปิดใบก่อนเสมอ
สิ่งที่เป็น entry point จริง (ไม่ต้องมี ref) มีแค่ **4 อย่าง**

| ขั้น | entry point | endpoint | ไหลต่อไปไหน |
|---|---|---|---|
| 0 | เปิดคำขอใหม่ | `#1` `#2` `#3` | จบที่ได้เลขที่ — **ไม่เข้าขั้น 1** |
| 0 | ดูคิวงาน | `#4` | เลือกใบ → ขั้น 1 |
| 0 | นับจำนวนงานค้าง | `#4` ×n | เลือกสถานะ → คิวงาน → ขั้น 1 |
| 0 | เปิดใบด้วยเลขที่ / uuid | `#5` | → ขั้น 1 |
| 1 | **มีใบในมือแล้ว** | `#6` | **action ทั้ง 15 ตัว + `#8` แตกจากจุดนี้จุดเดียว** |

`#6` เป็น **hub เดียวของทั้งผัง** — สามใน4 entry point ไหลมารวมกันที่นี่

### ไวยากรณ์ของ node

| ชนิด | ความหมาย | รูปแบบ |
|---|---|---|
| `usr` | สิ่งที่ **user พิมพ์** | กรอบทึบ ชมพู |
| `int` | **intent ที่ chat ตีความได้** | กรอบประ |
| `say` | **chat พูดว่าอะไร + data ที่แสดง** | กรอบทึบ เขียว |
| `api` | **endpoint ที่ยิง** | กรอบมน น้ำเงิน |

**ทุก node ชนิด `say` มีสองส่วนเสมอ** — ประโยคที่พูดจริง และรายการ field ที่แสดง
node ที่มีแต่ชื่อ action ถือว่าเขียนไม่ครบ

---

### ตารางฐาน — action ไหนโผล่ที่สถานะไหน

นี่คือคำตอบตรง ๆ ของ *"แต่ละ action อยู่ในขั้นตอนไหน"* — derive จาก `spec.from.includes(status)`
**ก่อนกรอง authority** สิ่งที่ `#6` คืนจริงยังต้องผ่าน `hasAuthority` อีกด่านหนึ่ง

| สถานะ | action ที่ `#6` มีสิทธิ์คืน | จำนวน |
|---|---|:-:|
| `draft` | `submit` · `assign` · `cancel` · `comment` · `create_child` | 5 |
| `submitted` | `receive` · `assign` · `return` · `cancel` · `comment` · `create_child` | 6 |
| `returned` | `resubmit` · `assign` · `cancel` · `comment` · `create_child` | 5 |
| `in_progress` | `assign` · `hold` · `complete` · `return` · `cancel` · `comment` · `create_child` | 7 |
| `on_hold` | `assign` · `resume` · `cancel` · `comment` · `create_child` | 5 |
| `completed` | `assign` · `comment` · `create_child` — **ยกเลิกไม่ได้** | 3 |
| `pending_approval` | `assign` · `approve` · `reject` · `send_back` · `cancel` · `comment` · `create_child` | 7 |
| `approved` | `assign` · `close` · `cancel` · `comment` · `create_child` | 5 |
| `rejected` `closed` `cancelled` | **ไม่มีเลย** — terminal | 0 |

**ที่มาของสามชุดที่ไม่ได้เขียนสถานะด้วยมือ**
- `assign` `comment` ใช้ `LIVE_STATUSES` = ทุกสถานะยกเว้น terminal (8 ตัว)
- `create_child` = ทุกสถานะยกเว้น `cancelled` `rejected` (รวม `closed`) และเฉพาะผู้ขอ ผู้รับผิดชอบ หัวหน้าทีมผู้รับ
- `cancel` ใช้ `statusesLeadingTo('cancelled')` = 7 ตัว — **`completed` ไม่อยู่ในนั้น**
  เพราะ `REQUEST_TRANSITIONS.completed = ['pending_approval', 'approved']`
- ที่เหลือเขียน `from` ตรง ๆ ในตาราง `ACTIONS`

**`completed` ยกเลิกไม่ได้ เป็นเรื่องสำคัญ** — งานทำเสร็จแล้ว จะยกเลิกทิ้งไม่ได้
ต้องเดินต่อไปให้จบที่ `approved` แล้วค่อย `cancel` หรือ `close`

---

### A1 · ผังใหญ่ — ขั้น 0 → hub → 5 บทบาท

```mermaid
flowchart LR
  ROOT(["ทำอะไรได้บ้าง"]):::usr

  ROOT --> I1[/"เปิดคำขอใหม่"/]:::int
  ROOT --> I2[/"ดูคิวงาน"/]:::int
  ROOT --> I3[/"นับงานค้าง"/]:::int
  ROOT --> I4[/"เปิดใบด้วยเลขที่"/]:::int
  ROOT --> I5[/"อย่างอื่น"/]:::int

  I1 --> S1["<b>ขั้น 0 — เปิดคำขอ</b><br/>'เปิดได้ N ประเภทครับ'<br/>แสดง: code · name · sla_hours<br/>→ ผัง A2"]:::say
  I2 --> S2["<b>ขั้น 0 — คิวงาน</b><br/>'มีงานในคิว N ใบครับ'<br/>แสดง: requestNo · typeCode · status · dueAt<br/>→ ผัง A3"]:::say
  I3 --> S3["<b>ขั้น 0 — นับจำนวน</b><br/>'งานที่ยังไม่ปิด N ใบครับ'<br/>แสดง: status → count<br/>→ ผัง A3"]:::say
  I4 --> S4["<b>ขั้น 0 → 1</b><br/>'คำขอเลขที่ X ครับ'<br/>แสดง: requestNo · status · formData · dueAt"]:::say
  I5 --> X["<b>ยังทำไม่ได้</b><br/>'เรื่องนี้ทำผ่านแชทไม่ได้ครับ<br/>รบกวนที่หน้าเว็บ'<br/>รายชื่อคน G-03 · overdue G-05 · แนบไฟล์ G-04"]:::dead

  S2 --> PICK[/"เลือกใบจากรายการ"/]:::int
  S3 --> S2
  PICK --> S4

  S4 --> HUB(["<b>#6 GET .../actions</b><br/>hub เดียวของทั้งผัง<br/>ตอบตาม status × authority"]):::api

  HUB --> R1["<b>ผู้ขอ</b><br/>submit · resubmit · cancel · close<br/>→ ผัง A6"]:::say
  HUB --> R2["<b>ผู้รับเรื่อง</b><br/>receive<br/>→ ผัง A5"]:::say
  HUB --> R3["<b>ผู้ถืองาน</b><br/>assign · hold · resume<br/>complete · return<br/>→ ผัง A5"]:::say
  HUB --> R4["<b>ผู้อนุมัติ</b><br/>approve · reject · send_back<br/>→ ผัง A6"]:::say
  HUB --> R5["<b>ผู้เกี่ยวข้อง</b><br/>comment · คำขอลูก · ดูสาย<br/>→ ผัง A7"]:::say

  classDef usr fill:#fdeaea,stroke:#c26,stroke-width:1.5px,color:#111
  classDef int fill:#fff,stroke:#888,stroke-dasharray:4 3,color:#111
  classDef say fill:#eaf6ee,stroke:#2C7A5B,color:#111
  classDef api fill:#e6ecf9,stroke:#2F4B8F,stroke-width:2px,color:#111
  classDef dead fill:#f8e6e4,stroke:#A93A33,stroke-dasharray:4 3,color:#111
```

**อ่านผังนี้อย่างไร** — เส้นทุกเส้นที่นำไปสู่ action ต้องผ่าน `#6` ก่อน
`เปิดคำขอใหม่` เป็นกิ่งเดียวที่จบในตัวเอง เพราะยังไม่มีใบให้ทำอะไรด้วย

---

### A2 · เปิดคำขอ — ตั้งแต่เลือกประเภทจนได้เลขที่

```mermaid
flowchart TD
  U1(["ขอเปิดคำขอ Pre-Sales"]):::usr --> P1["#1 GET request-types?q=pre-sales"]:::api
  P1 --> Y1["'เปิดได้ 1 ประเภทครับ'<br/>ตาราง §5.1<br/>แสดง: code · name · sla_hours · receiver_org_unit"]:::say
  Y1 -->|"รายการว่าง"| E0["'ยังไม่มีประเภทที่คุณเปิดได้ครับ'<br/>ส่วนใหญ่แปลว่ายังไม่ถูกจัดเข้าผังองค์กร<br/>→ แนะนำติดต่อผู้ดูแล · <b>ห้ามแต่งรายการ</b>"]:::dead

  Y1 --> U2(["1"]):::usr
  U2 --> P2["#2 GET request-types/PS01/form"]:::api
  P2 --> Y2["'ต้องกรอก 6 ข้อ (บังคับ 3)'<br/>ตาราง §5.2<br/>แสดงต่อฟิลด์: title · key · required<br/>· enum เป็นตัวเลือก · format · maxLength"]:::say

  Y2 --> CK{"required_docs<br/>ว่างไหม"}:::dec
  CK -->|"ไม่ว่าง"| E1["'ประเภทนี้ต้องแนบ &lt;ชื่อเอกสาร&gt;<br/>ซึ่งแนบผ่านแชทไม่ได้ครับ'<br/><b>บอกตั้งแต่ต้น อย่ารอให้ล้มตอนยื่น</b> · G-04"]:::dead
  CK -->|"ว่าง"| U3(["กรอกครบทุกข้อ"]):::usr

  U3 --> Y3["'ขอทวนก่อนส่งนะครับ'<br/>การ์ด §5.3<br/>แสดง: ทุกฟิลด์ที่กรอก + ผู้รับเรื่อง (displayName)"]:::say
  Y3 --> U4(["ยืนยัน"]):::usr
  U4 --> P3["#3 POST requests<br/>+ Idempotency-Key"]:::api
  P3 --> Y4["'เปิดคำขอเรียบร้อยครับ'<br/>การ์ด §5.4<br/>แสดง: <b>requestNo</b> · status · ทุกฟิลด์ · dueAt<br/>+ ขั้นต่อไปใครต้องทำอะไร"]:::say

  P3 -->|"422 REQ_FIELD_MISSING"| E2["'ยังขาด: &lt;ชื่อไทยจาก details[].reason&gt;'<br/><b>ถามเฉพาะที่ขาด ห้ามถามใหม่ทั้งใบ</b>"]:::dead
  E2 --> U3

  classDef usr fill:#fdeaea,stroke:#c26,stroke-width:1.5px,color:#111
  classDef say fill:#eaf6ee,stroke:#2C7A5B,color:#111
  classDef api fill:#e6ecf9,stroke:#2F4B8F,stroke-width:2px,color:#111
  classDef dead fill:#f8e6e4,stroke:#A93A33,stroke-dasharray:4 3,color:#111
  classDef dec fill:#fff,stroke:#888,color:#111
```

**node นี้แสดง field อะไร**

| node | field จาก DTO |
|---|---|
| `Y1` รายการประเภท | `ExternalTypeSummaryDto` — `code` `name` `sla_hours` `receiver_org_unit.name` `ref_required` |
| `Y2` ฟอร์ม | `ExternalTypeFormDto.form_schema` — `properties[k].title` `required[]` `enum` `format` `maxLength` `x-order` |
| `Y3` การ์ดทวน | ค่าที่ผู้ใช้ตอบ + `receiver_candidates[].displayName` |
| `Y4` การ์ดผลลัพธ์ | `ExternalRequestDto` — `requestNo` `status` `formData` `dueAt` |

---

### A3 · คิวงานและการนับจำนวน

```mermaid
flowchart TD
  U1(["ดูงานค้างของฉัน"]):::usr --> V{"อยากดูคิวไหน"}:::dec
  V -->|"ทั้งหมดที่เกี่ยวข้อง"| Q1["#4 view=involved"]:::api
  V -->|"ที่ฉันสร้าง"| Q2["#4 view=created"]:::api
  V -->|"ที่รอฉันรับเรื่อง"| Q3["#4 view=incoming"]:::api
  V -->|"ที่รอฉันอนุมัติ"| Q4["#4 view=approver"]:::api

  Q1 & Q2 & Q3 & Q4 --> Y1["'ทั้งหมด N ใบครับ'<br/>ตาราง §5.5<br/>แสดง: requestNo · typeCode · เรื่องจาก formData<br/>· status ภาษาคน · dueAt"]:::say
  Y1 -->|"total = 0"| E0["'ตอนนี้ไม่มี&lt;ชื่อคิว&gt;ครับ'<br/><b>ห้ามสร้างตารางเปล่า ห้ามแต่งแถว</b>"]:::dead
  Y1 --> PICK[/"เลือกใบ → ขั้น 1 (ผัง A4)"/]:::int

  U2(["งานค้างกี่ใบ แยกสถานะ"]):::usr --> LOOP["#4 ×8<br/>&status=submitted · in_progress<br/>· pending_approval · returned<br/>· on_hold · completed · approved · draft<br/><b>page_size=1 อ่านแค่ total</b>"]:::api
  LOOP --> Y2["'งานที่ยังไม่ปิดของคุณ N ใบ'<br/>แสดง: status ภาษาคน → count<br/>นับเฉพาะ OPEN_STATUSES 8 ตัว"]:::say
  Y2 --> PICK

  Q4 -.->|"กว้างกว่าที่คิด"| N1["<b>approver = ชื่ออยู่บนบันได</b><br/>ไม่ใช่ 'รอเราตัดสินตอนนี้'<br/>คนชั้น 3 เห็นใบที่ยังค้างชั้น 2<br/>แยกจริงต้องเรียก #6 ทีละใบ"]:::note

  classDef usr fill:#fdeaea,stroke:#c26,stroke-width:1.5px,color:#111
  classDef int fill:#fff,stroke:#888,stroke-dasharray:4 3,color:#111
  classDef say fill:#eaf6ee,stroke:#2C7A5B,color:#111
  classDef api fill:#e6ecf9,stroke:#2F4B8F,stroke-width:2px,color:#111
  classDef dead fill:#f8e6e4,stroke:#A93A33,stroke-dasharray:4 3,color:#111
  classDef dec fill:#fff,stroke:#888,color:#111
  classDef note fill:#f7eedc,stroke:#9C6B14,color:#111
```

**8 request ต่อคำถามเดียว และตัวเลขอาจไม่ตรงกันเองถ้ามีคนเปลี่ยนสถานะระหว่างที่ยิง** — G-02

---

### A4 · hub — เปิดใบแล้วทำอะไรได้บ้าง

```mermaid
flowchart TD
  U(["ขอดู REQ-OSD-PS01-26090003"]):::usr --> P5["#5 GET requests/{ref}<br/>รับได้ทั้งเลขที่และ uuid"]:::api
  P5 --> Y0["'คำขอเลขที่ X ครับ'<br/>แสดง: requestNo · status · typeCode<br/>· formData ทุกฟิลด์ · submittedAt · dueAt<br/>· comments[] · approvalCases[]"]:::say
  Y0 --> P6["<b>#6 GET requests/{ref}/actions</b><br/>ถามก่อนเสนอตัวเลือกเสมอ"]:::api

  P6 --> ST{"status<br/>เป็นอะไร"}:::dec

  ST -->|"draft"| A1["submit · assign · cancel<br/>comment · create_child"]:::say
  ST -->|"submitted"| A2["receive · assign · return<br/>cancel · comment · create_child"]:::say
  ST -->|"returned"| A3["resubmit · assign · cancel<br/>comment · create_child"]:::say
  ST -->|"in_progress"| A4["assign · hold · complete · return<br/>cancel · comment · create_child"]:::say
  ST -->|"on_hold"| A5["assign · resume · cancel<br/>comment · create_child"]:::say
  ST -->|"completed"| A6["assign · comment · create_child<br/><b>ยกเลิกไม่ได้</b>"]:::say
  ST -->|"pending_approval"| A7["assign · approve · reject · send_back<br/>cancel · comment · create_child"]:::say
  ST -->|"approved"| A8["assign · close · cancel<br/>comment · create_child"]:::say
  ST -->|"rejected · closed · cancelled"| A9["<b>ไม่มี action เลย</b><br/>'คำขอใบนี้ปิดแล้วครับ'<br/>อ่านได้อย่างเดียว"]:::dead

  A2 & A4 & A5 & A6 --> F{"hasAuthority<br/>กรองอีกด่าน"}:::dec
  A1 & A3 & A7 & A8 --> F

  F --> G1["ผู้รับเรื่อง / ผู้ถืองาน → ผัง A5"]:::say
  F --> G2["ผู้อนุมัติ / ผู้ขอ → ผัง A6"]:::say
  F --> G3["ผู้เกี่ยวข้อง → ผัง A7"]:::say

  classDef usr fill:#fdeaea,stroke:#c26,stroke-width:1.5px,color:#111
  classDef say fill:#eaf6ee,stroke:#2C7A5B,color:#111
  classDef api fill:#e6ecf9,stroke:#2F4B8F,stroke-width:2px,color:#111
  classDef dead fill:#f8e6e4,stroke:#A93A33,stroke-dasharray:4 3,color:#111
  classDef dec fill:#fff,stroke:#888,color:#111
```

**สองด่านไม่ใช่ด่านเดียว** — `status` บอกว่า action นั้น *มีอยู่* · `hasAuthority` บอกว่า *คนนี้*ทำได้
ใบที่ `submitted` มี `receive` อยู่ในตาราง แต่จะโผล่ให้เห็นเฉพาะคนที่เป็น `receiverUserId` เท่านั้น

---

### A5 · กิ่งผู้รับเรื่องและผู้ถืองาน

```mermaid
flowchart TD
  H(["#6 บอกว่าทำได้"]):::api --> C{"บทบาท"}:::dec

  C -->|"receiver · status=submitted"| RC(["รับเรื่อง"]):::usr
  RC --> RCA["#7 actions/receive  {}"]:::api
  RCA --> RCY["'รับเรื่องเรียบร้อยครับ'<br/>แสดง: status=in_progress · dueAt<br/>+ 'ขั้นต่อไป: ทำงานแล้วกดทำเสร็จ'"]:::say
  RCA -.-> RCN["<b>คนอื่นกดแทนไม่ได้เด็ดขาด</b><br/>scopePermission = null<br/>#6 จะไม่เสนอ receive ตั้งแต่แรก"]:::note

  C -->|"carrier"| W{"จะทำอะไร"}:::dec

  W -->|"มอบหมายต่อ"| AS(["มอบหมายให้คุณสมชาย"]):::usr
  AS --> ASA["#7 actions/assign<br/>{ assignee_user_id: uuid }"]:::api
  ASA --> ASY["'มอบหมายให้ &lt;ชื่อ&gt; แล้วครับ'<br/>แสดง: assigneeUserId"]:::say
  ASA -.-> ASN["<b>ต้องเป็น uuid</b> ส่งชื่อ/อีเมลไม่ได้<br/>ไม่มี endpoint ค้นคน → G-03<br/>หาได้เฉพาะจาก receiver_candidates"]:::note

  W -->|"พักงาน"| HD(["ขอพักไว้ก่อน รอ vendor"]):::usr
  HD --> HDA["#7 actions/hold<br/>{ reason }  ← บังคับ"]:::api
  HDA --> HDY["'พักงานแล้วครับ<br/>นาฬิกา SLA หยุดเดินระหว่างนี้'<br/>แสดง: status=on_hold"]:::say

  W -->|"ทำต่อ"| RS(["vendor ส่งมาแล้ว"]):::usr
  RS --> RSA["#7 actions/resume  { note? }"]:::api
  RSA --> RSY["'กลับมาดำเนินการต่อครับ'<br/>แสดง: status=in_progress · dueAt ใหม่"]:::say

  W -->|"ทำเสร็จ"| CP(["ทำเสร็จแล้ว"]):::usr
  CP --> CPF["#2 GET .../form<br/>อ่าน receiver_form_schema"]:::api
  CPF --> CPY1["'ก่อนปิดงาน ขอข้อมูลอีก N ข้อครับ'<br/>แสดง: title · key · required ของฟอร์มผู้รับ"]:::say
  CPY1 --> CPU(["กรอกฟอร์มผู้รับ"]):::usr
  CPU --> CPA["#7 actions/complete<br/>{ receiver_form_data }"]:::api
  CPA --> CPB{"status ที่คืนมา"}:::dec
  CPB -->|"pending_approval"| CPY2["'ส่งตรวจแล้วครับ รอผู้อนุมัติ'<br/>type นี้มีตารางอำนาจ"]:::say
  CPB -->|"approved"| CPY3["'งานเสร็จแล้วครับ รอผู้ขอปิดเรื่อง'<br/>type นี้ไม่มีตารางอำนาจ"]:::say

  W -->|"ตีกลับ"| RT(["ข้อมูลไม่ครบ ขอตีกลับ"]):::usr
  RT --> RTF["#2 GET .../form<br/>อ่าน return_reason_codes"]:::api
  RTF --> RTY1["'ตีกลับด้วยเหตุผลข้อไหนครับ'<br/>แสดง: code · name ของทุกเหตุผล"]:::say
  RTY1 --> RTU(["เลือกเหตุผล"]):::usr
  RTU --> RTA["#7 actions/return<br/>{ reason_code, note? }"]:::api
  RTA --> RTY2["'ตีกลับให้ผู้ขอแก้แล้วครับ<br/>SLA หยุดเดินระหว่างอยู่กับผู้ขอ'<br/>แสดง: status=returned"]:::say
  RTA -.-> RTN["<b>REQ-04</b> รหัสนอกรายการถูกปฏิเสธ<br/>รายการมีไว้ให้นับสาเหตุการตีกลับได้"]:::note

  classDef usr fill:#fdeaea,stroke:#c26,stroke-width:1.5px,color:#111
  classDef say fill:#eaf6ee,stroke:#2C7A5B,color:#111
  classDef api fill:#e6ecf9,stroke:#2F4B8F,stroke-width:2px,color:#111
  classDef dead fill:#f8e6e4,stroke:#A93A33,stroke-dasharray:4 3,color:#111
  classDef dec fill:#fff,stroke:#888,color:#111
  classDef note fill:#f7eedc,stroke:#9C6B14,color:#111
```

**`complete` แตกสองทางอัตโนมัติ ห้ามบอกผู้ใช้ก่อนอ่าน `status` ที่คืนมา**

---

### A6 · กิ่งผู้อนุมัติและผู้ขอ

```mermaid
flowchart TD
  H(["#6 บอกว่าทำได้"]):::api --> C{"บทบาท"}:::dec

  C -->|"decider · status=pending_approval"| D0["#5 อ่านสาระคำขอให้ครบ"]:::api
  D0 --> DY["<b>§8.1 บังคับสรุปสาระก่อนถาม</b><br/>แสดง: ผู้ขอ · เรื่อง · วัตถุประสงค์<br/>· receiverFormData (ผลงานที่ส่งมอบ)<br/>· approvalCases[].steps[]<br/>แล้วจึงถาม '1 อนุมัติ / 2 ไม่อนุมัติ / 3 ส่งกลับ'"]:::say
  DY --> DU(["อนุมัติ"]):::usr
  DU --> DA["#7 actions/approve  { note? }"]:::api
  DU --> DR["#7 actions/reject  { note ✱ }"]:::api
  DU --> DS["#7 actions/send_back  { note ✱ }"]:::api

  DA --> DB{"ชั้นไหน"}:::dec
  DB -->|"ชั้นก่อนงาน :pre"| DY1["'อนุมัติแล้ว ส่งต่อให้ผู้รับเรื่องครับ'<br/>status=submitted"]:::say
  DB -->|"ชั้นหลังงาน"| DY2["'อนุมัติแล้ว รอผู้ขอปิดเรื่องครับ'<br/>status=approved"]:::say
  DB -->|"ยังมีชั้นถัดไป"| DY3["'ผ่านชั้นของคุณแล้ว รอชั้นถัดไปครับ'<br/>status ยังเป็น pending_approval<br/><b>อ่าน currentStep ก่อนบอกว่าเสร็จ</b>"]:::say

  DR --> DY4["'บันทึกไม่อนุมัติแล้วครับ'<br/>status=rejected · terminal"]:::say
  DS --> DY5["ชั้นก่อนงาน → returned (กลับหาผู้ขอ)<br/>ชั้นหลังงาน → in_progress (กลับหาทีมที่ทำ)"]:::say

  DA -.-> DN["<b>ห้ามอนุมัติใบตัวเอง</b> APV-02<br/>แก้ฟอร์มแล้ว case ถูก void APV-05<br/>เจอ APV_NOT_YOUR_TURN → เรียก #5 ใหม่"]:::note

  C -->|"requester"| R{"status"}:::dec

  R -->|"returned"| RS0["#5 อ่าน formData เดิมทั้งก้อน"]:::api
  RS0 --> RSY["'ขอทวนทั้งใบก่อนส่งนะครับ'<br/>แสดง: ทุกฟิลด์ รวมที่ไม่ได้แก้"]:::say
  RSY --> RSA["#7 actions/resubmit<br/>{ form_data <b>ทั้งใบ</b> }"]:::api
  RSA --> RSY2["'ส่งใหม่เรียบร้อยครับ'"]:::say
  RSA -.-> RSN["<b>ส่งเฉพาะที่แก้ = REQ_FIELD_MISSING</b><br/>ระบบแทนที่ทั้งก้อนแล้วตรวจ required ใหม่หมด"]:::note

  R -->|"approved"| CL(["ปิดใบนี้ได้แล้ว"]):::usr
  CL --> CLA["#7 actions/close  { note? }"]:::api
  CLA --> CLY["'ปิดคำขอเรียบร้อยครับ'<br/>status=closed · terminal"]:::say
  CLA -.-> CLN["<b>ผู้ขอเท่านั้น</b> ไม่ใช่ผู้ทำงาน ไม่ใช่ผู้อนุมัติ"]:::note

  R -->|"ยังไม่ completed/terminal"| CN(["ขอยกเลิก"]):::usr
  CN --> CNY["'ยกเลิกแล้วย้อนกลับไม่ได้นะครับ<br/>ยืนยันยกเลิก X ใช่ไหม'<br/><b>§8.1 บังคับยืนยันสองชั้น</b>"]:::say
  CNY --> CNA["#7 actions/cancel  { reason ✱ }"]:::api
  CNA --> CNY2["'ยกเลิกคำขอแล้วครับ'<br/>status=cancelled · terminal"]:::say

  classDef usr fill:#fdeaea,stroke:#c26,stroke-width:1.5px,color:#111
  classDef say fill:#eaf6ee,stroke:#2C7A5B,color:#111
  classDef api fill:#e6ecf9,stroke:#2F4B8F,stroke-width:2px,color:#111
  classDef dec fill:#fff,stroke:#888,color:#111
  classDef note fill:#f7eedc,stroke:#9C6B14,color:#111
```

---

### A7 · กิ่งผู้เกี่ยวข้อง — คอมเมนต์ · คำขอลูก · ดูสาย

```mermaid
flowchart TD
  H(["#6 บอกว่าทำได้<br/>authority = viewer"]):::api --> C{"จะทำอะไร"}:::dec

  C -->|"คอมเมนต์"| CM(["ฝากข้อความถึงผู้รับเรื่อง"]):::usr
  CM --> CMA["#7 actions/comment  { body ≤4000 }"]:::api
  CMA --> CMY["'บันทึกความเห็นแล้วครับ'<br/>แสดง: body · createdAt · author.displayName<br/><b>คืน ExternalCommentDto ไม่ใช่คำขอ</b><br/>ไม่มี status ให้อ่าน"]:::say

  C -->|"อ่านคอมเมนต์เดิม"| CR["#5 GET requests/{ref}"]:::api
  CR --> CRY["'มีความเห็น N ข้อครับ'<br/>แสดง: comments[].body · author.displayName · createdAt<br/>append-only แก้/ลบไม่ได้"]:::say

  C -->|"ดูสายคำขอ"| TR["#8 GET requests/{ref}/tree"]:::api
  TR --> TRY["'ใบนี้มีคำขอลูก N ใบครับ'<br/>แสดง: requestNo · typeCode · status<br/>· <b>requester/assignee/receiver .displayName</b><br/><b>endpoint เดียวที่คืนชื่อคนครบ</b>"]:::say

  C -->|"เปิดคำขอลูก"| CH(["ขอแตกงานให้ทีมจัดซื้อ"]):::usr
  CH --> CHK{"รู้ uuid ของใบแม่ไหม"}:::dec
  CHK -->|"มีแต่เลขที่"| CH1["#5 แปลง requestNo → id"]:::api
  CH1 --> CH2
  CHK -->|"รู้แล้ว"| CH2["#3 POST requests<br/>{ type_code, form_data,<br/>receiver_user_id, parent_request_id }"]:::api
  CH2 --> CHY["'เปิดคำขอลูกเลขที่ Y แล้วครับ'<br/>แสดง: requestNo · parentRequestId · ancestorIds"]:::say

  CH2 -.-> CHN["<b>create_child ห้ามยิง</b><br/>อยู่ใน action enum และอาจโผล่ใน #6<br/>แต่ POST .../actions/create_child = 400 เสมอ<br/>มันเป็นข้อมูลว่า 'แตกใบลูกได้' ไม่ใช่ปุ่ม · G-09"]:::note
  TRY -.-> TRN["ใช้บอกว่างานส่วนไหนยังค้าง<br/>ใบลูกไม่กันใบแม่ (24 ธ.ค. 2569)"]:::note

  classDef usr fill:#fdeaea,stroke:#c26,stroke-width:1.5px,color:#111
  classDef say fill:#eaf6ee,stroke:#2C7A5B,color:#111
  classDef api fill:#e6ecf9,stroke:#2F4B8F,stroke-width:2px,color:#111
  classDef dec fill:#fff,stroke:#888,color:#111
  classDef note fill:#f7eedc,stroke:#9C6B14,color:#111
```

---

### A8 · เส้นทาง error

```mermaid
flowchart TD
  P["#7 POST .../actions/{action}"]:::api --> E{"code ที่คืนมา"}:::dec

  E -->|"409 REQ_STATE_INVALID"| E1["'คำขอใบนี้เปลี่ยนสถานะไปแล้วครับ'"]:::say
  E1 --> R1["#5 + #6 เรียกใหม่"]:::api
  R1 --> R1Y["เสนอตัวเลือกชุดใหม่ตามสถานะปัจจุบัน"]:::say

  E -->|"422 REQ_FIELD_MISSING"| E2["'ยังขาด: &lt;details[].reason&gt;'<br/>ถามเฉพาะฟิลด์ที่ขาด<br/>ตารางรายงานเป็น lines[2].qty"]:::say
  E -->|"422 REQ_DOC_MISSING"| E3["'ต้องแนบ &lt;ชื่อเอกสาร&gt;<br/>ซึ่งแนบผ่านแชทไม่ได้ครับ'<br/>→ ชี้ไปหน้าเว็บ · G-04"]:::dead
  E -->|"409 REQ_SUB_CHOICE_REQUIRED"| E4["'มีคำขอลูกที่ยังไม่จบ: &lt;details[].reason&gt;<br/>จะยกเลิกด้วย หรือให้ทำต่อครับ'"]:::say
  E4 --> R4["#7 cancel ใหม่<br/>{ reason, sub_requests: cancel | keep }"]:::api

  E -->|"409 APV_NOT_YOUR_TURN"| E5["'ยังไม่ถึงชั้นของคุณ<br/>หรือมีคนตัดสินไปแล้วครับ'"]:::say
  E -->|"403 FORBIDDEN"| E6["'คุณไม่มีสิทธิ์ทำสิ่งนี้กับใบนี้ครับ'<br/>→ เรียก #6 ใหม่ เสนอเฉพาะที่ทำได้"]:::say
  E -->|"404 NOT_FOUND"| E7["'ไม่พบคำขอเลขที่นี้ครับ'<br/><b>ถ้าเกิดกับทุก call</b> = อีเมลใน<br/>X-Acting-User ไม่มีในระบบ"]:::dead
  E -->|"401 UNAUTHORIZED"| E8["'ตอนนี้เชื่อมต่อระบบคำขอไม่ได้ครับ'<br/><b>หยุด</b> ห้ามตอบด้วยข้อมูลที่จำมา"]:::dead

  classDef say fill:#eaf6ee,stroke:#2C7A5B,color:#111
  classDef api fill:#e6ecf9,stroke:#2F4B8F,stroke-width:2px,color:#111
  classDef dead fill:#f8e6e4,stroke:#A93A33,stroke-dasharray:4 3,color:#111
  classDef dec fill:#fff,stroke:#888,color:#111
```

**แยกกรณีด้วย `code` ห้ามแยกด้วย `message`** — ข้อความเป็นภาษาไทยและเปลี่ยนได้ `code` เป็นสัญญา

---

## 4.1 สรุปทั้งหมด 24 scenario

| id | user ถาม | Aiyara ทำ | endpoint | สถานะ |
|---|---|---|---|---|
| [C-01](#c-01) | ทำอะไรได้บ้าง | เรียกคิว 3 view แล้วเสนอเมนูตามสิ่งที่เจอ | #4 ×3 | ✅ |
| [C-02](#c-02) | ขอเปิดคำขอ | แสดงรายการประเภทที่คนนี้เปิดได้ | #1 | ✅ |
| [C-03](#c-03) | เลือกประเภทแล้ว | แสดงฟิลด์ที่ต้องกรอก + ตัวเลือกของ select | #2 | ✅ |
| [C-04](#c-04) | ตอบข้อมูลครบ | ทวน → ยืนยัน → สร้างและยื่น | #3 | ⚠️ G-04 แนบไฟล์ |
| [C-05](#c-05) | ดูงานค้างของฉัน | `view=involved` | #4 | ✅ |
| [C-06](#c-06) | ดูคำขอที่ฉันสร้าง | `view=created` | #4 | ✅ |
| [C-07](#c-07) | ดูคำขอที่ฉันรออนุมัติ | `view=approver` | #4 | ✅ |
| [C-08](#c-08) | ดูงานที่รอฉันรับเรื่อง | `view=incoming` | #4 | ✅ |
| [C-09](#c-09) | **จำนวนงานค้างทั้งหมดแยกสถานะ** | เรียก summary ครั้งเดียว | **#9** | ✅ |
| [C-10](#c-10) | ขอดูคำขอเลขที่ xxx | รายละเอียด + action ที่ทำได้ต่อ | #5 + #6 | ✅ |
| [C-11](#c-11) | รับเรื่อง | `receive` | #6 → #7 | ✅ |
| [C-12](#c-12) | มอบหมายให้คนอื่น | ค้นชื่อ → `assign` | **#10** → #6 → #7 | ✅ |
| [C-13](#c-13) | พักงาน / ทำต่อ | `hold` / `resume` | #6 → #7 | ✅ |
| [C-14](#c-14) | ทำเสร็จแล้ว | ถามฟอร์มผู้รับ → `complete` | #2 + #7 | ✅ |
| [C-15](#c-15) | ตีกลับให้แก้ | เลือกเหตุผลจากรายการ → `return` | #2 + #7 | ✅ |
| [C-16](#c-16) | แก้แล้วส่งใหม่ | `resubmit` พร้อมฟอร์มทั้งใบ | #5 + #7 | ✅ |
| [C-17](#c-17) | อนุมัติ / ไม่อนุมัติ / ส่งกลับ | สรุปสาระ → `approve`/`reject`/`send_back` | #5 + #7 | ✅ |
| [C-18](#c-18) | ยกเลิกคำขอ | ยืนยันสองชั้น → `cancel` | #7 | ✅ |
| [C-19](#c-19) | ปิดคำขอ | `close` | #7 | ✅ |
| [C-20](#c-20) | คอมเมนต์ / อ่านคอมเมนต์ | `comment` / อ่านจาก #5 | #7 / #5 | ✅ |
| [C-21](#c-21) | ดูสายคำขอ · เปิดคำขอลูก | tree / สร้างพร้อม `parent_request_id` | #8 / #3 | ✅ |
| [C-22](#c-22) | ขอรายชื่อคนในทีม · งานเกินกำหนด | ค้น directory · `overdue=true` | **#10** · #4 | ✅ |
| [C-22b](#c-22) | **แนบไฟล์** | — | ไม่มี | ❌ G-04 |
| [C-23](#c-23) | (เมื่อเกิด error) | แปล error code เป็นประโยคที่ทำต่อได้ | — | ✅ |

---

## C-01 ทำอะไรได้บ้าง {#c-01}

> **user:** ทำอะไรได้บ้าง

Aiyara **ห้ามถามว่าผู้ใช้เป็นบทบาทไหน** — ให้เรียกคิวดูเองแล้วบอกสิ่งที่เจอ

```
#4  GET /external/requests?view=created&page_size=1     → total
#4  GET /external/requests?view=incoming&page_size=1    → total
#4  GET /external/requests?view=approver&page_size=1    → total
```

> **Aiyara:**
> ```
> สวัสดีครับ ตอนนี้คุณมี
> • คำขอที่เปิดไว้ 4 ใบ
> • งานรอรับเรื่อง 2 เรื่อง
> • เรื่องรอคุณอนุมัติ 1 เรื่อง
>
> ทำอะไรได้บ้าง
> 1. เปิดคำขอใหม่
> 2. ดูงานค้างของฉันทั้งหมด
> 3. ดูคำขอที่ฉันสร้าง
> 4. ดูงานที่รอฉันรับเรื่อง
> 5. ดูเรื่องที่รอฉันอนุมัติ
> 6. เปิดดูคำขอด้วยเลขที่
>
> เลือกเป็นตัวเลขหรือพิมพ์สิ่งที่อยากทำได้เลยครับ
> ```

**เมนูต้องสะท้อนสิ่งที่คนนี้ทำได้จริง** — ถ้า `view=approver` คืน 0 และคนนี้ไม่มี `approval.decide`
ก็ไม่ควรเสนอข้อ 5 คิวว่างจึงเป็นสัญญาณที่แม่นกว่าการเดาจาก role

**สถานะ ✅** — ทำได้แล้ว แต่เสีย 3 request ต่อการทักทาย 1 ครั้ง (G-02 เสนอ endpoint สรุปมารวบให้เหลือครั้งเดียว)

---

## C-02 ขอเปิดคำขอ {#c-02}

> **user:** ขอเปิดคำขอ Pre-Sales

```
#1  GET /external/request-types?q=pre-sales
```

`listTypes` กรองให้แล้วว่า active · อยู่ในบริษัทของคนนี้ · เปิดให้ org unit ของคนนี้
พารามิเตอร์ `q` และ `department` **กรองให้แคบลงเท่านั้น ไม่เคยขยาย**

> **Aiyara:** (รูปแบบ §5.1)
> ```
> | # | รหัส | ชื่อ | SLA |
> |---|---|---|---|
> | 1 | PS01 | ขอ Pre-Sales / Solution Design | 120 ชม. |
>
> ทั้งหมด 1 รายการที่คุณเปิดได้ — ตอบเป็นเลขลำดับหรือรหัสก็ได้ครับ
> ```

**กรณีได้รายการว่าง** ส่วนใหญ่แปลว่าคนนี้ยังไม่ถูกจัดเข้าผังองค์กร (`orgUnitId = null`)
ให้ลองค้นคำอื่นหนึ่งครั้ง ถ้ายังว่างให้แนะนำติดต่อผู้ดูแลระบบ — **ห้ามแต่งรายการมาเติม**

**สถานะ ✅**

---

## C-03 เลือกประเภทแล้ว — แสดงฟิลด์ที่ต้องกรอก {#c-03}

> **user:** 1

```
#2  GET /external/request-types/PS01/form
```

คืนมา 9 อย่าง: `code` `name` `sla_hours` `ref_required` `form_schema` `receiver_form_schema`
`required_docs` `return_reason_codes` `receiver_org_unit` `receiver_candidates`

**การแปลง `form_schema` → คำถาม** — นี่คือจุดที่ต้องทำเองทั้งหมด

| ใน JSON Schema | เอาไปทำอะไร |
|---|---|
| `properties[k].title` | ชื่อไทยที่แสดงให้คนอ่าน |
| `k` (ชื่อ property) | คีย์ที่ต้องส่งกลับใน `form_data` — **ไม่ใช่ `title`** |
| `required[]` | บังคับ / ไม่บังคับ |
| `properties[k].enum` | **ตัวเลือกของ select — ต้องแสดงให้ผู้ใช้เห็นทุกตัว** |
| `properties[k].format` | `date` → บอกรูปแบบ ปปปป-ดด-วว |
| `properties[k].maxLength` | ความยาวสูงสุด |
| `properties[k].type = 'array'` + `items` | ตาราง — `items` คือคอลัมน์ `maxItems` คือจำนวนแถวสูงสุด |
| `x-order` | ลำดับการถาม (น้อยไปมาก) |
| `x-multiline` | ช่องข้อความหลายบรรทัด |

> **Aiyara:** (รูปแบบ §5.2)
> ```
> เปิดคำขอ PS01 — ขอ Pre-Sales / Solution Design
> ต้องกรอก 6 ข้อ (บังคับ 3 ข้อ)
>
> 1. เรื่อง (`subject`) — บังคับ · ไม่เกิน 200 ตัวอักษร
> 2. ฝ่ายผู้ขอ (`requester_department`) — บังคับ
> 3. วัตถุประสงค์ (`objective`) — บังคับ
> 4. ลูกค้า / โครงการ (`customer_project`) — ไม่บังคับ
> 5. ความเร่งด่วน (`urgency`) — ไม่บังคับ · เลือก: ปกติ / เร่งด่วน / เร่งด่วนมาก
> 6. ต้องการภายใน (`needed_by`) — ไม่บังคับ · รูปแบบวันที่ ปปปป-ดด-วว
>
> กรอกทีละข้อก็ได้ หรือส่งมารวดเดียวก็ได้ครับ
> ```

**⚠️ G-01** — API คืน JSON Schema ดิบ ไม่ได้คืนรายการฟิลด์ที่ normalize แล้ว
ข้อ 5 ข้างบน (ตัวเลือกของ select) เกิดจากบอทอ่าน `enum` เอง ถ้าบอทอ่านพลาดก็ไม่มีอะไรจับได้ —
เพราะ **backend ก็ไม่ validate `enum` ตอน submit เช่นกัน** (`submit-rules.ts` เช็คแค่ required ไม่ว่าง)
ค่าที่ไม่อยู่ใน `enum` จะถูกบันทึกลงฐานข้อมูลเงียบ ๆ

---

## C-04 ตอบข้อมูลครบ → สร้างและยื่น {#c-04}

> **user:**
> ```
> เรื่อง: ออกแบบ solution ระบบ CCTV สาขาระยอง
> ฝ่ายผู้ขอ: ฝ่ายขาย
> วัตถุประสงค์: ทำ solution design เพื่อเสนอราคาลูกค้า
> ความเร่งด่วน: เร่งด่วน
> ต้องการภายใน: 2026-09-15
> ```

**ก่อนยิงต้องครบ 3 อย่าง**

1. `form_data` ครบทุกฟิลด์ที่ `required`
2. `receiver_user_id` — id จาก `receiver_candidates` (**ส่งอีเมลหรือชื่อจะได้ `NOT_FOUND`**)
3. `ref_type` + `ref_id` ถ้า type นั้นตอบ `ref_required: true`

ถ้า `receiver_candidates` ว่าง (type ไม่ได้ระบุทีมผู้รับ หรือทีมนั้นไม่มีคน) → หา id เองไม่ได้ ต้องบอกผู้ใช้ว่าเปิดผ่านแชทไม่ได้

> **Aiyara:** (รูปแบบ §5.3 — การ์ดทวน **ห้ามยิงจนกว่าผู้ใช้ตอบยืนยัน**)
> ```
> ขอทวนก่อนส่งนะครับ
>
> | หัวข้อ | ค่า |
> |---|---|
> | ประเภท | PS01 — ขอ Pre-Sales / Solution Design |
> | เรื่อง | ออกแบบ solution ระบบ CCTV สาขาระยอง |
> | ฝ่ายผู้ขอ | ฝ่ายขาย |
> | วัตถุประสงค์ | ทำ solution design เพื่อเสนอราคาลูกค้า |
> | ความเร่งด่วน | เร่งด่วน |
> | ต้องการภายใน | 15 ก.ย. 2569 |
> | ผู้รับเรื่อง | นายชนะกุล แก้วทรงเกษ |
>
> ยืนยันเปิดคำขอตามนี้ไหมครับ
> ```

> **user:** ยืนยัน

```
#3  POST /external/requests
    Idempotency-Key: <uuid ใหม่หนึ่งค่าต่อหนึ่งเจตนา>
    { type_code, form_data, receiver_user_id }
```

endpoint นี้ **สร้าง draft แล้ว submit ให้ในครั้งเดียว** — ออกเลขที่, เริ่ม SLA, เปิด approval case ถ้ามี `:pre` matrix

> **Aiyara:** (รูปแบบ §5.4)
> ```
> เปิดคำขอเรียบร้อยครับ
>
> ## REQ-OSD-PS01-26090003
>
> | หัวข้อ | ค่า |
> |---|---|
> | สถานะ | ยื่นแล้ว รอผู้รับเรื่องกดรับ |
> | ประเภท | PS01 — ขอ Pre-Sales / Solution Design |
> | เรื่อง | ออกแบบ solution ระบบ CCTV สาขาระยอง |
> | … ทุกฟิลด์ที่กรอก … | |
> | ผู้รับเรื่อง | นายชนะกุล แก้วทรงเกษ |
> | กำหนดเสร็จ | 23 ก.ย. 2569 |
>
> ขั้นต่อไป: คุณชนะกุลกดรับเรื่อง
> ส่งเลขที่ REQ-OSD-PS01-26090003 ให้ผู้รับเรื่องติดตามได้เลยครับ
> ```

**⚠️ G-04** — ถ้า type นั้นมี `required_docs` จะได้ `REQ_DOC_MISSING` แน่นอน
เพราะแนบไฟล์ผ่าน External API ไม่ได้เลย ต้องบอกผู้ใช้ให้ไปแนบที่หน้าเว็บ

**⚠️ เรื่อง Idempotency-Key** — header นี้ `required: false` ตามความจริง ไม่ใช่ตามมารยาท
ไม่ส่งก็ทำงานได้ แต่ถ้า response หายกลางทางแล้ว retry จะกลายเป็น **คำขอสองใบ สองเลขที่**
`createAndSubmit` ไม่ได้อยู่ใน transaction เดียว (submit ต้องข้าม service boundary ไป resolve approval chain)
ถ้าล้มระหว่างสองขั้น จะเหลือ draft ที่คนเดิมเห็นและทำต่อได้ — มองเห็นและกู้ได้ ดีกว่าออกเลขทิ้งไว้เปล่า ๆ

---

## C-05 ดูงานค้างของฉัน {#c-05}

> **user:** ดูงานค้างของฉัน

```
#4  GET /external/requests?view=involved&page=1&page_size=20
```

`involved` เป็นค่าตั้งต้น = ทุกใบที่คนนี้เกี่ยวข้อง (สร้าง / รับ / อนุมัติ / เห็นผ่าน scope)

> **Aiyara:** (รูปแบบ §5.5)
> ```
> | # | เลขที่คำขอ | ประเภท | เรื่อง | สถานะ | กำหนดเสร็จ |
> |---|---|---|---|---|---|
> | 1 | REQ-OSD-PS01-26090003 | PS01 | ออกแบบ solution CCTV | กำลังดำเนินการ | 23 ก.ย. 2569 |
> | 2 | REQ-OSD-PS01-26090001 | PS01 | ปรับ BOM ลูกค้า A | รอตรวจผลงาน | 12 ก.ย. 2569 |
>
> ทั้งหมด 2 ใบ — บอกเลขที่หรือลำดับที่อยากดูรายละเอียดได้ครับ
> ```

**แต่ละแถวมี `available_actions` ติดมาด้วย** ใช้ดูคร่าว ๆ ได้ว่าใบไหนรอเราทำอะไร
แต่ **ก่อนสั่งทำจริงต้องเรียก #6 เสมอ** เพราะที่นั่นบอกฟิลด์ที่แต่ละ action ต้องใช้ด้วย

**รายการว่างต้องตอบว่าไม่มี ห้ามสร้างตารางเปล่าและห้ามแต่งแถว**

**สถานะ ✅**

---

## C-06 ดูคำขอที่ฉันสร้าง {#c-06}
`#4  GET /external/requests?view=created` · รูปแบบเดียวกับ C-05 · **✅**

## C-07 ดูคำขอที่ฉันรออนุมัติ {#c-07}
`#4  GET /external/requests?view=approver` · **✅**

`approver` = ใบที่ชื่อเราอยู่ในบันไดอนุมัติ ซึ่ง**กว้างกว่า** "รอเราตัดสินตอนนี้"
คนที่อยู่ชั้น 3 จะเห็นใบที่ยังค้างชั้น 2 อยู่ด้วย
วิธีแยกว่าตัดสินได้จริงหรือยัง คือเรียก **#6** แล้วดูว่ามี `approve` อยู่ในรายการหรือไม่
(เว็บมี `view=awaiting` ที่กรองให้แล้ว แต่ External API ไม่รับค่านี้)

## C-08 ดูงานที่รอฉันรับเรื่อง {#c-08}
`#4  GET /external/requests?view=incoming` · **✅**

แท็บนี้กรองด้วย **สิทธิ์การเข้าถึง ไม่ใช่สถานะ** (แก้เมื่อ 4 ก.ย. 2569) —
ผู้รับที่ปิดงานหมดแล้วเคยเห็น `0` แล้วเข้าใจว่าข้อมูลหาย
อยากได้เฉพาะที่ยังไม่รับ ให้ใส่ `&status=submitted` เพิ่ม

---

## C-09 จำนวนงานค้างทั้งหมด แยกตามสถานะ {#c-09}

> **user:** ตอนนี้ฉันมีงานค้างทั้งหมดกี่ใบ แยกตามสถานะให้หน่อย

```
#9  GET /external/requests/summary?view=involved
```

**ครั้งเดียวจบ** — คืน

```json
{
  "counts": { "submitted": 2, "in_progress": 3, "pending_approval": 2, "closed": 12 },
  "open_total": 7,
  "total": 19,
  "overdue": 1
}
```

> **Aiyara:**
> ```
> งานที่ยังไม่ปิดของคุณ ทั้งหมด 7 ใบ
>
> | สถานะ | จำนวน |
> |---|---|
> | ยื่นแล้ว รอผู้รับกดรับ | 2 |
> | กำลังดำเนินการ | 3 |
> | รออนุมัติ | 2 |
>
> ในนั้นเกินกำหนดแล้ว 1 ใบ — บอกสถานะที่อยากดูรายการได้ครับ
> ```

**อ่านตัวไหน**
- `open_total` คือคำตอบของ "งานค้าง" — นับเฉพาะ `OPEN_STATUSES` 8 ตัว
- `total` รวมทุกสถานะที่นับได้ รวม terminal ด้วย — **อย่าใช้ตอบคำถามเรื่องงานค้าง**
- `counts` มีเฉพาะสถานะที่มากกว่า 0 · สถานะที่ไม่ปรากฏคือ 0 ไม่ใช่ "ไม่ทราบ"
- `overdue` นับจาก filter เดียวกับ `#4` + `overdue=true`

**รับ filter ชุดเดียวกับ `#4`** (`view` `status` `type_code` `q` `overdue`) และ
**สร้างเงื่อนไขด้วยฟังก์ชันเดียวกับที่ list ใช้** ตัวเลขกับรายการเบื้องหลังจึงตรงกันเสมอ (SCOPE-02)

> เดิมต้องยิง `#4` แปดครั้งแล้วอ่าน `total` ทีละรอบ ซึ่งช้าและตัวเลขอาจไม่สอดคล้องกันเอง
> ถ้ามีคนเปลี่ยนสถานะระหว่างที่ยิง — G-02 ปิดแล้ว

---

## C-10 ขอดูคำขอเลขที่ xxx {#c-10}

> **user:** ขอดู REQ-OSD-PS01-26090003

```
#5  GET /external/requests/REQ-OSD-PS01-26090003
#6  GET /external/requests/REQ-OSD-PS01-26090003/actions
```

`{ref}` รับได้ทั้ง **เลขที่คำขอและ uuid** — คนอ่านเลขที่จากอีเมลแล้วพิมพ์ ไม่ใช่ uuid

> **Aiyara:**
> ```
> ## REQ-OSD-PS01-26090003
>
> | หัวข้อ | ค่า |
> |---|---|
> | สถานะ | ยื่นแล้ว รอผู้รับเรื่องกดรับ |
> | ประเภท | PS01 — ขอ Pre-Sales / Solution Design |
> | เรื่อง | ออกแบบ solution ระบบ CCTV สาขาระยอง |
> | ความเร่งด่วน | เร่งด่วน |
> | ยื่นเมื่อ | 9 ก.ย. 2569 |
> | กำหนดเสร็จ | 23 ก.ย. 2569 |
>
> ตอนนี้คุณทำได้
> 1. กดรับเรื่อง
> 2. แสดงความเห็น
>
> เลือกได้เลยครับ
> ```

**กติกาเหล็ก: ห้ามเสนอ action ที่ไม่ได้มาจาก #6**
รายการ enum ใน OpenAPI คือ action ทั้งหมดที่ *ระบบมี* ไม่ใช่ที่ *ทำได้ตอนนี้*
`#6` ตอบตามสถานะของใบ × บทบาทของคนนี้ในใบนั้น และเปลี่ยนทุกครั้งที่ใบขยับ
เสนอสิ่งที่ handler จะปฏิเสธ แย่กว่าไม่เสนออะไรเลย เพราะได้บอกคนไปแล้วว่าทำได้

**สถานะ ✅**

---

## C-11 รับเรื่อง {#c-11}

> **user:** 1 (กดรับเรื่อง)

```
#7  POST /external/requests/{ref}/actions/receive
    Idempotency-Key: <uuid>
    {}
```

`submitted → in_progress` · ระบบตั้ง `assigneeUserId` เป็นคนนี้ให้เอง · SLA เริ่มนับเวลาทำงานจริง

> **Aiyara:**
> ```
> รับเรื่องเรียบร้อยครับ
>
> ## REQ-OSD-PS01-26090003
> | สถานะ | กำลังดำเนินการ |
> | กำหนดเสร็จ | 23 ก.ย. 2569 |
>
> ขั้นต่อไป: ทำงานแล้วกด "ทำเสร็จแล้ว" พร้อมกรอกฟอร์มผู้รับ
> ```

**คนอื่นกดรับแทนไม่ได้เด็ดขาด** — แม้ admin จะให้ scope grant ก็เข้าไม่ถึง action นี้
(`scopePermission: null`) ถ้าไม่ใช่ receiver จะได้ `FORBIDDEN` และ **#6 จะไม่เสนอ `receive` ตั้งแต่แรก**

**สถานะ ✅**

---

## C-12 มอบหมายให้คนอื่น {#c-12}

> **user:** มอบหมายให้คุณสมชายทำต่อ

```
#10 GET /external/users?q=สมชาย&scope=team
#6  GET .../actions                → ยืนยันว่ามี assign
#7  POST .../actions/assign  { assignee_user_id: "<uuid ที่ได้จาก #10>" }
```

> **Aiyara:**
> ```
> เจอ 2 คนครับ
>
> | # | ชื่อ | ตำแหน่ง | หน่วยงาน |
> |---|---|---|---|
> | 1 | นายสมชาย ใจดี | Solution Architect | ทีม Pre-Sales |
> | 2 | นางสาวสมชญา ก. | Sales Executive | ทีมขาย Getter 1 |
>
> จะมอบหมายให้คนไหนครับ
> ```

**`#10` เป็นตัวแปลงชื่อเป็น id** — `assignee_user_id` รับเฉพาะ uuid ส่งชื่อหรืออีเมลไม่ได้
`scope=team` จำกัดที่หน่วยงานของคนที่กำลังทำรายการและใต้ลงไป · `scope=company` (ค่าตั้งต้น) ทั้งบริษัท

**เจอหลายคนต้องให้เลือก ห้ามเดา** — ชื่อไทยซ้ำกันได้ง่าย และมอบหมายผิดคนแก้ยากกว่าถามหนึ่งประโยค

> เดิมหา id ไม่ได้เลยนอกจากคนนั้นบังเอิญอยู่ใน `receiver_candidates` ของ type เดียวกัน — G-03 ปิดแล้ว

---

## C-13 พักงาน / ทำต่อ {#c-13}

> **user:** ขอพักงานใบนี้ไว้ก่อน รอใบเสนอราคาจาก vendor

```
#7  POST .../actions/hold    { reason: "รอใบเสนอราคาจาก vendor" }   → on_hold
#7  POST .../actions/resume  { note: "vendor ส่งมาแล้ว" }            → in_progress
```

`reason` **บังคับ** สำหรับ `hold` · `note` ไม่บังคับสำหรับ `resume`
`on_hold` อยู่ใน `CLOCK_PAUSED_IN` → SLA หยุดเดิน กำหนดเสร็จเลื่อนออกไปตามเวลาที่พัก

> **Aiyara:** พักงานแล้วครับ นาฬิกา SLA หยุดเดินระหว่างนี้ พร้อมทำต่อเมื่อไรบอกได้เลย

**สถานะ ✅**

---

## C-14 ทำเสร็จแล้ว {#c-14}

> **user:** ทำเสร็จแล้ว

**ต้องดึงฟอร์มผู้รับก่อนเสมอ** — เป็นคนละฟอร์มกับตอนเปิดคำขอ

```
#6  GET .../actions                          → complete ต้องการ receiver_form_data
#2  GET /external/request-types/PS01/form    → อ่าน receiver_form_schema
```

> **Aiyara:**
> ```
> ก่อนปิดงาน ขอข้อมูลอีก 2 ข้อครับ
>
> 1. สรุปผลงาน (`note`) — บังคับ
> 2. ลิงก์เอกสารที่ส่งมอบ (`deliverable_url`) — ไม่บังคับ
> ```

> **user:** สรุปผลงาน: ส่ง solution design และ BOM แล้ว

```
#7  POST .../actions/complete  { receiver_form_data: { note: "ส่ง solution design และ BOM แล้ว" } }
```

**ปลายทางแตกสองทางโดยอัตโนมัติ ห้ามบอกผู้ใช้ก่อนอ่าน `status` ที่คืนมา**

| ผลลัพธ์ | แปลว่า |
|---|---|
| `pending_approval` | type นี้มีตารางอำนาจ → รอผู้อนุมัติตรวจผลงาน |
| `approved` | type นี้ไม่มีตารางอำนาจ → ผลงานถือว่าผ่าน รอผู้ขอปิดเรื่อง |

**คำขอลูกที่ยังค้างไม่กัน complete** (24 ธ.ค. 2569)
เรียก **#8** ได้ถ้าอยากบอกผู้ใช้ว่าใบลูกใบไหนยังไม่จบ

**⚠️ G-01** เหมือน C-03 — `receiver_form_schema` เป็น JSON Schema ดิบเช่นกัน

---

## C-15 ตีกลับให้ผู้ขอแก้ {#c-15}

> **user:** ข้อมูลไม่ครบ ขอตีกลับ

**`reason_code` ต้องมาจาก `return_reason_codes` ของ type นั้นเท่านั้น (REQ-04)**
รหัสนอกรายการถูกปฏิเสธ — รายการมีไว้ให้นับสาเหตุการตีกลับได้ ไม่ใช่ช่องข้อความเสรี

```
#2  GET /external/request-types/PS01/form   → return_reason_codes
```

> **Aiyara:** (รูปแบบ §5.1)
> ```
> ตีกลับด้วยเหตุผลข้อไหนครับ
>
> | # | เหตุผล |
> |---|---|
> | 1 | ข้อมูลไม่ครบ |
> | 2 | ส่งผิดทีม |
> | 3 | อื่น ๆ |
> ```

```
#7  POST .../actions/return  { reason_code: "INFO_INCOMPLETE", note: "ขาดงบประมาณโครงการ" }
```

→ `returned` · SLA หยุดเดินระหว่างอยู่กับผู้ขอ · `note` ไม่บังคับแต่ควรใส่

**สถานะ ✅**

---

## C-16 แก้แล้วส่งใหม่ {#c-16}

> **user:** แก้แล้ว ส่งใหม่ได้เลย

**`resubmit` ต้องส่ง `form_data` ทั้งใบ** ระบบแทนที่ทั้งก้อนแล้วตรวจ required ใหม่หมด
ส่งมาเฉพาะฟิลด์ที่แก้จะได้ `REQ_FIELD_MISSING`

```
#5  GET /external/requests/{ref}     → อ่าน formData เดิมทั้งก้อน
     (บอทรวมค่าที่ผู้ใช้แก้เข้ากับของเดิม)
#7  POST .../actions/resubmit  { form_data: { …ทุกฟิลด์… } }
```

> **Aiyara:** ทวนทั้งใบด้วย §5.3 ก่อนยิง ให้ผู้ใช้เห็นว่าฟิลด์ที่ไม่ได้แก้ยังอยู่ครบ

ปลายทาง `submitted` หรือ `pending_approval` — ผ่านชั้นอนุมัติก่อนงานอีกครั้งถ้า type มี `:pre` matrix
เพราะใบที่เคยอนุมัติไปแล้วไม่ใช่ใบที่กำลังส่งตอนนี้

**สถานะ ✅**

---

## C-17 อนุมัติ / ไม่อนุมัติ / ส่งกลับ {#c-17}

> **user:** ดูเรื่องที่รอฉันอนุมัติ

```
#4  GET /external/requests?view=approver
#5  GET /external/requests/{ref}          → สาระของคำขอ
#6  GET /external/requests/{ref}/actions  → มี approve/reject/send_back จริงไหม
```

**§8.1 บังคับ: ต้องสรุปสาระคำขอให้ครบก่อนถามว่าจะตัดสินอย่างไร ห้ามถามลอย ๆ**

> **Aiyara:**
> ```
> ## REQ-OSD-PS01-26090001
> | ผู้ขอ | ฝ่ายขาย |
> | เรื่อง | ปรับ BOM ลูกค้า A |
> | วัตถุประสงค์ | … |
> | ผลงานที่ส่งมอบ | ส่ง solution design และ BOM แล้ว |
>
> ตัดสินอย่างไรครับ
> 1. อนุมัติ
> 2. ไม่อนุมัติ (ต้องระบุเหตุผล)
> 3. ส่งกลับให้แก้ (ต้องระบุเหตุผล)
> ```

```
#7  POST .../actions/approve    { note: "ตรวจแล้ว ถูกต้อง" }
#7  POST .../actions/reject     { note: "…" }        ← note บังคับ
#7  POST .../actions/send_back  { note: "…" }        ← note บังคับ
```

**ปลายทางขึ้นกับว่าเป็นชั้นก่อนงานหรือหลังงาน — อ่านจาก `status` ที่คืนมา ห้ามเดา**

| action | ชั้นก่อนงาน (`:pre`) | ชั้นหลังงาน |
|---|---|---|
| `approve` | `submitted` — ส่งต่อให้ผู้รับเรื่อง | `approved` — ผลงานผ่าน |
| `send_back` | `returned` — กลับไปหาผู้ขอ (ยังไม่มีใครทำงาน) | `in_progress` — กลับไปหาทีมที่ทำ |
| `reject` | `rejected` | `rejected` |

**บันไดหลายชั้น:** `approve` ชั้นที่ 1 สำเร็จ แต่สถานะยังเป็น `pending_approval` เพราะรอชั้นถัดไป
อย่ารายงานว่า "อนุมัติเสร็จสิ้น" ให้อ่าน `approvalCases[].currentStep` ประกอบ

**ห้ามอนุมัติใบของตัวเอง** — `approval-chain.ts` กันไว้ตั้งแต่ตอน resolve chain
**แก้ฟอร์มแล้ว case ถูก void** (APV-05, `snapshotHash`) → ถ้าเจอ `APV_NOT_YOUR_TURN` ให้เรียก #5 ใหม่

**สถานะ ✅**

---

## C-18 ยกเลิกคำขอ {#c-18}

> **user:** ขอยกเลิกใบนี้

```
#7  POST .../actions/cancel  { reason: "ลูกค้ายกเลิกโครงการ" }
```

`reason` **บังคับ** · ปลายทาง `cancelled` เป็น terminal — **ย้อนไม่ได้**
§8.1 บังคับ **ยืนยันสองชั้น** สำหรับ action นี้
ถ้ามีคำขอลูกที่ยังไม่จบ ต้องส่ง `sub_requests` ด้วย ไม่งั้นได้ `REQ_SUB_CHOICE_REQUIRED`

> **Aiyara:**
> ```
> ยกเลิกแล้วย้อนกลับไม่ได้นะครับ
> ยืนยันยกเลิก REQ-OSD-PS01-26090003 ใช่ไหม (พิมพ์ "ยืนยันยกเลิก")
> ```

ยกเลิกได้ทุกสถานะยกเว้น `completed` และ terminal ทั้งสาม (ดู [03-user-matrix.md](03-user-matrix.md#32-action--authority--transition) แถวที่ 12)

**สถานะ ✅**

---

## C-19 ปิดคำขอ {#c-19}

> **user:** ปิดใบนี้ได้แล้ว

```
#7  POST .../actions/close  { note: "รับผลงานแล้ว" }
```

จาก `approved` เท่านั้น · **ผู้ขอเท่านั้น** ที่ปิดได้ (ไม่ใช่ผู้ทำงาน ไม่ใช่ผู้อนุมัติ)
`note` ไม่บังคับ · `closed` เป็น terminal

**สถานะ ✅**

---

## C-20 คอมเมนต์ {#c-20}

> **user:** ฝากข้อความถึงผู้รับเรื่องว่าลูกค้าเลื่อนนัดเป็นวันศุกร์

```
#7  POST .../actions/comment  { body: "ลูกค้าเลื่อนนัดเป็นวันศุกร์" }
```

**action นี้คืน `ExternalCommentDto` ไม่ใช่คำขอ** — ไม่มี `status` ให้อ่าน ถ้าไปอ่านจะเป็น undefined
`body` ≤ 4000 ตัวอักษร · ใครก็ตามที่เห็นใบนี้คอมเมนต์ได้ · append-only แก้/ลบไม่ได้

**อ่านคอมเมนต์เดิม** มากับ #5 ในฟิลด์ `comments[]`

**สถานะ ✅**

---

## C-21 สายคำขอ และคำขอลูก {#c-21}

**ดูสาย**
```
#8  GET /external/requests/{ref}/tree
```
คืนใบแม่ + ใบลูกทั้งหมด · **เป็น endpoint เดียวที่คืน `displayName` ของคน** (G-06)
ใช้ตอบคำถามว่างานส่วนไหนยังไม่จบ

**เปิดคำขอลูก**
```
#3  POST /external/requests  { type_code, form_data, receiver_user_id,
                               parent_request_id: "<uuid ของใบแม่>" }
```

**`parent_request_id` เป็น uuid ไม่ใช่เลขที่คำขอ** — ถ้าผู้ใช้บอกเลขที่มา ต้องเรียก #5 แปลงเป็น `id` ก่อน

**`create_child` ห้ามยิง** — อยู่ใน action enum และอาจโผล่ใน #6 แต่ `POST .../actions/create_child` ตอบ 400 เสมอ
มันเป็นข้อมูลบอกว่า "แตกใบลูกได้" ไม่ใช่ปุ่มกด

**สถานะ ✅**

---

## C-22 สิ่งที่ตอบได้แล้ว และที่ยังตอบไม่ได้ {#c-22}

**ตอบได้แล้วตั้งแต่ 9 ก.ย. 2569**

| user ถาม | ทำอย่างไร |
|---|---|
| "ขอรายชื่อคนในทีมหน่อย" | `#10 GET external/users?scope=team` |
| "ใครอยู่ฝ่ายขายบ้าง" | `#10 GET external/users?org_unit_id=<id>` |
| "งานที่เกินกำหนดมีกี่ใบ" | `#4 GET external/requests?overdue=true` หรืออ่าน `overdue` จาก `#9` |
| "มีอะไรรอฉันตัดสินตอนนี้" | `#4 GET external/requests?view=awaiting` — แคบกว่า `approver` |
| "ใครเป็นผู้รับเรื่องใบนี้" | `#4`/`#5` คืน `receiver.displayName` มาแล้ว |
| "งานค้างกี่ใบ แยกสถานะ" | `#9 GET external/requests/summary` |

**ยังตอบไม่ได้**

| user ถาม | ทำไม | gap |
|---|---|---|
| "ขอแนบไฟล์ใบเสนอราคา" | External API ไม่มี endpoint attachment และ object store ยังไม่ตัดสิน | G-04 |
| "แจ้งเตือนฉันตอนมีคนอนุมัติ" | ไม่มี webhook ต้อง poll เท่านั้น | G-07 |
| "ดูสายอนุมัติก่อนยื่นได้ไหม" | `POST /approvals/preview` ไม่ได้เปิดใน external | — |
| "อนุมัติทีเดียวหลายใบ" | `batch-decide` ไม่ได้เปิดใน external | — |

**สิ่งที่บอทต้องทำเมื่อเจอสี่ข้อหลัง:** บอกตรง ๆ ว่าทำผ่านแชทไม่ได้ แล้วชี้ไปหน้าเว็บ
**ห้ามเดาคำตอบ** — ผู้ใช้จะเอาชื่อคนปลอมหรือตัวเลขปลอมไปใช้ต่อ

**สำหรับ G-04 ให้เตือนตั้งแต่ต้น** — หลังเรียก `#2` ถ้า `required_docs` ไม่ว่าง
ให้บอกทันทีว่าประเภทนี้เปิดผ่านแชทไม่จบ อย่ารอให้กรอกครบแล้วค่อยล้มที่ขั้นสุดท้าย

---

## C-23 เมื่อเกิด error {#c-23}

Error ทุกตัวมีรูปแบบเดียว `{ code, message, details }` — **client ต้องแยกกรณีด้วย `code` ไม่ใช่ข้อความ**

| code | HTTP | Aiyara ควรพูดว่า | ทำอะไรต่อ |
|---|---|---|---|
| `UNAUTHORIZED` | 401 | "ตอนนี้เชื่อมต่อระบบคำขอไม่ได้ครับ" | **หยุด** ห้ามตอบด้วยข้อมูลที่จำมา |
| `FORBIDDEN` | 403 | "คุณไม่มีสิทธิ์ทำสิ่งนี้กับคำขอใบนี้ครับ" | เรียก #6 ใหม่แล้วเสนอเฉพาะที่ทำได้ |
| `NOT_FOUND` | 404 | "ไม่พบคำขอเลขที่นี้ครับ" | ถ้าเกิดตอนทุก call → อีเมลใน `X-Acting-User` ไม่มีในระบบ |
| `VALIDATION_FAILED` | 400 | "ข้อมูลที่ส่งไปยังไม่ถูกรูปแบบครับ" | อ่าน `details[].field` แล้วถามซ้ำเฉพาะฟิลด์นั้น |
| `REQ_FIELD_MISSING` | 422 | "ยังขาด: <ชื่อไทยจาก `details[].reason`>" | ถามเฉพาะที่ขาด **ห้ามถามใหม่ทั้งใบ** |
| `REQ_DOC_MISSING` | 422 | "ต้องแนบ <ชื่อเอกสาร> ซึ่งแนบผ่านแชทไม่ได้ ต้องไปแนบที่หน้าเว็บครับ" | ชี้ไปหน้าเว็บ |
| `REQ_STATE_INVALID` | 409 | "คำขอใบนี้เปลี่ยนสถานะไปแล้วครับ" | เรียก #5 + #6 ใหม่แล้วเสนอตัวเลือกใหม่ |
| `REQ_SUB_CHOICE_REQUIRED` | 409 | "มีคำขอลูกที่ยังไม่จบ จะยกเลิกด้วย หรือให้ทำต่อครับ" | ถามผู้ใช้ แล้วยิง `cancel` ใหม่พร้อม `sub_requests` เป็น `cancel` หรือ `keep` ห้ามเลือกแทน |
| `REQ_TYPE_INACTIVE` | 409 | "ประเภทคำขอนี้ถูกปิดใช้งานแล้วครับ" | เรียก #1 ใหม่ |
| `APV_NOT_YOUR_TURN` | 409 | "ยังไม่ถึงชั้นของคุณ หรือมีคนตัดสินไปแล้วครับ" | เรียก #5 ดูสถานะจริง |
| `IDEMPOTENCY_KEY_REUSED` | 409 | (ไม่ต้องบอกผู้ใช้) | key เดิม body ต่าง — สร้าง key ใหม่ |

**`REQ_FIELD_MISSING` รายงานทุกฟิลด์ที่ขาดพร้อมกัน** ไม่ใช่ทีละอัน
`details[].field` คือคีย์จริง `details[].reason` คือชื่อไทย — ใช้ชื่อไทยคุยกับผู้ใช้ ใช้คีย์ตอนยิงกลับ
ฟิลด์ในตารางรายงานเป็น `lines[2].qty` (แถวที่ 2 คอลัมน์ qty) ไม่ใช่รวบเป็น `lines`

---

## 4.2 Flow ครบ loop — คำขอ PS01 หนึ่งใบตั้งแต่เปิดจนปิด

```mermaid
sequenceDiagram
  autonumber
  actor R as สมชาย (ผู้ขอ)
  participant A as Aiyara
  participant S as core-service
  actor V as ชนะกุล (ผู้รับเรื่อง)
  actor P as หัวหน้า (ผู้อนุมัติ)

  Note over R,A: ── ขั้นเปิดคำขอ ──
  R->>A: "ขอเปิดคำขอ Pre-Sales"
  A->>S: #1 GET request-types?q=pre-sales
  A-->>R: ตาราง §5.1 — PS01 ขอ Pre-Sales/Solution Design
  R->>A: "1"
  A->>S: #2 GET request-types/PS01/form
  A-->>R: รายการฟิลด์ §5.2 (6 ข้อ บังคับ 3)
  R->>A: กรอกครบ
  A-->>R: การ์ดทวน §5.3
  R->>A: "ยืนยัน"
  A->>S: #3 POST requests (+Idempotency-Key)
  S-->>A: status=submitted · REQ-OSD-PS01-26090003
  A-->>R: การ์ดผลลัพธ์ §5.4 พร้อมเลขที่

  Note over V,A: ── ขั้นรับเรื่องและทำงาน ──
  V->>A: "มีงานเข้าไหม"
  A->>S: #4 GET requests?view=incoming
  A-->>V: ตาราง §5.5 — 1 ใบรอรับ
  V->>A: "รับเรื่อง REQ-OSD-PS01-26090003"
  A->>S: #6 GET .../actions → [receive, comment]
  A->>S: #7 POST .../actions/receive
  S-->>A: status=in_progress · SLA เริ่มนับ
  A-->>V: รับเรื่องแล้ว กำหนดเสร็จ 23 ก.ย. 2569

  V->>A: "ทำเสร็จแล้ว"
  A->>S: #2 GET .../form → receiver_form_schema
  A-->>V: ขอสรุปผลงาน
  V->>A: "ส่ง solution design และ BOM แล้ว"
  A->>S: #7 POST .../actions/complete
  S-->>A: status=pending_approval (type นี้มี matrix)
  A-->>V: ส่งตรวจแล้ว รอผู้อนุมัติ

  Note over P,A: ── ขั้นอนุมัติ ──
  P->>A: "มีอะไรรอฉันอนุมัติ"
  A->>S: #4 GET requests?view=approver
  A->>S: #5 + #6 GET รายละเอียด + actions
  A-->>P: สรุปสาระครบ + 3 ตัวเลือก
  P->>A: "อนุมัติ"
  A->>S: #7 POST .../actions/approve
  S-->>A: status=approved
  A-->>P: อนุมัติแล้ว รอผู้ขอปิดเรื่อง

  Note over R,A: ── ขั้นปิด ──
  R->>A: "ปิด REQ-OSD-PS01-26090003"
  A->>S: #6 GET .../actions → [close, cancel, comment]
  A->>S: #7 POST .../actions/close
  S-->>A: status=closed (terminal)
  A-->>R: ปิดคำขอเรียบร้อย
```

**จำนวน API call ตลอด loop:** 13 ครั้ง — #1 ×1 · #2 ×2 · #3 ×1 · #4 ×2 · #5 ×1 · #6 ×3 · #7 ×4

---

## 4.3 กติกาเหล็ก 6 ข้อที่ห้ามละเมิด

1. **ทุกข้อมูลที่พูดถึงระบบต้องมาจาก response ที่เพิ่งเรียกมา** — เลขที่คำขอ ชื่อฟิลด์ ชื่อคน สถานะ จำนวน
   เรียกไม่ได้ → บอกตรง ๆ ว่าเชื่อมต่อไม่ได้ **แล้วหยุด**
2. **ห้ามเสนอ action ที่ไม่ได้มาจาก #6** — เรียกก่อนเสนอทุกครั้ง ผลเปลี่ยนตามสถานะและบทบาท
3. **ทวนก่อนทุก POST ที่เปลี่ยนสถานะ (§5.3)** — ห้ามยิงจนกว่าผู้ใช้ยืนยันในข้อความถัดไป
4. **ส่ง `Idempotency-Key` ทุก POST** — หนึ่ง uuid ต่อหนึ่งเจตนา retry ใช้ค่าเดิม
5. **ห้ามเปลี่ยน `X-Acting-User` กลางบทสนทนา** แม้ผู้ใช้จะขอ
6. **ห้ามให้ผู้ใช้เห็นของภายใน** — JSON ดิบ · ชื่อ endpoint · uuid · error message ดิบ ·
   สถานะแปลเป็นภาษาคนเสมอ · วันที่แปลงเป็นวันที่ไทย · ไม่มีค่าเขียน `—` ห้ามเดา

**อ่านต่อ:** [05-chat-integration.md](05-chat-integration.md) · [06-gap-analysis.md](06-gap-analysis.md)
