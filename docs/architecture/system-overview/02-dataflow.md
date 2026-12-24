# 2. Dataflow ของระบบ

---

## 2.1 ภาพรวมองค์ประกอบ (L0)

```mermaid
graph TB
  subgraph clients["ผู้ใช้งาน"]
    U["พนักงาน<br/>(เบราว์เซอร์)"]
    C["พนักงาน<br/>(ห้องแชท)"]
  end

  subgraph chat["ชั้น chat"]
    AI["Aiyara<br/>LLM + system prompt"]
  end

  subgraph fe["Frontend — Next.js App Router"]
    SC["Server Components<br/>lib/api/core.ts"]
    BFF["BFF proxy<br/>/api/app/* · /api/admin/*"]
  end

  subgraph be["Backend — NestJS"]
    US["user-service :3001<br/>auth · org · role · policy"]
    CS["core-service :3002<br/>requests · approvals · SLA · external"]
  end

  KC["Keycloak<br/>OIDC + service account"]
  DB[("PostgreSQL<br/>Prisma")]
  MB["Metabase<br/>reporting schema"]

  U --> SC
  U --> BFF
  C --> AI
  AI -->|"API key rfk_* + X-Acting-User"| CS
  SC --> US
  SC --> CS
  BFF --> US
  BFF --> CS
  US <--> KC
  CS -->|"GET /internal/policy/resolve"| US
  CS -->|"GET /internal/principal/resolve-by-email"| US
  US --> DB
  CS --> DB
  MB -.->|read-only| DB
  CS -->|signed embed url| MB
```

**เส้นที่ต้องสังเกต**
- Aiyara **ไม่ผ่าน frontend เลย** — ยิงตรงเข้า core-service ที่ `/api/v1/external/*`
- core-service **ไม่ verify token เอง** ทุกครั้งต้องถาม user-service เพื่อสร้าง `Principal` (cache ~60 วินาที)
- Metabase อ่าน DB ผ่าน schema `reporting` แบบ read-only ไม่แตะ core-service

---

## 2.2 เส้นทางเว็บ (web path)

```mermaid
sequenceDiagram
  autonumber
  participant B as เบราว์เซอร์
  participant P as proxy.ts<br/>(middleware)
  participant R as BFF route<br/>/api/app/[...path]
  participant C as core-service
  participant U as user-service
  participant D as PostgreSQL

  B->>P: GET /pages/requests/abc
  alt ไม่มี access_token cookie
    P-->>B: 302 → /api/auth/login (PKCE)
  end
  B->>R: fetch /api/app/requests/abc
  Note over R: อ่าน access_token จาก httpOnly cookie<br/>ใส่ X-Company-Id จาก cookie เท่านั้น<br/>ไม่เชื่อ header จาก client
  R->>C: GET /api/v1/requests/abc<br/>Authorization: Bearer …
  C->>U: GET /internal/policy/resolve
  U->>D: อ่าน role · permission · org closure · scope
  U-->>C: Principal
  Note over C: PolicyGuard — deny by default<br/>CompanyGuard — pin บริษัท<br/>visibleRequestsWhere — จำกัดแถวที่เห็น
  C->>D: SELECT … WHERE (visibility)
  D-->>C: rows
  Note over C: SensitiveFieldInterceptor<br/>ลบคีย์ที่ไม่มีสิทธิ์อ่าน (SCOPE-04)
  C-->>R: 200 JSON
  R-->>B: 200 JSON (pass-through status/body)
```

**คุณสมบัติที่ต้องรู้**
- BFF เป็น **dumb pipe** โดยเจตนา — ไม่ตัดสินใจสิทธิ์เอง อำนาจจริงอยู่ที่ `PolicyGuard` ใน backend
- token ไม่เคยถึง JavaScript ฝั่ง client — อยู่ใน httpOnly cookie ทั้งหมด
- ของนอกขอบเขตบริษัทตอบ **404 ไม่ใช่ 403** (ไม่บอกว่ามีอยู่)
- ฟิลด์ที่ถูก mask **หายไปจาก response ทั้งคีย์** FE จึงเรนเดอร์ `••••••`

