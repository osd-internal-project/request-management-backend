# CRM Feature Tree

สำรวจเมื่อ 2026-11-23 จากเมนูซ้ายของ frontend
(`request-management-frontend/src/app/configs/menu.tsx` + ชื่อไทยใน `src/lib/messages.ts`)

อ่านแต่ละบรรทัด: **ชื่อเมนู** · path · สิทธิ์ที่ทำให้เห็นเมนู
ผู้ใช้เห็นเฉพาะเมนูที่ตัวเองมีสิทธิ์ — คนที่เห็นแค่ 3 ส่วนคือยังไม่ได้สิทธิ์ของเมนูอื่น

## สรุปจำนวน

| กลุ่ม | จำนวนเมนู |
|---|---|
| ลูกค้า (CRM) | 13 |
| บริการหลังการขาย | 13 |
| โทรศัพท์ | ปุ่ม 1 ปุ่ม (ไม่ใช่เมนู) + หน้าตั้งค่า 1 หน้า |
| การตลาด (MACOM) | 5 |
| Pricing | 6 |
| ฝ่ายกฎหมาย | 4 |
| Pre-Sales | 1 |
| ตั้งค่าที่เกี่ยวกับ CRM | 5 |
| หน้าสาธารณะ | 2 |

## Tree

```
ระบบ
├── ลูกค้า (CRM) — 13 เมนู
│   ├── ภาพรวม CRM                     /pages/crm              crm.sales.read
│   ├── ทะเบียนลูกค้า                   /pages/customers        crm.customer.read
│   │   ├── สร้าง / แก้ไข / นำเข้าไฟล์ / รวมลูกค้าซ้ำ / แบนเนอร์รออนุมัติเปิดลูกค้าใหม่
│   │   └── แท็บในหน้ารายละเอียด
│   │       ├── ผู้ติดต่อ · บัญชี · สถานที่ · ลูกค้าสาขา · กลุ่มลูกค้า
│   │       ├── โอกาสการขาย · ใบเสนอราคา · ข้อยกเว้นราคา
│   │       └── สัญญา · ใบแจ้งหนี้ · KYC · โครงการ · เวอร์ชันซอฟต์แวร์
│   ├── Portfolio ลูกค้าเดิม (Keeper)    /pages/keeper           crm.customer.read
│   │   └── แผนบัญชี · สุขภาพลูกค้า · รอบทบทวน
│   ├── บริษัทเป้าหมาย (Getter)          /pages/target-accounts  crm.lead.read
│   ├── Lead                            /pages/leads            crm.lead.read
│   │   ├── มุมมองบอร์ด / รายการ / นำเข้าไฟล์
│   │   └── รายละเอียด: ผู้ติดต่อ · ไฟล์ · Focus · Discovery · Proposal
│   │       · รายการเสนอราคา · กิจกรรม · Sales automation · ข้อมูลจากฟอร์มรับเข้า
│   ├── งานของ AI agent                 /pages/agent-records    crm.lead.read
│   ├── บันทึกการเข้าพบ                  /pages/visit            crm.sales.manage
│   ├── งานส่งมอบ                       /pages/handovers        (ทุกคน — เห็นเฉพาะงานของทีมตัวเอง)
│   ├── โอกาสการขาย                    /pages/opportunities    crm.sales.read
│   │   ├── มุมมองบอร์ด / รายการ
│   │   └── รายละเอียด: กิจกรรม + รูป · การเจรจา · สัญญา · ส่งมอบงาน · เบอร์โทร
│   ├── ใบเสนอราคา                      /pages/quotations       crm.sales.read
│   │   └── เลือกสินค้า · margin ของดีล · หน้าพิมพ์ (/print/quotations/[id])
│   ├── ใบสั่งขาย (ส่ง SAP)              /pages/sale-orders      crm.sales.read
│   ├── เป้าและพยากรณ์                  /pages/sales-targets    crm.sales.read
│   └── รายงานยอดขาย                   /pages/reports/sales    crm.sales.read
│
├── บริการหลังการขาย — 13 เมนู
│   ├── ทะเบียนอุปกรณ์ที่ติดตั้ง (+ นำเข้าไฟล์)  /pages/service/assets        service.asset.read
│   ├── สิทธิ์บริการ (ประกัน / สัญญาบริการ)     /pages/service/entitlements  service.asset.read
│   ├── ใบสั่งงานบริการ                       /pages/service/work-orders   service.asset.read
│   │   └── ในใบงาน: ค่าแรงและอะไหล่ · ใบเรียกเก็บ · แบบสำรวจความพึงพอใจ
│   ├── บทสนทนา AI CARE                      /pages/service/care          service.care.manage
│   ├── ตารางเวรนอกเวลา                      /pages/service/on-call       service.asset.read
│   ├── ใบเรียกเก็บงานบริการ (ส่ง SAP)         /pages/service/billing       service.asset.read
│   ├── อัตราค่าแรงเรียกเก็บ                   /pages/service/labour-rates  service.asset.manage
│   ├── แผนบำรุงรักษา (PM)                    /pages/service/pm            service.asset.read
│   ├── เคลมคืนคู่ค้า                         /pages/service/claims        service.asset.read
│   ├── ปัญหาที่เกิดซ้ำ                        /pages/service/problems      service.asset.read
│   ├── รายงานผลบริการ                       /pages/service/reports       service.asset.read
│   ├── ความพึงพอใจลูกค้า                     /pages/service/surveys       service.asset.read
│   └── Customer Portal                      /pages/service/portal        service.asset.read
│       └── เชิญผู้ติดต่อลูกค้า · บทความใน Portal
│
├── โทรศัพท์ — ไม่ใช่เมนู เป็นปุ่มบนสุดของแถบซ้าย
│   ├── แผงโทรศัพท์ D-Callcenter Workspace   ปุ่มบนแถบซ้าย / หน้าต่างแยก /phone   phone.workspace.use
│   │   └── ย้ายหน้าในแอปได้โดยสายไม่หลุด
│   ├── Softphone (รับ-โทรในแอป)            เฉพาะผู้ใช้ที่ admin ผูกเลขต่อให้
│   │   └── รับสายเข้าแล้ววางสาย → ระบบสร้างคำขอ CALL_LOG แล้วเปิดให้
│   ├── เบอร์โทรในหน้าโอกาสการขาย
│   └── ตั้งค่า Softphone (เลขต่อ SIP ต่อผู้ใช้)  /pages/admin/softphone   admin.softphone.manage
│
├── โมดูลที่ต่อกับ CRM (อยู่คนละกลุ่มเมนู)
│   ├── การตลาด (MACOM) — 5 เมนู
│   │   ├── แคมเปญ (+ งานอีเวนต์ / ลงทะเบียน)   /pages/campaigns       crm.sales.read
│   │   ├── ปฏิทินคอนเทนต์                                              crm.sales.read หรือ crm.campaign.manage
│   │   ├── คลังแบรนด์และเทมเพลต                                         (ทุกคน)
│   │   ├── ผลแคมเปญถึงรายได้                  /pages/macom/results    crm.campaign.manage หรือ report.dashboard.read
│   │   └── AI SMART — กวาด Lead               /pages/smart            smart.prospect.read หรือ report.dashboard.read
│   ├── Pre-Sales — 1 เมนู
│   │   └── คู่ค้า                                                       presales.solution.read / .manage
│   │       └── workspace โซลูชัน: Requirement · TOR · BOQ · ต้นทุน · Demo · ความเสี่ยง · Scope of Work
│   ├── Pricing — 6 เมนู
│   │   ├── ราคามาตรฐาน · กำหนด Markup · ชุดรายการของ Product           pricing.price.read / .manage
│   │   └── วิเคราะห์ราคาและกำไร · ทะเบียนข้อยกเว้นด้านราคา · ต้นทุนคู่ค้า    pricing.price.read
│   └── ฝ่ายกฎหมาย — 4 เมนู
│       ├── คลังสัญญา · แม่แบบสัญญา                                      legal.contract.read
│       └── แม่แบบช่องลงนาม · ทะเบียนผู้มีอำนาจลงนาม                       esign.manage
│
├── ตั้งค่าที่เกี่ยวกับ CRM (กลุ่ม ผู้ดูแลระบบ)
│   ├── ตั้งค่า CRM                     /pages/admin/crm   admin.crm.manage
│   │   ├── ลูกค้า: มิติการแบ่งกลุ่มลูกค้า · การตรวจลูกค้าซ้ำ · อนุมัติเปิดลูกค้าใหม่
│   │   ├── KYC: KYC และรายชื่อต้องห้าม · Product ที่ต้องยืนยันตัวตน
│   │   ├── การขาย: ใบเสนอราคาและการอนุมัติราคา · เงื่อนไขการค้ามาตรฐาน · เป้าขาย
│   │   │   · การติดตามโอกาสการขาย
│   │   └── ส่งต่องาน: ส่งมอบงานต่อจากฝ่ายขาย · AI SMART ส่งโอกาสเข้าแกน · สัญญา
│   │       · Solution (Pre-Sales)
│   ├── ช่องทางรับคำขอจากลูกค้า (ฟอร์มสาธารณะ / LINE / AI CARE)   admin.request-type.manage
│   ├── อีเมลงานขาย                                              admin.integration.manage
│   ├── LINE ของบริษัท                                           admin.integration.manage
│   └── คิวส่ง SAP (ดูข้อผิดพลาดแล้วกดส่งใหม่)                     admin.integration.manage
│
└── หน้าสาธารณะ (ลูกค้าเปิดเอง ไม่ต้อง login)
    ├── ฟอร์มรับ Lead         /f/lead/[token]
    └── แบบสำรวจความพึงพอใจ   /f/survey/[token]
```

