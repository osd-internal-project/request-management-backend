# อนุมัติผ่าน LINE: workflow ที่ CTD เริ่มเมื่อถึงขั้นอนุมัติ

ไฟล์ `approval-via-line-v1.osd-workflow.json` ใช้ import เข้า OSD Workflow (หน้า Workflows > Import)
แผนฉบับเต็มอยู่ที่ `docs/plans/line-approval-via-workflow.md` (โฟลเดอร์บนสุดของโปรเจกต์)

## ลำดับการทำงาน

```
CTD: คำขอเข้าขั้นอนุมัติ ชั้นนั้นติ๊ก "ส่งอนุมัติผ่าน LINE"
  ผู้อนุมัติแต่ละคน (และผู้รับมอบอำนาจ) ที่ (1) ผูก LINE กับบริษัทนี้ (2) เปิด "รับงานอนุมัติทาง LINE"
  → CTD เปิด workflow นี้ 1 ครั้งต่อคน ผ่าน channel (Application API) พร้อมตัวแปรด้านล่าง
start → prepareCard → askApprover (การ์ด FLEX: อนุมัติ | ไม่อนุมัติ, เฉพาะ LINE ของผู้อนุมัติคนนี้กดได้)
      → waitDecision → decisionCheck
         ├ อนุมัติ    → approve  POST request/requests/{requestId}/actions/approve  → LINE "อนุมัติแล้ว"
         ├ ไม่อนุมัติ → reject   POST …/actions/reject (ต้องพิมพ์เหตุผลใน LINE)   → LINE "ไม่อนุมัติแล้ว"
         └ อื่น ๆ     → LINE "ไม่ได้รับคำตอบที่ใช้ได้ ตัดสินที่หน้าเว็บ"
      approve/reject ล้มเหลว → decisionFailed → LINE แจ้งเหตุผล (เช่น ขั้นนี้ตัดสินไปแล้ว 409 step_moved)
```

- ผลแจ้งใน LINE เฉพาะผู้อนุมัติที่กด ผู้ขอได้รับแจ้งตามช่องทางเดิมของ CTD (ในแอป/อีเมล/Teams)
- ทุกการตัดสินส่ง `approval_step_id` ไปด้วย ถ้าการ์ดเป็นของขั้นที่ตัดสินไปแล้ว CTD ตอบ 409 และไม่ไปตัดสินขั้นถัดไปให้
- คำขอถูกแก้ระหว่างรออนุมัติ (29 ธ.ค. 2569): CTD เริ่ม workflow นี้ใหม่ด้วยข้อมูลล่าสุด ผู้อนุมัติได้การ์ดใบใหม่ ไม่ต้องแก้ workflow; กดใบเก่า CTD ตอบ 409 `request_edited` และ LINE แจ้งว่า "คำขอถูกแก้ไขแล้ว"
- ชั้นที่ 2 ขึ้นไปจะได้การ์ดใบใหม่ (instance ใหม่) เมื่อชั้นก่อนหน้าอนุมัติ

## ตัวแปร (Workflow input) ที่ CTD ส่งมา

ทุกค่าเป็น Text และค่าว่างจะส่งมาเป็น `-`

| key | ความหมาย |
|---|---|
| `requestId` | id ของคำขอ (ใช้ใน path ของ API) |
| `requestNo` | เลขที่คำขอ |
| `typeCode`, `typeName` | ประเภทคำขอ |
| `companyId` | บริษัท |
| `caseId` | เคสอนุมัติ |
| `approvalStepId` | ขั้นอนุมัติที่การ์ดนี้ส่งมาให้ตัดสิน (ส่งกลับเป็น `approval_step_id`) |
| `stepNo`, `stepCount` | ขั้นที่ / จำนวนขั้นที่ต้องถาม |
| `approverUserId`, `approverName` | ผู้ที่ได้การ์ด |
| `approverEmail` | ใช้เป็น `X-Acting-User` ตอนตัดสิน |
| `approverLineUserId` | ผู้รับการ์ด และ `expectedUserId` |
| `onBehalfOfName` | ชื่อผู้มอบอำนาจ เมื่อการ์ดส่งถึงผู้รับมอบ (`-` = ไม่ได้รับมอบ) |
| `requesterName` | ผู้ขอ |
| `summaryText` | สรุปฟอร์ม "ชื่อช่อง: ค่า" (ช่อง `x-sensitive` ไม่ถูกส่ง) ไม่เกิน 1,500 ตัวอักษร |
| `amountText` | ยอดเงินของเคส (`-` = ไม่มี) |
| `webUrl` | ลิงก์หน้าคำขอใน CTD |

## หลัง import: ต้องตั้งค่าอะไรบ้าง

| ที่ | ค่า | ค่าในไฟล์ตอนนี้ |
|---|---|---|
| node `approve`, `reject` · Base URL | external API ของ CTD | `https://ctd-dev.osd.co.th/external-api/api/v1/` (prod: เปลี่ยนเป็นของ prod) |
| node `approve`, `reject` · Credential | API key ของบริษัท ที่มี scope `integration.approval.decide` | `rest-bearer-7c5d6bc48b92f5b77ffd3782` (ตัวที่ petty-cash ใช้ approve) |
| ทุก node LINE · Credential | channel access token ของ OA บริษัท | `line-direct-e5d02c1d57fabcb5b162dbef` (ตัวเดียวกับ petty-cash) |
| Publish แล้วเปิด channel (Application API) | คัด Channel ID และ access key | — |

จากนั้นที่ CTD:
1. ผู้ดูแลระบบ: หน้า **Workflow triggers** → เพิ่ม → เหตุการณ์ **"อนุมัติผ่าน LINE (ขั้นอนุมัติที่ติ๊กไว้)"** → ใส่ Channel ID + key
2. ผู้ดูแลประเภทคำขอ: ที่ **ตารางอำนาจอนุมัติ** (v1) หรือ **ขั้นอนุมัติของ flow v2** → ชั้นที่ต้องการ → ติ๊ก **"ส่งอนุมัติผ่าน LINE"** → เลือก workflow → publish
3. ผู้ใช้: หน้า **โปรไฟล์ของฉัน** → ผูก LINE และเปิด **"รับงานอนุมัติทาง LINE"** (ค่าตั้งต้นเปิด)

ปุ่ม "ทดสอบ" ที่หน้า Workflow triggers จะส่งค่าตัวอย่าง `TEST-…` ซึ่ง LINE จะ push ไม่ถึง ให้ทดสอบจริงด้วยคำขอที่ผ่านขั้นอนุมัติ

ดูเหตุที่คนไม่ได้การ์ดได้ที่ audit log `approval.line.skipped` (`line_not_linked`, `line_turned_off`, `no_email`, `trigger_inactive`)
