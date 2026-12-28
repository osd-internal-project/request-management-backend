# นำเข้าข้อมูลเดิม (data migration)

หน้า `/pages/admin/migration` · API `admin/migration/*` · สิทธิ์ `admin.migration.manage` · เริ่ม 14 ธ.ค. 2569

ทางเดียวของการย้ายข้อมูลจากระบบเดิม (Service-D) เข้า Connect the Dot: ผู้ดูแลอัปโหลดไฟล์ `.xlsx` ทีละชนิด
ระบบตรวจทุกแถวก่อน แล้วจึงเขียนจริงเมื่อผู้ดูแลยืนยัน. ไม่มีสคริปต์ SQL และไม่มีทางเข้าอื่น.

## ทำไมไม่ใช้ทางสร้างปกติของแต่ละโมดูล

ทางสร้างปกติออกเลขรัน ยื่นคำขออนุมัติ เริ่ม workflow แจ้งเตือน และเข้าคิวส่ง ERP. ข้อมูลเดิมผ่านเรื่องเหล่านั้นมาแล้วในระบบเดิม
ตัวรับ (`services/core-service/src/migration/handlers/`) จึงเขียนตารางปลายทางเองใน transaction ของแถว และ **ไม่ทำ** สิ่งต่อไปนี้:

| สิ่งที่ไม่เกิด | ผลที่ตั้งใจ |
|---|---|
| เลขรัน | เอกสารใช้เลขเดิม (สัญญา ดีล ใบเสนอราคา ใบสั่งขาย โครงการ); Lead ไม่มี `leadCode` เว้นแต่ไฟล์ให้มา |
| คำขออนุมัติ | ลูกค้าเป็น `approved`; ใบเสนอราคาเข้าตามสถานะในไฟล์ |
| domain event / workflow | Lead ไม่มี `workflowInstanceId`; ไม่มี webhook |
| การแจ้งเตือน | ดีลที่ยังเปิดถูกตั้ง `staleAlertedAt` ไม่ให้ตัวเฝ้าดีลเงียบเตือนย้อนหลัง |
| คิวส่ง ERP | ลูกค้าไม่เข้าคิว; ใบสั่งขาย `erpStatus = skipped` |
| ขั้นรับมอบงาน (PM) | โครงการไม่มีแถว `project_intakes` |

ทุกเรคคอร์ดมี audit `migration.<ชนิด>.imported` และงาน commit มี `migration.job.committed`.

## ขั้นตอนของหนึ่งไฟล์

1. เบราว์เซอร์อ่าน `.xlsx` (แถวแรก = ชื่อคอลัมน์ตามแม่แบบ) แล้วส่งแถวเป็นชุดละ 500 เข้า `migration_job_rows` — backend ไม่รับไฟล์
2. `start dry_run` — ตรวจทุกแถว ไม่เขียนตารางปลายทาง ผลรายแถว: `create` / `skip_duplicate` / `error` + คำเตือน
3. `start commit` — เขียนจากแถวชุดเดิม แถวละ transaction; แถวที่ผิดถูกรายงานแล้วไปต่อ
4. งานที่หยุดกลางทาง (ยกเลิก หรือโปรเซสดับ) เริ่ม commit ต่อได้ — แถวที่สร้างแล้วถูกข้ามเพราะ `migration_refs`

งานทำในโปรเซส core-service ทีละงาน ไม่มี timer. สถานะ: `uploading → queued → running → checked → committed`
(`failed` / `cancelled`). หน้าจอถามความคืบหน้าทุก 1.5 วินาที.

## ชนิดไฟล์และลำดับ

คอลัมน์ของแต่ละชนิดกำหนดที่เดียวคือ `columns` ของตัวรับ; `GET admin/migration/kinds` ส่งให้หน้าจอสร้างแม่แบบ.

| ลำดับ | kind | ปลายทาง | คีย์กันซ้ำ | อ้างถึง |
|---|---|---|---|---|
| 1 | `customers` | customers, customer_external_codes (`legacy`) | `legacy_code` | `head_office_legacy_code` (ในไฟล์เดียวกันได้ ซ้อนหลายชั้นได้) |
| 2 | `customer_contacts` | customer_contacts | `legacy_ref` หรือ ลูกค้า+ชื่อ+โทร+อีเมล | ลูกค้า |
| 3 | `customer_locations` | customer_locations | `legacy_ref` หรือ ลูกค้า+ที่อยู่ | ลูกค้า |
| 4 | `contracts` | customer_contracts | `contract_no` | ลูกค้า |
| 5 | `opportunities` | opportunities | `opportunity_code` | ลูกค้า |
| 6 | `quotations` | quotations | `quotation_no` + `version` | ลูกค้า, ดีล |
| 7 | `quotation_lines` | quotation_lines | ใบเสนอราคา + `line_no` | ใบเสนอราคา |
| 8 | `sale_orders` | sale_orders | `sale_order_no` | ลูกค้า, ดีล, ใบเสนอราคา |
| 9 | `sale_order_lines` | sale_order_lines | ใบสั่งขาย + `line_no` | ใบสั่งขาย |
| 10 | `projects` | projects, project_members | `project_code` | ลูกค้า, สัญญา (ถ้ามี) |
| 11 | `assets` | service_assets, service_entitlements (ประกัน) | `legacy_ref` | ลูกค้า, โครงการ |
| 12 | `leads` | leads | `legacy_ref` | ลูกค้า (ถ้ามี) |
| 13 | `activities` | lead_activities / opportunity_activities / customer_timeline_events | `legacy_ref` หรือ เป้าหมาย+เรื่อง+เวลา | Lead / ดีล / ลูกค้า |