## เมนูของผู้ให้บริการลูกค้าหลังการขาย

ในทีมเรียกตำแหน่งนี้ว่า "CRM" — คนรับเรื่อง เปิดงาน และติดตามจนปิด ไม่ใช่ฝ่ายขาย
ผู้ใช้ที่ตั้งตามชุดนี้: ปฏิภาณ ผาก่ำ

```
ผู้ให้บริการลูกค้าหลังการขาย
├── รับเรื่องจากลูกค้า
│   ├── โทรศัพท์ (ปุ่มบนแถบซ้าย)       phone.workspace.use
│   ├── บทสนทนา AI CARE                service.care.manage
│   └── งานค้างของฉัน / ยื่นคำขอใหม่     request.read / request.create
│
├── ดูข้อมูลลูกค้าก่อนตอบ
│   ├── ทะเบียนลูกค้า (อ่านอย่างเดียว)    crm.customer.read
│   ├── ทะเบียนอุปกรณ์ที่ติดตั้ง         service.asset.read
│   ├── สิทธิ์บริการ                    service.asset.read
│   └── ค้นบทความความรู้                (ทุกคน)
│
├── ทำงานบริการ
│   ├── ใบสั่งงานบริการ                 service.asset.read
│   ├── แผนบำรุงรักษา (PM)              service.asset.read
│   ├── เคลมคืนคู่ค้า                   service.asset.read
│   ├── ตารางเวรนอกเวลา                service.asset.read
│   └── งานส่งมอบให้ทีมบริการ           service.asset.read
│
└── หลังปิดงาน
    ├── ความพึงพอใจลูกค้า               service.asset.read
    ├── ปัญหาที่เกิดซ้ำ                  service.asset.read
    └── Customer Portal                 service.asset.read
```