---

## 2.3 เส้นทางแชท (chat path)

```mermaid
sequenceDiagram
  autonumber
  participant H as พนักงาน
  participant A as Aiyara
  participant G1 as RemotePrincipalGuard
  participant K as Keycloak
  participant G2 as ActingUserGuard
  participant U as user-service
  participant S as ExternalService
  participant D as PostgreSQL

  H->>A: "ขอเปิดคำขอ Pre-Sales"
  A->>G1: GET /api/v1/external/request-types<br/>Authorization: Bearer rfk_xxx<br/>X-Acting-User: somchai@osd.co.th
  Note over G1: เห็น prefix rfk_ → หา ApiKey ด้วย sha256(key)<br/>เช็ค active · ไม่หมดอายุ · ไม่ถูก revoke
  G1->>K: client_credentials (INTEGRATION_CLIENT_ID)
  K-->>G1: access token ของ service account
  Note over G1: เขียนทับ Authorization header<br/>→ user-service verify token เป็นที่เดียวเหมือนเดิม
  G1->>U: GET /internal/policy/resolve
  U-->>G1: Principal ของ service account
  Note over G1: PolicyGuard: @ServiceAccountOnly<br/>+ integration.request.create
  G2->>U: GET /internal/principal/resolve-by-email?email=somchai@osd.co.th
  alt ไม่พบอีเมล
    U-->>G2: 404 → ตอบ NOT_FOUND
  end
  U-->>G2: Principal ของคนจริง
  Note over G2: สลับ principal ทั้งตัว<br/>ตั้งแต่บรรทัดนี้ระบบไม่รู้จัก bot อีกเลย
  G2->>S: handler เดียวกับที่เว็บเรียก
  S->>D: query ด้วย visibility ของ somchai
  D-->>S: rows
  S-->>A: JSON
  A-->>H: "เปิดได้ 3 ประเภทครับ …"
```

**ผลของการสลับตัวตน (identity swap)**
| | เห็นเป็นใคร |
|---|---|
| แถวที่มองเห็น | คนจริง (`visibleRequestsWhere`) |
| สิทธิ์ลงมือทำ | คนจริง (`assertMayAct` → `hasAuthority`) |
| ชื่อบน timeline | **คนจริง** ไม่ใช่ชื่อบอท |
| audit log | **คนจริง** |
| SLA | กติกาเดียวกับที่คนกดหน้าเว็บ |
| `Request.source` | `USER` (`SYSTEM` สงวนไว้ให้ `/integrations/requests` ตัวเก่า) |

**สามชั้นการยืนยันตัวตน ทำงานตามลำดับนี้เสมอ**
1. **API key** → พิสูจน์ว่าเป็นระบบภายนอกที่ลงทะเบียนไว้
2. **service account permission** → พิสูจน์ว่าระบบนั้นได้รับอนุญาตให้เปิดคำขอ
3. **acting user** → ตัดสินว่า *ทำอะไรได้บ้าง*

ชั้นที่ 1 และ 2 ตอบว่า "ยิงเข้ามาได้ไหม" · ชั้นที่ 3 ตอบว่า "ทำอะไรได้"
ถ้าชั้นที่ 3 ล้ม (ไม่พบอีเมล) จะได้ `NOT_FOUND` ไม่ใช่ `UNAUTHORIZED` — เป็นความผิดของข้อมูล ไม่ใช่ของ credential

---

## 2.4 State machine ของคำขอ

ที่มา: `services/core-service/src/requests/request-state-machine.ts` (`REQUEST_TRANSITIONS`)