ไฟล์อ้างถึงกันด้วย **รหัสจากระบบเดิม** เท่านั้น. `migration_refs (companyId, entity, legacyRef) → recordId`
เป็นที่จำว่าแถวไหนเข้าแล้ว จึงอัปโหลดไฟล์เดิมซ้ำได้โดยไม่ได้แถวซ้ำ.

## กติกาที่ต้องรู้

- **รหัสลูกค้า** — รหัสจริงมาจาก Odoo (ข้อตัดสิน 14 ธ.ค. 2569) ซึ่งยังไม่มี. ระหว่างนี้ลูกค้าได้รหัสชั่วคราว
  `TMP-<รหัสบริษัท>-<รหัสเดิม>`; รหัสเดิมอยู่ใน `customer_external_codes` system `legacy`. การแทนด้วยรหัส Odoo เป็นงานของตัวเชื่อม Odoo (CD-312)
- **เลขภาษี+สาขาซ้ำกับลูกค้าที่มีอยู่** — ไม่สร้างใหม่ ผูกรหัสเดิมเข้ากับรายที่มีอยู่ ไฟล์ถัดไปจึงอ้างถึงได้
- **เจ้าของงาน / ผู้จัดการโครงการ** — จับคู่ด้วย username, อีเมล หรือชื่อที่แสดง กับสมาชิกของบริษัท. ไม่พบ → "ผู้รับแทน" ที่ระบุตอนสร้างงาน
  พร้อมคำเตือน. โครงการต้องมีผู้จัดการเสมอ (ไม่มีทั้งสองอย่าง = แถวผิดพลาด)
- **ใบเสนอราคา/ใบสั่งขายที่ไม่มีดีล** — ระบบสร้างดีลรองรับ `OPP-MIG-<เลขเอกสาร>`
- **ยอดเงิน** — ใช้ตามไฟล์ ไม่คำนวณใหม่; ยอดหัวไม่เท่าผลรวมบรรทัดเป็นคำเตือนที่บรรทัดสุดท้ายของเอกสาร
- **โครงการไม่มีสัญญาได้** — `projects.contractId` ว่างได้ตั้งแต่ migration `20261214110000_data_migration`
  เพราะสัญญาหนึ่งใบผูกได้โครงการเดียว และโครงการเดิมจำนวนมากอ้างใบสั่งขายไม่ใช่สัญญา. โครงการแบบนี้วางบิลงวดและดึง baseline ใหม่ไม่ได้ (409)
  และหน้าจอแสดงลูกค้าจาก `customerId` ของโครงการเอง
- **Serial ซ้ำ** — สินค้ายังเข้า แต่ Serial ย้ายไปหมายเหตุ (ทะเบียนห้าม Serial ซ้ำในบริษัท)
- **ประกัน** — สินค้าที่มีช่วงประกันครบได้สิทธิ์บริการ `source = migration`; ลูกค้า+โครงการ+ช่วงเดียวกันใช้ใบเดียว
- **วันเวลา** — ไม่มีเขตเวลา = เวลาไทย; รับ `YYYY-MM-DD HH:mm`, ISO, `DD/MM/YYYY` และปี พ.ศ.
- **กลุ่มลูกค้า** (`customer_group`) — ต้องมีค่าในมิติ `type` อยู่ก่อน (ตั้งที่หน้าตั้งค่า CRM); ไม่พบ = คำเตือน ลูกค้าเข้าโดยไม่มีกลุ่ม

## ตัวแปลงไฟล์ Service-D

อยู่นอก repo: `Connect the dot/migration-data/convert-serviced-to-templates.py` — อ่านข้อมูลที่แมปไว้เมื่อ 30 พ.ย. 2569
และไฟล์สินค้า-โครงการ 3 ธ.ค. 2569 แล้วเขียนไฟล์ตามแม่แบบลง `migration-data/templates-20261214/`.

## สิ่งที่ยังไม่ทำ

- แทนรหัสชั่วคราวด้วยรหัสจาก Odoo และส่งลูกค้าขึ้น Odoo (CD-312)
- ย้อนการนำเข้าทั้งงานจากหน้าจอ — ปัจจุบันทำได้ด้วยการลบตาม `migration_refs.jobId` โดยผู้ดูแลฐานข้อมูลเท่านั้น
- Tickets และ SO_Serials ของ Service-D