สิทธิ์ที่ต้องมี 6 ตัว: `service.asset.read` · `service.care.manage` · `crm.customer.read` ·
`phone.workspace.use` · `request.read` · `request.create`

เห็นเพิ่มโดยเลี่ยงไม่ได้ (ผูกกับ `service.asset.read` ตัวเดียวกัน): ใบเรียกเก็บงานบริการ · รายงานผลบริการ
— ถ้าจะซ่อนจากพนักงานทั่วไปต้องแก้โค้ดแยกสิทธิ์ก่อน

เห็นเพิ่มจาก `crm.customer.read`: Portfolio ลูกค้าเดิม (Keeper)

ชุดนี้ไม่รวม: อัตราค่าแรงเรียกเก็บ (`service.asset.manage`) · Lead · บริษัทเป้าหมาย · โอกาสการขาย · ใบเสนอราคา ·
ใบสั่งขาย · เป้าและพยากรณ์ · รายงานยอดขาย · Pricing · MACOM

### ที่ตั้งจริงให้ ปฏิภาณ ผาก่ำ (`patiphanp`) — 2026-11-23

- ให้ role **ทีมบริการ** (`service`) ในบริษัท OSD และ D CALL — เพิ่ม 2 แถวใน `user_roles`
  (id `d70680d5-c47b-43e7-9964-c95ed788a8be` และ `5eee9888-af0c-4f0f-a3b4-00db67060fb6`) ถอนได้ด้วยการลบ 2 แถวนี้
