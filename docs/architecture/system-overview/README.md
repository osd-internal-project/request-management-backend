# ภาพรวมระบบ Request Form Service + Chat Aiyara

เอกสารชุดนี้เขียนให้ **นักพัฒนาเห็นภาพรวมของระบบ ณ ตอนนี้** และเห็นว่า
**ผู้ใช้ทำอะไรกับ chat ได้บ้างจึงจะเดิน requirement ครบ loop**

> ทุกข้อเท็จจริงอ้างจากโค้ดที่รันอยู่จริง ณ **9 ก.ย. 2569** ไม่ใช่จากแผน
> ที่ใดขัดกับเอกสารเก่า เอกสารชุดนี้ยึดโค้ดเป็นคำตอบและบันทึกความขัดแย้งไว้ใน gap analysis

---

## สารบัญ

| ไฟล์ | ตอบคำถามอะไร |
|---|---|
| **[01-use-cases.md](01-use-cases.md)** | ระบบทำอะไรได้บ้าง — 42 use case แยกตาม actor พร้อมบอกว่า chat ทำได้หรือยัง |
| **[02-dataflow.md](02-dataflow.md)** | ข้อมูลไหลอย่างไร — เส้นทางเว็บ vs เส้นทางแชท · state machine · ที่มาของสิทธิ์ |
| **[03-user-matrix.md](03-user-matrix.md)** | ใครทำอะไรได้ — **ผังองค์กร · setting→ผล · 9 เส้นทาง visibility · สายอนุมัติ** · role×permission · action×authority |
| **[04-chat-workflow.md](04-chat-workflow.md)** | **user พิมพ์อะไร chat ตอบอะไร ยิง endpoint ไหน** — **ผังบทสนทนา A1–A8** · 23 scenario · flow ครบ loop |
| **[05-chat-integration.md](05-chat-integration.md)** | เชื่อม chat กับระบบเชิงข้อมูล — 8 เครื่องมือ · auth 3 ชั้น · error · checklist |
| **[06-gap-analysis.md](06-gap-analysis.md)** | ต่อ chat แล้วยังขาดอะไร — 14 gap พร้อมหลักฐานในโค้ดและข้อเสนอ |

**เริ่มอ่านจากไหนดี**
- อยากเข้าใจระบบทั้งก้อน → 01 → 02 → 03
- จะเขียน chat client → 04 → 05 → 06
- จะตัดสินใจว่าทำอะไรต่อ → 06 อย่างเดียวพอ

---

## ระบบคืออะไร ใน 10 บรรทัด

**Request Form Service** — ระบบคำขอภายในองค์กร ที่พนักงานเปิดคำขอให้ทีมอื่นทำงานให้
คำขอเป็น **ticket**: มีคนขอ · มีคนที่ถูกระบุชื่อให้รับ · คนนั้นรับแล้วทำงาน (แตกเป็นคำขอย่อยได้) ·
เสร็จแล้วผลงานถูกตรวจ · แล้วคนที่ขอเป็นคนปิด

**ประเภทคำขอไม่ได้ hard-code** — ฟอร์ม เอกสารที่ต้องแนบ เหตุผลการตีกลับ SLA และบันไดอนุมัติ
เป็น configuration ทั้งหมด เพิ่มประเภทที่ 41 แล้วทั้ง API และหน้าเว็บรองรับทันทีโดยไม่ต้องแก้โค้ด

**Aiyara** คือ chatbot ที่ขับระบบนี้แทนหน้าเว็บ ผ่าน External API บนพอร์ตของตัวเอง
(request 11 · CRM 79 · approval 1 operation) หรือผ่าน MCP tool 26 ตัวที่ generate จากสเปกชุดเดียวกัน
โดย **สวมตัวตนของคนจริง** — timeline audit log สิทธิ์ และ SLA ทำงานเหมือนคนกดหน้าเว็บทุกประการ

---

## สถาปัตยกรรม

```
Frontend (Next.js App Router)          Backend (NestJS yarn workspaces)
├── Server Components → backend        ├── user-service  :3001
├── BFF /api/app/*, /api/admin/*       │   auth (Keycloak PKCE) · org · role · policy
└── token อยู่ใน httpOnly cookie        ├── core-service  :3002
                                       │   requests · approvals · SLA · notification · BI
Aiyara chat ──────────────────────────▶│   external API  ← ตรงเข้าที่นี่ ไม่ผ่าน frontend
                                       ├── libs/share   guards · policy · errors
                                       └── libs/prisma  schema เดียวทั้ง repo
```

- **PostgreSQL + Prisma** · schema เดียวใช้ร่วมทุก service
- **Keycloak** เป็นเจ้าของตัวตน — ไม่มีที่ใดในระบบรับ password
- **Metabase** อ่าน schema `reporting` แบบ read-only สำหรับแดชบอร์ดผู้บริหาร
- core-service ไม่ verify token เอง — ถาม user-service ผ่าน `/internal/policy/resolve` (cache ~60 วินาที)

---

## ตัวเลขสำคัญ

| | จำนวน | ที่มา |
|---|---|---|
| สถานะของคำขอ | **11** | `RequestStatus` ใน `schema.prisma` |
| action ในระบบ | **15** | `ACTIONS` ใน `available-actions.ts` |
| authority ต่อคำขอ | **7** | `Authority` ใน `available-actions.ts` |
| permission | **26** | `PERMISSIONS` ใน `libs/share/src/policy/permissions.ts` |
| system role | **9** | `ROLES` ใน `libs/prisma/seed.ts` |
| External API endpoint | **8** | `external.controller.ts` |
| chat scenario ที่เอกสารนี้ครอบคลุม | **23** | [04-chat-workflow.md](04-chat-workflow.md) |
| ผังในเอกสารชุดนี้ | **21** | mermaid ทั้งหมด |
| gap ที่ยังเปิดอยู่ | **14** | [06-gap-analysis.md](06-gap-analysis.md) |