```mermaid
stateDiagram-v2
  [*] --> draft: create

  draft --> submitted: submit (ไม่มี :pre matrix)
  draft --> pending_approval: submit (มี :pre matrix)

  submitted --> in_progress: receive
  submitted --> returned: return

  returned --> submitted: resubmit
  returned --> pending_approval: resubmit (มี :pre)

  in_progress --> on_hold: hold
  on_hold --> in_progress: resume
  in_progress --> returned: return
  in_progress --> completed: complete

  completed --> approved: ไม่มี matrix — ผลงานถือว่าผ่าน
  completed --> pending_approval: มี matrix — ตรวจผลงาน

  pending_approval --> approved: approve (ชั้นหลังงาน)
  pending_approval --> submitted: approve (ชั้นก่อนงาน)
  pending_approval --> in_progress: send_back (ชั้นหลังงาน)
  pending_approval --> returned: send_back (ชั้นก่อนงาน)
  pending_approval --> rejected: reject

  approved --> closed: close (ผู้ขอเท่านั้น)

  draft --> cancelled: cancel
  submitted --> cancelled: cancel
  returned --> cancelled: cancel
  in_progress --> cancelled: cancel
  on_hold --> cancelled: cancel
  pending_approval --> cancelled: cancel
  approved --> cancelled: cancel

  rejected --> [*]
  closed --> [*]
  cancelled --> [*]
```

### เซตของสถานะที่โค้ดใช้จริง

| ค่าคงที่ | สมาชิก | ใช้ทำอะไร |
|---|---|---|
| `TERMINAL_STATUSES` | `rejected` `closed` `cancelled` | จบแล้ว ทำอะไรต่อไม่ได้ |
| `OPEN_STATUSES` | ทุกสถานะยกเว้น 3 ตัวข้างบน (8 ตัว) | ใบลูกในเซตนี้ถูกเตือนตอนใบแม่เสร็จหรือปิด (ไม่กัน) และต้องเลือกตอนยกเลิกใบแม่ |
| `CARRIER_QUEUE_STATUSES` | `OPEN_STATUSES` ลบ `draft` (7 ตัว) | สถานะที่ยังมีคน "ถืองาน" อยู่ |
| `EDITABLE_STATUSES` | `draft` `returned` | แก้ `formData` ได้เฉพาะสองสถานะนี้ |
| `CLOCK_PAUSED_IN` | `returned` `draft` `on_hold` `submitted` | SLA หยุดเดิน |
| `NUMBER_ISSUED_ON` | `submitted` | จุดที่ออกเลขที่คำขอและเริ่มจับเวลา |

**`submitted` อยู่ใน `CLOCK_PAUSED_IN` โดยเจตนา** — เวลารอให้ผู้รับกดรับเรื่องไม่ใช่เวลาทำงานของทีมปลายทาง
ถ้านับ ทีมที่ตอบทันทีจะดูเหมือนทีมที่ปล่อยใบทิ้งไว้อาทิตย์หนึ่ง

### สองส่วนขยายที่ยังรอ PO เซ็น

`request-state-machine.ts` ประกาศไว้เองว่าสามเรื่องนี้ **ไม่ใช่อำนาจของ spec §7.1**:

1. **`on_hold`** (26 ส.ค. 2569) — เพิ่มมารับแถว `ON_HOLD` จาก Excel เดิม
2. **`closed`** (28 ส.ค. 2569) — ต้นฉบับมี 11 สถานะ ระบบมี 10 การยุบ `CLOSED` เข้า `completed` จะลบความต่างที่แผนกใช้จริง
3. **อนุมัติหลังทำงาน** (28 ส.ค. 2569) — §7.1 เรียง `pending_approval → approved → in_progress` (ขออนุญาตก่อนเริ่ม)
   แต่ log จริงของแผนกทำกลับกัน และ 18 จาก 40 ประเภทไม่มีชั้นอนุมัติเลย
   ตั้งแต่ 1 ก.ย. 2569 รองรับ **ทั้งสองแบบพร้อมกัน** ผ่าน matrix `request:<CODE>:pre` (ก่อนงาน) และ `request:<CODE>` (หลังงาน)

**อย่าอ้าง §7.1 หรือ §8.1 สำหรับสามข้อนี้** ถ้า PO ไม่เซ็น สิ่งที่ต้องถอนคือตาราง transition,
enum `on_hold`/`closed`, รายการใน `CLOCK_PAUSED_IN`, คอลัมน์ ticket บน `Request` และ migration สามตัว

---

## 2.5 ข้อมูลที่เกิดขึ้นข้างเคียงตอนคำขอเดิน

