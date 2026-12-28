# เปลี่ยนรหัสสิทธิ์ `request.complete` เป็น `request.work`

28 ธ.ค. 2569 · สิทธิ์ดำเนินการคำขอ: รับเรื่อง โอนงาน ไปขั้นถัดไป กรอกฟอร์มผู้รับและฟอร์มของขั้น แนบไฟล์ผลงาน ทำเสร็จ
คู่ของกุญแจ API เปลี่ยนด้วย: `integration.request.complete` → `integration.request.work` ตัวกุญแจใช้อันเดิมได้

## ขึ้น

| ขั้น | ทำ | ตรวจ |
|---|---|---|
| 0 | สำรองฐาน แล้วรัน `check.sql` | จดจำนวน `old` |
| 1 | ลง `libs/prisma/migrations/20261228100000_request_work_permission/migration.sql` | `check.sql`: `new` = `old`, `missing_new` = 0 ทุกแถว |
| 2 | deploy `user` → `core` → `external` → `frontend` | รับเรื่อง โอนงาน ทำเสร็จ ด้วยบัญชีพนักงาน และเรียก API ด้วยกุญแจจริงหนึ่งครั้ง |
| 3 | ลง `2-remove-old-code.sql` | `check.sql`: `old` = 0 |

- **ห้ามสลับขั้น 1 กับ 2** code ใหม่ที่ขึ้นก่อน SQL ทำให้พนักงานรับเรื่อง โอน และทำเสร็จไม่ได้
- **ห้ามลงขั้น 3 ก่อน deploy ครบทุก service**
- **ระหว่างขั้น 1 ถึง 3 อย่าแก้บทบาท** หน้าบทบาทบันทึกบทบาทที่ถือสองชื่อพร้อมกันไม่ผ่าน จึงควรทำให้จบในรอบเดียว
- ระหว่างขั้น 2 คนที่ได้สิทธิ์นี้จาก "มองข้ามสาย" อาจทำแทนไม่ได้ชั่วคราว จนกว่าจะขึ้นครบทุก service

## ย้อนกลับ

| ถึงขั้นไหนแล้ว | ทำ |
|---|---|
| ขั้น 1 | `rollback-2-remove-new-code.sql` |
| ขั้น 2 | ถอย code (frontend ก่อน) → `rollback-2-remove-new-code.sql` |
| ขั้น 3 | `rollback-1-add-old-code.sql` → ถอย code (frontend ก่อน) → `rollback-2-remove-new-code.sql` |

## ที่อื่นที่ยังเป็นชื่อเดิม

- `source/osd-snapshot/sql/` (ข้อมูลตั้งต้นของฐานใหม่): ลงเสร็จแล้วรัน `2-remove-old-code.sql` ต่อ
- Platform IAM: ถ้ามี Scope `request.complete` ต้องเพิ่ม Scope `request.work` และผูกกับ Role ก่อนเชื่อม Role ของ IAM