---

## สามข้อที่ต้องรู้ก่อนแตะโค้ดส่วนนี้

**1. สิทธิ์มีสองด่าน ต้องผ่านพร้อมกัน**
`PolicyGuard` (permission ติดตัวคน) และ `hasAuthority()` (บทบาทต่อคำขอใบนั้น)
`hasAuthority` มี implementation เดียวในระบบ ทั้ง `GET .../actions` และ `assertMayAct` เรียกตัวเดียวกัน
รายการที่ตอบไปกับ handler ที่ทำจริงจึงเถียงกันเองไม่ได้

**2. ห้ามเดา action — ถาม `GET .../actions` ทุกครั้ง**
enum ใน OpenAPI คือ action ทั้งหมดที่ระบบมี ไม่ใช่ที่ทำได้ตอนนี้
`available-actions.ts` เขียนเหตุผลไว้เอง: *"รายการที่เสนอ action ที่ handler จะปฏิเสธ
แย่กว่าไม่เสนออะไรเลย เพราะได้บอกคนไปแล้วว่าทำได้"*

**3. สามอย่างในระบบยังรอ PO เซ็น**
`on_hold` · `closed` · **การอนุมัติหลังทำงาน**
ทั้งสามไม่อยู่ใน spec §7.1 และ `request-state-machine.ts` ประกาศไว้เองว่าอย่าอ้าง §7.1 หรือ §8.1 กับสามข้อนี้
เอกสารชุดนี้เขียนตามโค้ดที่รันจริง — ถ้า PO ไม่เซ็น ส่วนนั้นต้องแก้ตาม

---

## เอกสารอื่นที่เกี่ยวข้อง

| เอกสาร | เนื้อหา |
|---|---|
| [`../EXTERNAL_API.md`](../../api/EXTERNAL_API.md) | pointer — ฉบับเต็มอยู่ที่ `request-management-backend/docs/api/EXTERNAL_API.md` **reference ที่ละเอียดที่สุด** |
| [`../aiyara-prompt/AIYARA_SYSTEM_PROMPT_V5.md`](../../product/aiyara-prompt/AIYARA_SYSTEM_PROMPT_V5.md) | system prompt ที่วางลง chat platform — **ตัวที่ใช้จริง** (v1–v4 เก็บไว้เทียบ ไม่ต้องใช้) · ฝั่ง CRM อยู่คนละไฟล์ `AIYARA_CRM_SYSTEM_PROMPT_V3.md` |
| [`../SYSTEM_FLOW.md`](../SYSTEM_FLOW.md) | flow ของคำขอฝั่งระบบ (ระวัง §2.2 เลขที่คำขอ — ดู G-14) |
| [`../REQUEST_RAW_STRUCTURE.md`](../request-raw/REQUEST_RAW_STRUCTURE.md) | โครงข้อมูลต้นทางจาก Excel |
| [`../REQUEST_RAW_NOT_MEARGE.md`](../request-raw/REQUEST_RAW_NOT_MEARGE.md) | ข้อมูลต้นทางที่ยัง merge ไม่ได้ — ต้นเรื่องของ G-12 |
| `request-management-backend/docs/spec/ctd-foundation-spec.md` | spec ต้นฉบับ v1.5 · 16 หมวด · 48 requirement code |
| `request-management-backend/docs/spec/spec-coverage.md` | ผลของ `yarn spec:check` — **generated ห้ามแก้มือ** CI fail ถ้า stale |
| `request-management-backend/docs/openapi/external-{request,crm,approval,mcp}.json` | OpenAPI แยกตาม module generate ด้วย `yarn openapi` |

---

## วิธีตรวจว่าเอกสารนี้ยังตรงกับโค้ด

```bash
cd request-management-backend
export PATH="$HOME/.nvm/versions/node/v22.13.0/bin:$PATH"

# 11 สถานะ
grep -A13 'enum RequestStatus' libs/prisma/schema.prisma

# 15 action
grep -oE "action: '[a-z_]+'" services/core-service/src/requests/available-actions.ts | sort -u | wc -l

# 10 endpoint
grep -cE "@(Get|Post)\('" services/core-service/src/external/external.controller.ts

# 36 permission (v1.2 มี 26 — CRM ของ v1.3 เพิ่ม crm.* 9 ตัว + admin.crm.manage)
# หมายเหตุ: grep แบบเดิม `'...',` นับพลาด เพราะสมาชิกตัวสุดท้ายของแต่ละ array ไม่มี comma
sed -n '/export const PERMISSIONS/,/^} as const/p' libs/share/src/policy/permissions.ts \
  | sed -e 's|//.*||' | perl -0pe 's{/\*.*?\*/}{}gs' \
  | grep -oE "'[a-z]+\.[a-z0-9.-]+'" | sort -u | wc -l

# state machine กับตาราง action ยังตรงกัน
yarn workspace @request-management/core-service test -- request-state-machine available-actions

# spec ต้นฉบับยังครอบคลุม
yarn spec:check
```

---

## Presentation

`presentation.html` ในโฟลเดอร์นี้เป็นเวอร์ชันนำเสนอของเอกสารทั้งชุด — เปิดในเบราว์เซอร์ได้เลย
มี state diagram · chat simulator เดินทีละ scenario · ตาราง action ที่กรองตาม authority ได้ · gap board