```mermaid
graph LR
  A["POST /requests<br/>create"] --> R1["Request<br/>status=draft"]
  R1 --> B["submit"]
  B --> N["DocNumberCounter<br/>ล็อกแถว → requestNo"]
  B --> S["SlaClock<br/>startedAt · dueAt"]
  B --> AC["ApprovalCase + Steps<br/>ถ้ามี :pre matrix"]
  B --> E1["RequestEvent seq=1"]
  B --> NT["Notification<br/>in_app"]
  B --> AU["AuditLog"]

  R1 --> C["receive / complete / approve …"]
  C --> E2["RequestEvent seq=n<br/>fromStatus → toStatus"]
  C --> S2["SlaClock<br/>pause / resume / stop"]
  C --> AU
```

| ตาราง | เขียนเมื่อไร | คุณสมบัติ |
|---|---|---|
| `RequestEvent` | ทุก action | append-only · `seq` unique ต่อคำขอ · เก็บ `fromStatus`/`toStatus`/`actorId`/`data` |
| `RequestComment` | `comment` | append-only แก้/ลบไม่ได้ |
| `RequestAttachment` | แนบไฟล์ | soft delete ผ่าน `deletedAt` |
| `RequestReturnReason` | `return` | ผูกกับ event ที่ตีกลับ ใช้นับสาเหตุ |
| `DocNumberCounter` | submit | `(companyId, typeCode, yearMonth) → lastSeq` เพิ่มใต้ row lock |
| `SlaClock` | submit / ทุกครั้งที่สถานะเข้า-ออก `CLOCK_PAUSED_IN` | `accumulatedMs` เก็บเวลาที่เดินจริง |
| `ApprovalCase` / `ApprovalStep` | submit (`:pre`) หรือ complete | `snapshotHash` void case เมื่อฟอร์มถูกแก้ (APV-05) |
| `Notification` | domain event | in_app ใช้ได้ · email ยัง block ที่ SMTP |
| `AuditLog` | ทุก write | append-only · เก็บ `before`/`after`/`ip`/`userAgent` |
| `IdempotencyKey` | POST ที่ส่ง `Idempotency-Key` | เก็บ `requestHash` + `response` มี `expiresAt` |

---

## 2.6 ที่มาของ Principal (ใครเห็นอะไร)

```mermaid
graph TD
  KCR["Keycloak realm roles"] -->|KeycloakRoleMapping| UR["UserRole"]
  MAN["admin กด grant ในหน้าจอ"] -->|source=MANUAL| UR
  UR --> RP["RolePermission"]
  RP --> PERM["Principal.permissions"]

  OU["User.orgUnitId"] --> OC["OrgClosure<br/>ancestor/descendant/depth"]
  OC --> LEVEL["Principal.levelUnitIds<br/>(ตาม Role.visibilityLevel)"]
  OU --> LEAD["Principal.ledUnitIds<br/>(OrgUnit.managerUserId)"]
  OUS["OrgUnitScope<br/>ให้สิทธิ์ข้ามสาย"] --> SCOPED["Principal.scopedUnitIds<br/>scopedByPermission"]

  PERM --> W["visibleRequestsWhere()"]
  LEVEL --> W
  LEAD --> W
  SCOPED --> W
  W --> ROWS["แถวที่คนนี้เห็น"]
```

**กติกาที่ห้ามลืม**
- scope grant **ไม่เคยขยาย** สิทธิ์ที่ role ไม่มี — ทุกจุดเช็คเป็น intersection กับ permission ของคนนั้น
- scope grant **ไม่เคยหด** สิทธิ์เช่นกัน — การเป็น requester / receiver / assignee / candidate / delegate / หัวหน้ากลุ่ม ยังทำงานเหมือนเดิม
- `ScopeLevel` (`own`/`team`/…) ถูกถอนเมื่อ 31 ส.ค. 2569 แทนด้วย `Role.visibilityLevel` + permission `request.read.all` ตารางเดิมยังอยู่แต่ไม่ใช้

**อ่านต่อ:** [03-user-matrix.md](03-user-matrix.md)
