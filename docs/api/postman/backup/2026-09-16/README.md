# Postman — ของเดิมก่อนเปลี่ยนไปใช้ collection ที่ generate (16 ก.ย. 2569)

โฟลเดอร์แม่ `request-management/` **ไม่ใช่ git repo** ไฟล์ใน `docs/api/postman/` จึงไม่มี
version control เลย สำเนาชุดนี้เป็นทางเดียวที่จะกู้ของเดิมกลับได้

## ทำไมต้องเลิกใช้

ทั้งสอง collection ยิงไปที่ `/api/v1/external/...` ซึ่ง **ถูกลบไปแล้ว** ตอนแยก
`external-service` ออกมา — path ใหม่คือ `/api/v1/request/...` และบริการอยู่พอร์ต
`3003` (publish `3503`) ไม่ใช่ `3002` ที่ `base_url` ของ environment ทั้งสามชี้อยู่

ของใหม่ generate จาก OpenAPI ต่อ module ด้วย
`request-management-backend/scripts/generate-postman.ts` (`yarn postman`)

## สิ่งที่อยู่ในนี้และของ generate ไม่มี

ทั้งสอง collection **เขียนด้วยมือ** — ไม่มี `_postman_id` / `_exporter_id` ที่ Postman
ประทับตอน export สี่อย่างนี้ generate กลับมาไม่ได้:

1. **คำอธิบายเชิงบรรณาธิการ** ต่อ request และต่อ folder ส่วนใหญ่เป็นภาษาไทย อธิบาย
   *ทำไม* ไม่ใช่แค่ *อะไร* เช่นคำเตือนใน `0.1` ว่าถ้า client ถือ `admin.*` ด้วยให้หยุด
   แล้วไปแก้ก่อน เพราะ credential ตัวนั้นสวมเป็นพนักงานคนไหนก็ได้
2. **chai assertion เชิงโดเมน** เช่น `1.3` ตรวจว่าเลขเอกสารตรงรูป
   `/^REQ-[A-Z]+-[A-Z0-9]+-\d{8}$/` และสถานะต้องเป็น `submitted` ไม่ใช่ `draft`
   ของ generate ยืนยันแค่ 2xx เพราะ assertion เชิงโดเมนต้องมาจากคนที่รู้โดเมน
3. **การส่งต่อตัวแปรระหว่าง request** ด้วย `pm.collectionVariables.set` ทำให้กด Run
   folder 1 → 2 → 3 ไล่กันได้โดยไม่ต้อง copy ค่าด้วยมือเลย ของ generate แต่ละ request
   รันเดี่ยว
4. **ฉาก FI05 ของ Petty Cash** — 38 request ไล่ ladder อนุมัติทั้งเส้น พร้อม 6 เส้นทาง
   ย่อย `5A`–`5F` (ส่งกลับแล้วยื่นใหม่, พักงาน, มอบหมายต่อ, ยกเลิก, ปิดเรื่อง, คำขอลูก)
   นี่เป็น **scenario** ไม่ใช่รายการ endpoint จึงไม่มีที่อยู่ใน collection ที่แบ่งตาม
   module — ถ้าต้องการฉากแบบนี้อีก ให้เริ่มจากไฟล์นี้แล้วแก้ path กับ `base_url`

## ไฟล์ในโฟลเดอร์นี้

| ไฟล์ | คืออะไร |
|---|---|
| `Request-Form-External-API.postman_collection.json` | 36 request, module request, prefix `/external/` |
| `Request-Form-PettyCash.postman_collection.json` | 38 request, ฉาก FI05, prefix `/external/` |
| `Request-Form-Local.postman_environment.json` | `base_url=localhost:3002/api/v1`, persona sales/presales |
| `Request-Form-PettyCash-Local.postman_environment.json` | เหมือนกัน, persona requester/head/ap, `type_code=FI05` |
| `Request-Form-PettyCash-Server52.postman_environment.json` | `192.168.31.52:3502/api/v1`, `company_id` จริง |
| `api-request-form-external.zip` | bundle ที่ export ไว้ |
| `external-api.json` | snapshot OpenAPI เก่า 9 paths, `tags: ["external"]`, พอร์ต 3502 |
| `external-api-bak.json` | snapshot เก่ากว่านั้นอีกชุด |

สอง snapshot ท้ายตารางเป็นของค้าง ไม่ตรงกับ API ที่รันอยู่มานานแล้ว — เก็บไว้เพื่อความครบ
ไม่ใช่เพื่อใช้งาน
