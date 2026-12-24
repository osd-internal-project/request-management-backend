# 3. User Matrix ของระบบ

ระบบตัดสินว่า "คนนี้ทำสิ่งนี้ได้ไหม" ด้วย **สองด่านที่ต้องผ่านพร้อมกัน**

```
ด่านที่ 1  PolicyGuard        →  role ของคนนี้ถือ permission นั้นไหม        (ติดตัวคน)
ด่านที่ 2  hasAuthority()     →  คนนี้เป็นอะไรกับคำขอ *ใบนี้*               (ต่อคำขอ)
```

ผ่านด่านเดียวไม่พอ — `receiver` role ถือ `request.complete` แต่ complete ใบที่ตัวเองไม่ได้ถือไม่ได้
และ requester ถือ authority `requester` แต่ถ้า role ไม่มี `request.create` ก็ submit ไม่ได้

---

## 3.0 ผังองค์กรและการตั้งค่า

ส่วนนี้ตอบสามคำถามที่ถามกันบ่อยที่สุดเวลาระบบทำงานไม่ตรงที่คิด

1. **ตั้งค่าตรงไหน แล้วไปเปลี่ยนอะไร** → [B1](#b1)
2. **ทำไมฉันถึงเห็น (หรือไม่เห็น) ใบนี้** → [B2](#b2)
3. **คำขอใบนี้จะไปหาใครอนุมัติ** → [B3](#b3)

---

### B0 · โครงสร้างองค์กร และสิ่งที่แต่ละชั้นถูกใช้ {#b0}

```mermaid
flowchart TB
  CO["<b>บริษัท</b> COMPANY<br/>docPrefix → เลขที่คำขอ<br/>ขอบเขตที่ query ทุกตัวถูกตรึงไว้"]
  DV["<b>ฝ่าย</b> DIVISION"]
  DP["<b>แผนก</b> DEPARTMENT<br/>ทีมผู้รับตั้งต้นของ request type"]
  PS["<b>ตำแหน่ง</b> POSITION<br/>คนสังกัดที่นี่ ไม่ใช่ที่แผนกโดยตรง"]
  US(["ผู้ใช้<br/>User.orgUnitId"])

  CO --> DV --> DP --> PS --> US

  CO -. "managerUserId" .-> HD["<b>หัวหน้ากลุ่ม</b><br/>ตั้งได้ทุกชั้น เลือกจากคนทั้งบริษัท<br/>ไม่จำเป็นต้องเป็นสมาชิกกลุ่มนั้น"]
  DV -. "managerUserId" .-> HD
  DP -. "managerUserId" .-> HD
  PS -. "managerUserId" .-> HD

  US --> OC[("<b>OrgClosure</b><br/>ancestorId · descendantId · depth<br/>materialise ทุกคู่บรรพบุรุษ-ลูกหลาน")]
  OC --> Q1["ancestorsOf() — ไต่ขึ้น<br/>ใกล้ก่อน ตัวเองอยู่ depth 0"]
  OC --> Q2["descendantIdsOf() — กางลง<br/>รวมตัวเอง"]

  Q1 --> U1["สายอนุมัติ supervisor:N"]
  Q1 --> U2["Role.visibilityLevel"]
  Q1 --> U3["listTypes — eligible units"]
  Q1 --> U4["scope grant สืบทอดลงล่าง"]
  Q2 --> U5["ledUnitIds — หัวหน้าเห็นทั้งสาขา"]
  Q2 --> U6["scope grant includeDescendants"]

  classDef lvl fill:#e6ecf9,stroke:#2F4B8F,color:#111
  classDef use fill:#eaf6ee,stroke:#2C7A5B,color:#111
  class CO,DV,DP,PS lvl
  class U1,U2,U3,U4,U5,U6 use
```

**`OrgClosure` คือหัวใจ** — เก็บทุกคู่ (บรรพบุรุษ, ลูกหลาน) พร้อม `depth` ไว้ล่วงหน้า
คำถามว่า *"ใต้กลุ่มนี้มีอะไรบ้าง"* หรือ *"เหนือคนนี้ขึ้นไปมีใคร"* จึงตอบได้ในคิวรีเดียว
ไม่ต้องไล่ `parentId` ทีละชั้น · สร้างใหม่ทั้งบริษัท (ไม่ใช่ทีละแถว) ทุกครั้งที่
สร้างกลุ่ม · ย้ายกลุ่ม (`parent_id` เปลี่ยน) · ลบกลุ่ม — และอยู่ใน transaction เดียวกับการแก้นั้น

> ⚠️ **ลำดับชั้น 4 ชั้นนี้ backend ไม่บังคับ**
> `OrgUnitKind` (`COMPANY DIVISION DEPARTMENT POSITION TEAM`) เป็นแค่ลำดับการประกาศ enum
> ซึ่งมีผลกับ `orderBy: { kind: 'asc' }` เท่านั้น — เรื่องการแสดงผล
> **ไม่มีกฎว่าลูกต้องแคบกว่าพ่อ** เอา `COMPANY` ไปแขวนใต้ `POSITION` ก็ได้
> สิ่งเดียวที่โค้ดตรวจคือ `assertNoCycle` และ `requireSameCompany`
> ค่า default ของ `kind` คือ `TEAM` (ตกทอดจาก demo seed — ผังใหม่ไม่ควรใช้)
>
> **4 ชั้นเป็นธรรมเนียมที่ข้อมูลถือไว้ ไม่ใช่ invariant ที่ระบบค้ำ** — ผังที่ตั้งผิดชั้น
> จะพังเงียบ ๆ ที่ `Role.visibilityLevel` ซึ่งจับคู่ `kind` แบบตรงเป๊ะ ไม่มีการจัดอันดับ

---

### B1 · Setting → ผลที่เกิด {#b1}

ซ้ายคือช่องที่ admin ตั้งค่า (ป้ายไทยตามหน้าจอจริง) ขวาคือพฤติกรรมที่เปลี่ยน
เส้นบอกว่าเปลี่ยน **อย่างไร** ไม่ใช่แค่ว่าเกี่ยวข้อง

```mermaid
flowchart LR
  subgraph ORG["ผังทีมและสิทธิ์ · แท็บผังทีม"]
    O1["หน่วยงานแม่<br/>parent_id"]
    O2["ประเภทหน่วยงาน<br/>kind"]
    O3["หัวหน้า<br/>manager_user_id"]
    O4["จัดสังกัด / ย้ายทีม<br/>org_unit_id"]
    O5["ปิดใช้งานทีม<br/>active"]
  end

  subgraph ROLE["แท็บ Role และ Permission"]
    P1["permission checkbox<br/>permissions[]"]
    P2["ระดับการมองเห็นข้อมูล<br/>visibility_level"]
  end

  subgraph SCOPE["แท็บการมองเห็นข้อมูล"]
    S1["ผู้รับสิทธิ์ (กลุ่ม/บุคคล)<br/>viewer"]
    S2["ปลายทาง + รวมกลุ่มย่อย<br/>target · include_descendants"]
    S3["ทำอะไรได้บ้าง<br/>permissions[]"]
  end

  subgraph TYPE["ประเภทคำขอ"]
    T1["หน่วยงานที่เปิดคำขอนี้ได้<br/>eligible_org_unit_ids"]
    T2["ทีมผู้รับ<br/>receiver_org_unit_id"]
    T3["ฟอร์มผู้ขอ / ผู้รับ<br/>form_schema"]
    T4["SLA + coverage<br/>sla_hours · sla_coverage"]
    T5["เหตุผลตีกลับ<br/>return_reason_codes"]
  end

  subgraph MTX["ตารางอำนาจอนุมัติ"]
    M1["ประเภทงาน<br/>request:CODE vs :pre"]
    M2["หัวหน้าทีม<br/>type=supervisor, up"]
    M3["ตามตำแหน่งงาน<br/>type=org, orgUnitIds, userIds"]
  end

  subgraph HR["เวลาทำการและวันหยุด"]
    H1["เวลาเปิด-ปิด · วันทำงาน · วันหยุด"]
  end

  O1 -->|"สร้าง OrgClosure ใหม่ทั้งบริษัท"| E1["ทุกอย่างที่ไต่ผัง<br/>เปลี่ยนตามทันที"]
  O2 -->|"จับคู่ kind แบบตรงเป๊ะ"| E2["levelUnitIds"]
  O3 -->|"เป็นปลายทางของ supervisor:N"| E3["สายอนุมัติ"]
  O3 -->|"ledUnitIds = subtree ทั้งก้อน"| E4["เห็นงานทั้งสาขา<br/>+ authority *_or_lead"]
  O3 -->|"fallback เมื่อ org level ไม่เลือก userIds"| E3
  O4 -->|"orgUnitId = null → pendingOrgAssignment"| E5["ติดคิวรอจัดสังกัด<br/>เปิดคำขอที่มีเงื่อนไขกลุ่มไม่ได้"]
  O5 -->|"หายจาก picker และ ancestors"| E2

  P1 -->|"PolicyGuard ด่านที่ 1"| E6["เรียก endpoint ได้ไหม"]
  P2 -->|"ไต่หา ancestor kind ตรงเป๊ะ<br/>แล้วเอา subtree ลงมา"| E2
  E2 --> E7["reachableUnitIds<br/>= led ∪ level ∪ scoped"]
  E4 --> E7

  S1 -->|"กลุ่ม: จับกับ unit ตัวเอง<b>และทุก ancestor</b><br/>บุคคล: ไม่สืบทอดเลย"| E8["ใครได้ grant นี้"]
  S2 -->|"กลุ่ม: กาง subtree ถ้าติ๊ก<br/>บุคคล: บังคับไม่กาง"| E9["scopedUnitIds / scopedUserIds"]
  E9 --> E7
  S3 -->|"<b>intersect กับ permission ของ role เสมอ</b><br/>ว่าง = อ่านอย่างเดียว"| E10["scopedByPermission<br/>→ ลงมือทำได้"]

  T1 -->|"เทียบกับ ancestor chain ของผู้ขอ<br/>ไม่มีแถว = ทุกกลุ่มเปิดได้"| E11["listTypes"]
  T2 -->|"ค่าตั้งต้นบนฟอร์ม + receiver_candidates"| E12["ผู้รับเรื่องที่เลือกได้"]
  T3 -->|"assertSubmittable ตรวจ required"| E13["ยื่นผ่านไหม"]
  T4 -->|"H8X7 · H8X5 อ่านเวลาทำการ"| E14["dueAt + escalation"]
  H1 --> E14
  T5 -->|"REQ-04 รหัสนอกรายการถูกปฏิเสธ"| E15["ตีกลับได้ด้วยเหตุผลไหน"]

  M1 -->|"เผยแพร่ :pre = เปิดชั้นก่อนงาน<br/><b>ไม่มีสวิตช์อื่น</b>"| E16["submit ไป submitted<br/>หรือ pending_approval"]
  M2 -->|"ไต่ ancestor ของ chart owner<br/>ข้ามกลุ่มที่ไม่มีหัวหน้า"| E3
  M3 -->|"userIds ถ้ามี · ไม่มีก็หัวหน้ากลุ่ม"| E3

  classDef eff fill:#eaf6ee,stroke:#2C7A5B,color:#111
  class E1,E2,E3,E4,E5,E6,E7,E8,E9,E10,E11,E12,E13,E14,E15,E16 eff
```

#### กติกาสามข้อที่หน้าจอเขียนไว้เอง และห้ามลืม

| กติกา | ข้อความบนหน้าจอ | หมายความว่า |
|---|---|---|
| **scope จำกัดได้ ให้ไม่ได้** | *"สิทธิ์ที่ติ๊กไว้จะมีผลก็ต่อเมื่อ role ของผู้รับสิทธิ์มีสิทธิ์นั้นอยู่แล้ว — ขอบเขตจำกัดให้แคบลงได้ แต่ให้สิทธิ์ใหม่ไม่ได้"* | `if (!actor.permissions.includes(permission)) return false;` — intersect ที่ `available-actions.ts` และ `approvals.service.ts` |
| **scope เพิ่มผู้อนุมัติ ไม่แทนที่** | *"ติ๊กอนุมัติ = เพิ่มผู้อนุมัติทับตาราง ไม่ได้แทนที่ใคร"* | `scopeMayDecide` ถูกถามเป็นอันสุดท้าย และตอบได้แค่ "ใช่" |
| **grant ระดับบริษัท = ทุกคน** | *"ตั้งที่ระดับบริษัทจะมีผลกับทุกคนในบริษัท"* | ฝั่ง viewer จับกับ unit ตัวเอง **และทุก ancestor** |

#### setting นี้มีผลเมื่อไร

| setting | มีผลเมื่อไร | แก้ทับได้ไหม |
|---|---|---|
| ผังทีม — `parent_id` `manager_user_id` `org_unit_id` | **ทันที** (principal cache ~60 วินาที) | ได้ |
| Role — `permissions[]` `visibility_level` | **ทันทีกับ API call ถัดไป** | ได้ · แต่ `code` เปลี่ยนไม่ได้ · role ลบไม่ได้ ปิดใช้งานอย่างเดียว (ROLE-02) |
| Scope grant | **หลัง re-login** — permission cache ผูกกับ token | ได้ (บันทึกทั้งชุด replace ไม่ใช่ patch) |
| Keycloak mapping | **login ถัดไป** — เขียนทับทุกครั้ง (ROLE-03) | ได้ · คนที่ล็อกอินค้างไม่เปลี่ยน |
| ประเภทคำขอ — ทุกช่อง | **คำขอที่ยื่นใหม่เท่านั้น** — ใบที่เดินอยู่ใช้ `typeSnapshot` ณ ขณะยื่น | ได้ · `code` เปลี่ยนไม่ได้ |
| **ตารางอำนาจอนุมัติ** | คำขอที่ยื่นใหม่ — ใบที่เดินอยู่ถือ `matrixVersion` เดิม | ❌ **เผยแพร่แล้วแก้ทับไม่ได้ ต้องสร้างเวอร์ชันใหม่** |
| เวลาทำการ | คำขอที่ยื่นใหม่ | ได้ |

> 📌 หมายเหตุ: ป้ายไทยในผังนี้อ้างอิงหน้าจอ ณ **9 ก.ย. 2569**
> เป็นส่วนที่เก่าเร็วที่สุดของเอกสาร เพราะป้ายเปลี่ยนบ่อยกว่าโค้ด backend

---

### B2 · ทำไมฉันถึงเห็นใบนี้ — 9 เส้นทาง {#b2}

ที่มา: `visibleRequestsWhere()` ใน `libs/share/src/access/access-rules.ts`
**ที่เดียวในระบบที่ตัดสินว่าใครเห็นแถวไหน** (SCOPE-02) — list · single read · dashboard count ผ่านตัวนี้หมด

```mermaid
flowchart TD
  Q(["ฉันเปิดคำขอใบนี้ได้ไหม"]) --> C{"companyId ตรงกับ<br/>บริษัทที่ทำงานอยู่ไหม"}
  C -->|"ไม่ตรง"| N404["<b>404 ไม่ใช่ 403</b><br/>SCOPE-03 ไม่บอกว่ามีอยู่<br/>AND ทุกกรณี ไม่มี level ไหนข้ามได้"]:::no
  C -->|"ตรง"| RA{"มี permission<br/>request.read.all ไหม"}
  RA -->|"มี"| YES1["<b>เห็นทุกใบในบริษัท</b><br/>คืน { companyId } เฉย ๆ<br/>ไม่มี OR เลย · role admin · auditor"]:::yes
  RA -->|"ไม่มี"| OR{"เข้าเงื่อนไข OR<br/>ข้อใดข้อหนึ่งไหม"}

  OR --> G1["<b>ก. เกี่ยวข้องโดยตรง</b>"]:::grp
  G1 --> B1["1 · ฉันเป็นผู้ยื่น<br/>requesterId = me"]:::yes
  G1 --> B2["2 · ใบนี้ถูกส่งให้ฉัน<br/>receiverUserId = me"]:::yes
  G1 --> B3["3 · ฉันกำลังถืองาน<br/>assigneeUserId = me"]:::yes
  G1 --> B4["4 · ชื่อฉันอยู่บนบันไดอนุมัติ<br/>candidateUserIds hasSome [ฉัน, คนที่ฉันคุมแทน]<br/><b>ชั้นไหนก็ได้ ตัดสินไปแล้วก็ยังเห็น</b>"]:::yes

  OR --> G2["<b>ข. ผ่านผังทีม</b><br/>reachableUnitIds ไม่ว่าง"]:::grp
  G2 --> B5["5 · กลุ่มผู้ยื่นอยู่ในกลุ่มที่ฉันเข้าถึง<br/>requesterOrgUnitId ∈ reachableUnitIds"]:::yes
  G2 --> B6["6 · กลุ่มผู้รับอยู่ในกลุ่มที่ฉันเข้าถึง<br/>receiverOrgUnitId ∈ reachableUnitIds"]:::yes

  OR --> G3["<b>ค. ผ่าน grant รายบุคคล</b><br/>scopedUserIds ไม่ว่าง"]:::grp
  G3 --> B7["7 · ผู้ยื่นเป็นคนที่ฉันได้รับ grant<br/>requesterId ∈ scopedUserIds"]:::yes
  G3 --> B8["8 · ผู้รับเป็นคนที่ฉันได้รับ grant"]:::yes
  G3 --> B9["9 · ผู้ถืองานเป็นคนที่ฉันได้รับ grant"]:::yes

  OR -->|"ไม่เข้าเลย"| NO["<b>ไม่เห็น</b><br/>ตอบ 404 เหมือนกัน"]:::no

  B5 & B6 --> RU["<b>reachableUnitIds</b> = union สามทาง<br/>ledUnitIds ∪ levelUnitIds ∪ scopedUnitIds"]:::src
  RU --> R1["ledUnitIds — กลุ่มที่ฉันเป็นหัวหน้า<br/>+ subtree ทั้งก้อน"]:::src
  RU --> R2["levelUnitIds — จาก Role.visibilityLevel<br/>ไต่หา ancestor kind ตรงเป๊ะ แล้วกาง subtree"]:::src
  RU --> R3["scopedUnitIds — จาก OrgUnitScope<br/>ที่ให้กลุ่มฉันหรือคนเหนือฉัน"]:::src

  classDef yes fill:#eaf6ee,stroke:#2C7A5B,color:#111
  classDef no fill:#f8e6e4,stroke:#A93A33,color:#111
  classDef grp fill:#e6ecf9,stroke:#2F4B8F,stroke-width:2px,color:#111
  classDef src fill:#f7eedc,stroke:#9C6B14,color:#111
```

**สี่ข้อควรรู้เวลา debug**

1. **branch 5–9 หายไปจากคิวรีเลยเมื่อ list ว่าง** — ไม่ได้ใส่ `{ in: [] }` ทิ้งไว้ เพื่อให้ query log อ่านง่าย
   ถ้าดู log แล้วไม่เห็น branch พวกนี้ แปลว่าคนนั้นไม่มี unit หรือ grant เลย ไม่ใช่ bug
2. **`request.read.all` เป็นทางลัดที่ตัด OR ทิ้งทั้งหมด** — ไม่ใช่ branch ที่ 10
3. **สายคำขอไม่ใช่ branch** — `tree()` ตรวจใบแม่ด้วยกฎนี้ก่อน แล้ว query ใบลูกด้วย
   `{ ancestorIds: { has: id } }` **โดยไม่มี scope filter** ใบลูกสืบทอดการมองเห็นจากใบแม่โดยการออกแบบ
4. **`scopedActUnitIds` / `scopedActUserIds` ไม่ขยายการอ่าน** — ใช้เฉพาะตอนตัดสินว่า *ทำ* ได้ไหม

#### เห็นแล้วทำได้ไหม — คนละชุดกัน

| | อ่าน | ลงมือทำ |
|---|---|---|
| หัวหน้ากลุ่ม | `ledUnitIds` | `ledUnitIds` (authority `*_or_lead`) |
| `Role.visibilityLevel` | `levelUnitIds` | ❌ **อ่านอย่างเดียวโดยเจตนา** |
| scope grant | `scopedUnitIds` · `scopedUserIds` — ทุก grant | `scopedByPermission[perm]` — เฉพาะ grant ที่ติ๊ก permission นั้น |
| `request.read.all` | ทุกใบในบริษัท | ❌ ไม่ให้ authority อะไรเลย |

**ทุกช่องขวา intersect กับ permission ที่ role ถืออยู่เสมอ** — grant ไม่เคยยื่น permission ที่ role ไม่มี
สิทธิ์ของคนจึงมาจาก role ที่เดียวเสมอ

---

### B3 · คำขอใบนี้จะไปหาใครอนุมัติ {#b3}

ที่มา: `AccessService.approverCandidatesOf()` + `ApprovalsService.resolveLevels()`

```mermaid
flowchart TD
  ST(["ชั้นหนึ่งใน levels[] ของ matrix"]) --> T{"level.type"}

  T -->|"supervisor"| S1["ancestorIdsOf(chartOwner.orgUnitId)<br/>ใกล้ก่อน · ตัวเองอยู่ index 0"]
  S1 --> S2["slice(max(up - 1, 0))<br/>up=1 กลุ่มตัวเอง · up=2 ชั้นเหนือขึ้นไป"]
  S2 --> S3{"slice ว่างไหม"}
  S3 -->|"ว่าง"| EMPTY["[] — ไต่จนหมดผังแล้ว"]:::no
  S3 -->|"ไม่ว่าง"| S4["managersOf(slice)<br/><b>ข้ามกลุ่มที่ไม่มีหัวหน้า ไต่ขึ้นต่อ</b>"]
  S4 --> S5{"เจอหัวหน้าไหม"}
  S5 -->|"เจอ"| S6["เอาคนแรก [heads[0]]"]:::yes
  S5 -->|"ไม่เจอเลย"| EMPTY

  T -->|"org"| O1{"เลือก userIds ไว้ไหม"}
  O1 -->|"เลือก"| O2["ใช้ userIds ทั้งหมด<br/>ใครอนุมัติก็ผ่าน"]:::yes
  O1 -->|"ไม่เลือก"| O3["<b>fallback หัวหน้ากลุ่ม</b><br/>managerUserId ของทุกกลุ่มที่ระบุ"]:::yes

  S6 & O2 & O3 --> F["<b>APV-02</b><br/>กรอง requesterId ออกจากทุกชั้น"]:::warn
  F --> R{"ชั้นนี้เหลือคนไหม"}
  R -->|"เหลือ"| K["บันทึกเป็น ApprovalStep<br/>approverUserId = candidates[0]<br/>candidateUserIds = ทั้งหมด"]:::yes
  R -->|"ไม่เหลือ"| SK{"เป็นชั้นที่ 1 ไหม"}
  SK -->|"ไม่ใช่"| DROP["<b>ข้ามชั้นนี้ทิ้ง</b><br/>ไม่ปล่อยชั้นว่างไว้"]:::warn
  SK -->|"ใช่"| FATAL["<b>ORG_SUPERVISOR_MISSING</b><br/>'ยังไม่มีหัวหน้าในผังทีม<br/>กรุณาติดต่อผู้ดูแลระบบ'<br/>submit ล้มทั้งใบ"]:::no

  classDef yes fill:#eaf6ee,stroke:#2C7A5B,color:#111
  classDef no fill:#f8e6e4,stroke:#A93A33,color:#111
  classDef warn fill:#f7eedc,stroke:#9C6B14,color:#111
```

#### สองคน คนละบทบาท — จุดที่เคยพลาดมาแล้ว

| | ใช้ทำอะไร |
|---|---|
| **chart owner** (`chart_owner_user_id ?? requesterId`) | เป็นคนที่ `supervisor:N` **ใช้ผังไต่ขึ้น** |
| **requester** | เป็นคนที่ **APV-02 กรองออก** จากทุกชั้น |

สองค่านี้เคยเป็นค่าเดียวกันจนถึง **1 ก.ย. 2569** ซึ่งทำให้งานของ Marketing
วิ่งไปหาผู้จัดการของ Sales

#### ตัวอย่างเดินจริง

ผัง: `บริษัท OSD` → `ฝ่ายขาย (หัวหน้า: คุณเอ)` → `แผนก Getter (ไม่มีหัวหน้า)` → `ตำแหน่ง AE (ไม่มีหัวหน้า)`
ผู้ขอ: คุณบี สังกัดตำแหน่ง AE · matrix ชั้นเดียว `{ type: 'supervisor', up: 1 }`

```
ancestorIdsOf(AE)  →  [AE, Getter, ฝ่ายขาย, OSD]      ใกล้ก่อน
slice(max(1-1,0))  →  [AE, Getter, ฝ่ายขาย, OSD]      up=1 ไม่ตัดอะไรเลย
managersOf(...)    →  AE ไม่มีหัวหน้า → ข้าม
                      Getter ไม่มีหัวหน้า → ข้าม
                      ฝ่ายขาย → คุณเอ  ✓
heads[0]           →  คุณเอ
APV-02             →  คุณเอ ≠ คุณบี  →  ผ่าน
ผล                 →  ApprovalStep 1 · approverUserId = คุณเอ
```

**กลุ่มที่ไม่มีหัวหน้าไม่หยุดการค้นหา — ไต่ขึ้นต่อ** ถ้าคุณเอไม่มีเลยทั้งผัง จะได้ `[]`
และเพราะเป็นชั้นที่ 1 จะกลายเป็น `ORG_SUPERVISOR_MISSING` — submit ไม่ผ่าน

> ⚠️ **ตอนนี้ `User.supervisorUserId` ว่างทั้งระบบ** (73 ผู้ใช้) → บันไดแบบ `supervisor`
> resolve ไม่ได้เลย ทางแก้ที่ใช้ได้ทันทีคือใช้ `{ type: 'org', orgUnitIds }` ซึ่งอาศัย
> `OrgUnit.managerUserId` ที่มีข้อมูลแล้ว — ดู [G-12](06-gap-analysis.md#g-12)

#### ลำดับตัดสินตอนกดปุ่ม

```
1. เป็น candidate ของ step ที่ pending อยู่ตอนนี้ไหม        → ใช่ ผ่าน
2. มี delegation ที่ active อยู่ไหม                          → เช็ค *ตอนนี้* ไม่ใช่ตอนยื่น
                                                              sub-delegation ห้าม
3. มี scope grant ที่พก approval.decide และครอบใบนี้ไหม      → ถามท้ายสุด ตอบได้แค่ "ใช่"
4. ไม่เข้าข้อไหนเลย                                          → APV_NOT_YOUR_TURN
```

**delegation resolve ตอนตัดสิน ไม่ใช่ตอนยื่น** — งานที่ค้างอยู่แล้วจึงถูก route ใหม่ได้
ประวัติเก็บทั้ง `approverUserId` (คนที่บันไดระบุ) และ `decidedByUserId` (คนที่กดจริง)

---

## 3.1 Role × Permission

ที่มา: `libs/prisma/seed.ts` (`ROLES`) และ `libs/share/src/policy/permissions.ts` (`PERMISSIONS`)
9 role · 36 permission (v1.2 มี 26 — CRM ของ v1.3 เพิ่มมา 10 แถวล่าง)

| permission | employee | team_lead | dept_manager | executive | cfo | ceo | receiver | admin | auditor |
|---|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|
| `request.create` | ● | ● | ● | | | | ● | | |
| `request.read` | ● | ● | ● | ● | ● | ● | ● | ● | ● |
| `request.read.all` | | | | | | | | ● | ● |
| `request.cancel.own` | ● | ● | | | | | ● | | |
| `request.cancel.any` | | | ● | | | | | | |
| `request.complete` | ● | | | | | | ● | | |
| `request.return` | ● | ● | ● | | | | ● | | |
| `request.hold` | ● | | | | | | | | |
| `request.sensitive.read` | | | ● | ● | ● | ● | ● | | ● |
| `approval.decide` | ● | ● | ● | ● | ● | ● | | | |
| `approval.delegate` | | ● | ● | ● | ● | ● | | | |
| `approval.history.read` | | | ● | ● | ● | ● | | | ● |
| `report.request.read` | | | ● | ● | ● | ● | ● | | ● |
| `report.dashboard.read` | | | ● | ● | ● | ● | | | ● |
| `notification.read` | ● | ● | ● | ● | ● | ● | ● | ● | |
| `user.read` | | ● | ● | ● | ● | ● | ● | ● | ● |
| `audit.read` | | | | | | | | ● | ● |
| `admin.role.manage` | | | | | | | | ● | |
| `admin.org.manage` | | | | | | | | ● | |
| `admin.request-type.manage` | | | | | | | | ● | |
| `admin.approval-matrix.manage` | | | | | | | | ● | |
| `admin.sla.manage` | | | | | | | | ● | |
| `admin.bi.manage` | | | | | | | | ● | |
| `admin.identity.manage` | | | | | | | | ● | |
| `crm.customer.read` | ● | ● | ● | ● | | | | ● | ● |
| `crm.customer.read.all` | | | ● | ● | | | | ● | ● |
| `crm.customer.manage` | ● | ● | ● | | | | | | |
| `crm.customer.sensitive.read` | | | ● | ● | | | | | ● |
| `crm.customer.dedup.override` | | | ● | | | | | | |
| `crm.customer.financial.read` | | | ● | ● | | | | | |
| `crm.sales.read` | ● | ● | ● | ● | | | | | |
| `crm.sales.read.all` | | | ● | ● | | | | | |
| `crm.sales.manage` | ● | ● | ● | ● | | | | | |
| `admin.crm.manage` | | | | | | | | ● | |
| `integration.request.create` | | | | | | | | | |
| `integration.approval.create` | | | | | | | | | |

**`visibilityLevel`** (ขอบเขตการมองเห็นเทียบกับตำแหน่งของคนถือ)

| role | visibilityLevel |
|---|---|
| `team_lead` | `TEAM` |
| `department_manager` | `DEPARTMENT` |
| `executive`, `cfo`, `ceo` | `COMPANY` |
| อื่น ๆ | ไม่ตั้ง — เห็นเฉพาะที่เกี่ยวข้องกับตัวเอง |

**สิ่งที่ต้องอ่านจากตารางนี้**

- **`admin` ไม่มี `approval.decide` และ `request.create`** — ผู้ดูแลระบบตั้งค่าได้ แต่ทำงานผ่านบทบาทงานของตัวเองที่ถือคู่
  (กฎแยกหน้าที่ §5.4 ถูกยกเลิก 14 ธ.ค. 2569 ตามการตัดสินของผู้ใช้ — `admin` ดูช่อง `x-sensitive` ได้)
- **`integration.*` ไม่ได้อยู่ใน role ของคนเลยสักตัว** (AUTH-06) — เป็น scope ของ service account เท่านั้น
- **`receiver` เป็น role เดียวนอกจาก `employee` ที่ถือ `request.complete`** — REQ-08 จะไม่มีคนทำเลยถ้าไม่มี role นี้
- `cfo` / `ceo` มีอยู่เพราะ `roleHolders()` ค้นด้วย code เหล่านี้ตรง ๆ ถ้าไม่มี executive จะถูกใช้ตอบแทนทั้งสองชั้น → บันไดสามชั้นจะ resolve เป็นคนเดิมซ้ำ

---

## 3.2 Action × Authority × Transition

ที่มา: `services/core-service/src/requests/available-actions.ts` (`ACTIONS`) — **15 แถวตรงกับโค้ด 1:1**

| # | action | จากสถานะ | ไปสถานะ | authority | scope permission | ฟิลด์ที่ต้องส่ง |
|---|---|---|---|---|---|---|
| 1 | `submit` | `draft` | `submitted` \| `pending_approval` | requester | — | `form_data`✱, `receiver_user_id`✱ |
| 2 | `resubmit` | `returned` | `submitted` \| `pending_approval` | requester | — | `form_data` |
| 3 | `receive` | `submitted` | `in_progress` | **receiver** | — | — |
| 4 | `assign` | ทุกสถานะที่ยังไม่ terminal (8) | ไม่เปลี่ยน | carrier | `request.complete` | `assignee_user_id`✱ |
| 5 | `hold` | `in_progress` | `on_hold` | carrier | `request.hold` | `reason`✱ |
| 6 | `resume` | `on_hold` | `in_progress` | carrier | `request.hold` | `note` |
| 7 | `complete` | `in_progress` | `completed` | carrier | `request.complete` | `receiver_form_data`✱ |
| 8 | `return` | `submitted`, `in_progress` | `returned` | carrier_or_lead | `request.return` | `reason_code`✱, `note` |
| 9 | `approve` | `pending_approval` | `submitted` \| `approved` | decider | — | `note` |
| 10 | `reject` | `pending_approval` | `rejected` | decider | — | `note`✱ |
| 11 | `send_back` | `pending_approval` | `returned` \| `in_progress` | decider | — | `note`✱ |
| 12 | `cancel` | `draft`, `submitted`, `returned`, `in_progress`, `on_hold`, `pending_approval`, `approved` | `cancelled` | requester_or_lead | `request.cancel.any` | `reason`✱, `sub_requests` (✱ เมื่อมีใบลูกค้าง) |
| 13 | `close` | `approved` | `closed` | **requester** | — | `note` |
| 14 | `comment` | ทุกสถานะที่ยังไม่ terminal (8) | ไม่เปลี่ยน | viewer | — | `body`✱ |
| 15 | `create_child` | ทุกสถานะยกเว้น `cancelled`, `rejected` (9) | ไม่เปลี่ยน | party (ผู้ขอ, ผู้รับผิดชอบ, หัวหน้าทีมผู้รับ) | — | `type_code`✱, `form_data`✱, `receiver_user_id`✱ |

✱ = บังคับ

**หมายเหตุที่สำคัญต่อการเขียน client**

- **`create_child` ยิงที่ `POST /external/requests/{ref}/actions/create_child` ได้ 400 เสมอ**
  แถวนี้มีไว้บอกว่า "แตกใบลูกได้" เท่านั้น วิธีสร้างจริงคือ `POST /external/requests` พร้อม `parent_request_id`
- แถว `cancel` **ไม่ได้เขียนสถานะต้นทางด้วยมือ** — derive จาก `statusesLeadingTo('cancelled')`
  เคยเขียนมือแล้วผิด (อ้างว่า `completed` ยกเลิกได้ ซึ่ง `assertTransition` จะปฏิเสธ)
- `to` ที่มีสองค่าไม่ใช่ความกำกวม แต่เป็นการแตกตาม configuration — มี matrix หรือไม่มี
- spec `actionsRespectTransitions` เดินทุกแถวและ fail ถ้าปลายทางไม่อยู่ใน `REQUEST_TRANSITIONS[from]`
  → ตารางนี้กับ state machine ไม่มีทางเพี้ยนจากกัน

---

## 3.3 Authority — คำนิยามที่ใช้ตัดสินจริง

ที่มา: `hasAuthority()` — **การ implement ที่เดียวในระบบ** ทั้ง `GET .../actions` และ `assertMayAct` เรียกตัวเดียวกัน
รายการที่ตอบไปกับ handler ที่ทำจริงจึงเถียงกันเองไม่ได้

| authority | เป็นจริงเมื่อ |
|---|---|
| `requester` | `actor.userId === request.requesterId` |
| `receiver` | `actor.userId === request.receiverUserId` — **แคบกว่า carrier โดยเจตนา** scope grant เข้าไม่ถึง |
| `carrier` | เป็น receiver **หรือ** assignee **หรือ** ถือ scope grant ที่ครอบคำขอนี้พร้อม permission ที่ระบุในแถว |
| `carrier_or_lead` | carrier **หรือ** เป็นหัวหน้าของ org unit ที่คำขอสังกัด |
| `requester_or_lead` | requester **หรือ** หัวหน้ากลุ่ม |
| `decider` | เป็น candidate ของ step ที่ `pending` **อยู่ตอนนี้** เท่านั้น (`stepNo === currentStep`) |
| `viewer` | จริงเสมอ — การเปิดคำขอได้เป็นคำตัดสินของ `visibleRequestsWhere` ไปแล้วก่อนถึงตรงนี้ |

**ทำไม `receive` ไม่ให้ scope grant แทน:** การรับเรื่องคือการที่คนคนหนึ่งยอมรับงานเข้าคิวตัวเอง
grant ที่รับแทนได้เงียบ ๆ จะดึงใบออกจากคิวเขาโดยเขาไม่รู้

**`decider` ดูเฉพาะ step ปัจจุบัน:** คนที่ชื่ออยู่ step 3 ไม่มีอะไรต้องทำระหว่าง step 2 ยัง pending

---

## 3.4 การมองเห็น (visibility)

> ตารางนี้เป็นสรุปกลไก · เส้นทางจริงทั้ง 9 เส้นและลำดับการตัดสินอยู่ที่ [B2](#b2)

| กลไก | ให้เห็นอะไร | ที่มา |
|---|---|---|
| เกี่ยวข้องโดยตรง | ใบที่ตัวเองเป็น requester / receiver / assignee / candidate ของ approval step / delegate | `visibleRequestsWhere` |
| `Role.visibilityLevel` | `TEAM` → ทีมตัวเองและใต้ลงไป · `DEPARTMENT` → ทั้งฝ่าย · `COMPANY` → ทั้งบริษัท (คำนวณจาก `OrgClosure`) | `access-rules.ts` |
| `ledUnitIds` | กลุ่มที่ตัวเองเป็น `managerUserId` | `OrgUnit.managerUserId` |
| `OrgUnitScope` | สิทธิ์ข้ามสายงานที่ admin ให้เป็นราย ๆ — ระบุได้ว่าให้เห็นอย่างเดียวหรือให้ทำอะไรได้ด้วย | `PUT /admin/org-units/:id/scopes` |
| `request.read.all` | ทุกใบในบริษัทที่ active | permission |
| สายคำขอ | **ไม่ใช่กฎ visibility** — `tree()` ตรวจใบแม่ด้วย `visibleRequestsWhere` ก่อน แล้วค่อย query ใบลูกด้วย `{ ancestorIds: { has: id } }` **โดยไม่มี scope filter** ใบลูกจึงสืบทอดการมองเห็นจากใบแม่โดยการออกแบบ | `requests.service.ts` `tree()` |

**`SCOPE_PERMISSIONS` — permission 5 ตัวที่ scope grant พกได้**

| permission | ปลดล็อก action |
|---|---|
| `request.complete` | `assign`, `complete` |
| `request.hold` | `hold`, `resume` |
| `request.return` | `return` |
| `request.cancel.any` | `cancel` |
| `approval.decide` | เป็น decider เพิ่มบน step ที่ pending |

**`receive` ไม่อยู่ในตารางนี้และไม่มีวันอยู่** — `ACTIONS` ให้ `scopePermission: null`
scope grant จึงเข้าไม่ถึงเลยไม่ว่าจะติ๊กอะไร

**ที่จงใจไม่ให้ grant พก:** `admin.*` และ `integration.*` (ไม่เกี่ยวกับแถวข้อมูล) ·
`request.create` และ `request.read` (grant พกการอ่านมาให้อยู่แล้ว และการสร้างไม่ได้ทำ *กับ* แถวที่มีอยู่) ·
`request.sensitive.read` (mask ทำที่ response ซึ่ง interceptor ไม่มีแถวให้ทดสอบ grant)

---

## 3.5 หน้าจอ × สิทธิ์ที่ใช้เปิดเมนู

ที่มา: `request-management-frontend/src/app/configs/menu.tsx` (`accessMenuItems`)

| เมนู | path | permission ที่ต้องมี |
|---|---|---|
| งานค้างของฉัน | `/pages` | `request.read` |
| ยื่นคำขอใหม่ | `/pages/requests/new` | `request.create` |
| งานทั้งหมด | `/pages/approvals` | `request.read` |
| รายงานคอขวด | `/pages/reports/bottleneck` | `report.request.read` |
| แดชบอร์ดผู้บริหาร | `/pages/bi/[key]` | `report.dashboard.read` |
| ตารางอำนาจอนุมัติ | `/pages/admin/approval-matrix` | `admin.approval-matrix.manage` |
| ประเภทคำขอ | `/pages/admin/request-types` | `admin.request-type.manage` |
| เวลาทำการ | `/pages/admin/sla` | `admin.sla.manage` |
| ผังทีมและสิทธิ์ | `/pages/admin/org` | `admin.org.manage` |
| ผู้ใช้ | `/pages/admin/users` | `user.read` |
| Audit log | `/pages/admin/audit` | `audit.read` |
| ตั้งค่า BI | `/pages/admin/bi` | `admin.bi.manage` |

ไม่มี session → เมนูว่าง (degrade closed) · เมนูคือความสะดวก ไม่ใช่การควบคุม (ROLE-01) — อำนาจจริงอยู่ที่ backend

---

## 3.6 Matrix สรุป: ใครทำอะไรได้ใน chat

| action ผ่าน chat | ต้องเป็น | ต้องถือ permission | หมายเหตุ |
|---|---|---|---|
| เปิดคำขอ | ตัวเอง | `request.create` | + type ต้องเปิดให้ org unit นั้น |
| รับเรื่อง | receiver ของใบนั้น | `request.complete` | คนอื่นแทนไม่ได้ |
| มอบหมาย / พัก / ทำต่อ / ทำเสร็จ | carrier | `request.complete` / `request.hold` | |
| ตีกลับ | carrier หรือหัวหน้ากลุ่ม | `request.return` | ต้องใช้ `reason_code` ของ type นั้น |
| อนุมัติ / ไม่อนุมัติ / ส่งกลับ | decider ของ step ปัจจุบัน | `approval.decide` | อนุมัติใบตัวเองไม่ได้ |
| ยกเลิก | requester หรือหัวหน้ากลุ่ม | `request.cancel.own` / `.any` | |
| ปิดคำขอ | requester | `request.create` | จาก `approved` เท่านั้น |
| คอมเมนต์ | ใครก็ได้ที่เห็นใบนี้ | `request.read` | |

**ข้อควรระวังสำหรับ chat:** role อ่านจาก cache ตอน login เว็บครั้งล่าสุด
คนที่เพิ่งได้ role ใหม่ใน Keycloak ต้องเข้าเว็บหนึ่งครั้งก่อน Aiyara จึงจะเห็น role นั้น (G-11)

**อ่านต่อ:** [04-chat-workflow.md](04-chat-workflow.md)