- role เดิมยังอยู่ครบ: พนักงาน · หัวหน้าทีม · ทีมผู้รับคำขอ
- ต่างจากชุดข้างบน 2 จุด:
  - เห็น **อัตราค่าแรงเรียกเก็บ** ด้วย เพราะ role ทีมบริการมี `service.asset.manage`
  - **ยังเห็นเมนูฝ่ายขาย** (Lead, โอกาสการขาย, ใบเสนอราคา ฯลฯ) เพราะมาจาก role พนักงาน / หัวหน้าทีม
    ที่ใช้ร่วมกับคนอื่น — ตัดสินใจปล่อยไว้ก่อน

### ปรับเพิ่มรอบ 2 — 2026-11-23

เมนูหลักที่ต้องเห็น: โทรศัพท์ · ทะเบียนลูกค้า · คู่ค้า · โครงการ · ชุดรายการของ Product · บริการหลังการขายทั้งหมด

| สิ่งที่ทำ | ตาราง | กระทบใคร | ถอนคืน |
|---|---|---|---|
| ย้ายหน่วยจาก RND → **CRM · Customer Relationship** (`OSD-OU0014`) ทั้ง OSD และ D CALL (D CALL เดิมไม่มีหน่วย) | `users`, `user_companies` | ปฏิภาณคนเดียว | ตั้ง `orgUnitId` กลับเป็น `11908817-e56c-4ff7-9935-ccaa6467997b` (OSD) และ `NULL` (D CALL) |
| role ทีมบริการ เห็น**คำขอทั้งบริษัท** (ทุกประเภท ไม่ใช่แค่ TKT) | `scope_rules` 2 แถว (`b499fde7-…`, `3a66a431-…`) | ทุกคนที่ถือ role ทีมบริการ — OSD 4 คน: patiphanp, thanakornc, siripornb, teerawatc | ลบ 2 แถวนี้ |
| ให้สิทธิ์รายคน `presales.solution.read` · `pm.project.read` · `pricing.price.read` | `user_permission_overrides` 6 แถว (3 ตัว × 2 บริษัท) | ปฏิภาณคนเดียว | ใส่ `revokedAt` ให้ 6 แถวนี้ |

เมนูที่ติดมาเกินที่ขอ:
- `pricing.price.read` → เห็น Pricing ครบ 6 เมนู (ราคามาตรฐาน · Markup · ชุดรายการ · วิเคราะห์ราคาและกำไร · ข้อยกเว้นราคา · ต้นทุนคู่ค้า)
- `pm.project.read` → เห็นโครงการทั้งบริษัท และเมนูอื่นในกลุ่มโครงการ

ข้อเท็จจริงที่พบ: ประเภท TKT (ใบสั่งงานบริการ) ไม่ได้ตั้งหน่วยรับเรื่อง ผู้รับเป็นบัญชี `request-admin`
ใบ TKT ใน OSD 30 ใบเป็นข้อมูลจำลองทั้งหมด กระจายอยู่ 3 หน่วย (ESD 17 · Consultant 7 · PA 6)

## หมายเหตุ

- ระดับเมนูและสิทธิ์ตรวจกับโค้ดแล้ว ส่วนรายการย่อยในหน้ารายละเอียด (แท็บ / การ์ด) มาจากชื่อ component
  ยังไม่ได้เปิดดูบนจอจริง ชื่อที่แสดงอาจต่างเล็กน้อย
- การจัดกลุ่มย่อย 4 กลุ่มใต้ "ตั้งค่า CRM" (ลูกค้า / KYC / การขาย / ส่งต่องาน) เป็นการจัดของเอกสารนี้
  บนจอเป็นการ์ดเรียงกัน 13 ใบ
