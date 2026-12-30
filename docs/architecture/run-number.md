# เลขรันเอกสาร (run-number-service)

เลขที่คำขอและรหัสเอกสาร CRM ทุกชนิดออกจากที่เดียว: `run-number-service`
(port 3004) ซึ่งเป็นเจ้าของ `run_number_settings` และ `run_number_counters`
แต่ผู้เดียว service อื่นขอเลขผ่าน `POST internal/run-numbers/issue`

รูปแบบเลขแก้ได้จากหน้า **ตั้งค่าเลขรัน** โดยไม่ต้อง deploy (D-09)

## กลุ่มและรูปแบบเริ่มต้น

รายชื่อทั้งหมดอยู่ที่เดียวคือ `RUN_NUMBER_GROUPS`
(`libs/share/src/run-number/run-number-groups.ts`) หน้าตั้งค่าอ่านผ่าน
`GET admin/run-numbers/catalog` และแสดงครบทุกกลุ่มเสมอ ตั้งแล้วหรือยังก็ตาม

| กลุ่ม | `docType` ของเลข | รูปแบบเริ่มต้น | หลัก | รีเซ็ต | ไฟล์ |
|---|---|---|---|---|---|
| คำขอ `REQUEST` | `REQUEST` | `REQ-{COMPANY_PREFIX}-{TYPE}-{YYMM}{SEQ}` | 4 | รายเดือน | มี |
| การเบิก `DISBURSEMENT` | `ADVANCE` (FI05) | `ADV-{COMPANY_PREFIX}-{YYYY}-{SEQ}` | 5 | รายปี | มี |
| | `PETTY_CASH` (FI06) | `PC-{COMPANY_PREFIX}-{YYYY}-{SEQ}` | 5 | รายปี | |
| | `PETTY_REPLENISH` | `PCR-{COMPANY_PREFIX}-{YYYY}-{SEQ}` | 5 | รายปี | |
| ลูกค้า `CUSTOMER` | `CUSTOMER` | `CUS-{COMPANY_PREFIX}-{SEQ}` | 6 | ไม่รีเซ็ต | |
| Lead `LEAD` | `LEAD` | `LEAD-{COMPANY_PREFIX}-{SEQ}` | 6 | ไม่รีเซ็ต | มี |
| โอกาสการขาย `OPPORTUNITY` | `OPPORTUNITY` | `OPP-{COMPANY_PREFIX}-{SEQ}` | 6 | ไม่รีเซ็ต | มี |
| | `SALES_HANDOVER` | `SHO-{COMPANY_PREFIX}-{SEQ}` | 6 | ไม่รีเซ็ต | |
| ใบเสนอราคา `QUOTATION` | `QUOTATION` | `QT-{COMPANY_PREFIX}-{SEQ}` | 6 | ไม่รีเซ็ต | |
| ใบสั่งขาย `SALE_ORDER` | `SALE_ORDER` | `SO-{COMPANY_PREFIX}-{SEQ}` | 6 | ไม่รีเซ็ต | |
| สัญญา `CONTRACT` | `CONTRACT` | `CTR-{COMPANY_PREFIX}-{SEQ}` | 6 | ไม่รีเซ็ต | มี |
| Solution `SOLUTION` | `SOLUTION` | `SOL-{COMPANY_PREFIX}-{SEQ}` | 6 | ไม่รีเซ็ต | มี |
| คู่ค้า `PARTNER` | `PARTNER` | `PTN-{COMPANY_PREFIX}-{SEQ}` | 6 | ไม่รีเซ็ต | มี |
| โครงการ `PROJECT` (รวมส่งมอบ) | `PROJECT` | `PRJ-{COMPANY_PREFIX}-{SEQ}` | 6 | ไม่รีเซ็ต | มี |
| | `ACCEPTANCE_CERTIFICATE` | `AC-{COMPANY_PREFIX}-{SEQ}` | 6 | ไม่รีเซ็ต | |
| | `INSTALLMENT_INVOICE` | `INS-{COMPANY_PREFIX}-{SEQ}` | 6 | ไม่รีเซ็ต | |
| | `SERVICE_HANDOVER` | `SVH-{COMPANY_PREFIX}-{SEQ}` | 6 | ไม่รีเซ็ต | |
| คลังความรู้ `KB_ARTICLE` | `KB_ARTICLE` | `KB-{SEQ}` | 5 | ไม่รีเซ็ต | มี |
| Brand `BRAND_ASSET` | `BRAND_ASSET` | `BRD-{COMPANY_PREFIX}-{SEQ}` | 6 | ไม่รีเซ็ต | มี |
| Content `CONTENT` | `CONTENT` | `CNT-{COMPANY_PREFIX}-{SEQ}` | 6 | ไม่รีเซ็ต | มี |
| แคมเปญ `CAMPAIGN` | `CAMPAIGN` | `CMP-{COMPANY_PREFIX}-{SEQ}` | 6 | ไม่รีเซ็ต | มี |
| เอกสารบริษัท `COMPANY_DOCUMENT` | `COMPANY_DOCUMENT` | `DOC-{COMPANY_PREFIX}-{SEQ}` | 6 | ไม่รีเซ็ต | มี |
| งานบุคคล `HR` | `LEAVE` | `LV-{COMPANY_PREFIX}-{SEQ}` | 6 | ไม่รีเซ็ต | |
| | `TIMESHEET` | `TS-{COMPANY_PREFIX}-{SEQ}` | 6 | ไม่รีเซ็ต | |
| CARE `CARE_CONVERSATION` | `CARE_CONVERSATION` | `CARE-{COMPANY_PREFIX}-{SEQ}` | 6 | ไม่รีเซ็ต | มี |
| Call log `CALL_LOG` | `CALL_LOG` | `CL-{COMPANY_PREFIX}-{YYMM}{SEQ}` | 4 | รายเดือน | มี |
| Ticket `TICKET` | `TICKET` | `TK-{COMPANY_PREFIX}-{YYMM}{SEQ}` | 4 | รายเดือน | มี |
| งานบริการ `SERVICE` | `SERVICE_PROBLEM` | `PRB-{SEQ}` | 6 | ไม่รีเซ็ต | |
| | `SERVICE_REPORT` | `SVR-{SEQ}` | 6 | ไม่รีเซ็ต | |
| | `SERVICE_BILLING` | `SVB-{COMPANY_PREFIX}-{SEQ}` | 6 | ไม่รีเซ็ต | |
| | `SERVICE_CLAIM` | `CLM-{COMPANY_PREFIX}-{SEQ}` | 6 | ไม่รีเซ็ต | |

**มีจุดสร้างเอกสาร = ต้องออกเลขรันที่จุดนั้น** เลขที่คนพิมพ์ (`contractNo`, `Campaign.code`)
รหัสจาก SAP (`vendorCode`) และเลขอ้างอิงที่ส่ง SAP (`reference`) เป็นข้อมูลคนละช่อง
ไม่ใช่เหตุผลให้ข้ามเลขรัน เอกสารเหล่านี้เก็บเลขรันที่คอลัมน์ `runNo`
ห้ามเพิ่มแถวบนหน้าตั้งค่าโดยไม่มีจุดออกเลข — `run-number.client.spec.ts` ล้มถ้ามี

ไม่ออกเลขแยก: เอกสารที่ผูกกับคำขอหนึ่งต่อหนึ่ง (ใบสั่งงานบริการ, ร่างสัญญา) ใช้เลขคำขอ
และรายการย่อยในโครงการ (`CR-1`, `BUG-1`) นับในโครงการของตัวเอง

### หลักกับย่อย

หนึ่งรูปแบบต่อหนึ่งคู่ `docType` + `scopeKey` ในแต่ละบริษัท และแต่ละคู่นับลำดับของตัวเอง

- **คำขอ** `scopeKey` คือ `typeCode` แถว `*` คือค่าที่ประเภทซึ่งไม่มีแถวของตัวเองใช้
  ประเภทใหม่จึงได้เลขทันทีโดยไม่ต้องตั้งอะไร
- **ไฟล์** `docType = FILE` และ `scopeKey` คือรหัสกลุ่มเจ้าของไฟล์ ไม่มีแถว `*`
  และไม่มีรูปแบบสำรองในโค้ด ผู้ใช้ตั้งเอง ยังไม่ตั้งตอบ `RUN_NUMBER_NOT_CONFIGURED`
  สองกลุ่มใช้รูปแบบที่ออกเลขเหมือนกันไม่ได้
- **ชนิดอื่น** `scopeKey` เป็น `*` เสมอ

## ตัวแปรใน pattern

| token | ค่า |
|---|---|
| `{COMPANY_PREFIX}` | `Company.docPrefix` — `{PREFIX}` เป็นชื่อเดิม ยังใช้ได้ |
| `{COMPANY_CODE}` | `Company.code` |
| `{TYPE}` | `scopeKey` — แจกให้ `REQUEST` เท่านั้น |
| `{YYYY}` `{YY}` | ปี ค.ศ. |
| `{BYYYY}` `{BYY}` | ปี พ.ศ. |
| `{MM}` `{DD}` | เดือน / วัน สองหลัก |
| `{YYYYMM}` `{YYMM}` `{YYYYMMDD}` | รูปแบบรวม |
| `{SEQ}` | ลำดับ เติมศูนย์ตาม `seqPadding` |
| `{M:REQUEST_TYPE}` | รหัสประเภทคำขอ (เฉพาะ `REQUEST`) |

คำนำหน้าอย่าง `REQ` / `CUS` เป็นตัวอักษรตรง ๆ ใน pattern ไม่ใช่ token — admin
จึงแก้ได้เอง ซึ่งเป็นสิ่งที่ token ทำไม่ได้

### เพิ่ม token จาก master data

สองงานคู่กันเสมอ มิฉะนั้นจะได้ pattern ที่บันทึกผ่านแต่ออกเลขไม่ได้:

1. ประกาศใน `MASTER_TOKENS` (`libs/share/src/run-number/run-number-tokens.ts`)
2. แก้ผู้เรียกทุกตัวของ docType นั้นให้ส่งค่ามาใน `RunNumberContext.master`

`validatePattern` ปฏิเสธ token ที่ไม่ได้ประกาศตอนบันทึก และ `unresolvedTokens`
ปฏิเสธตอนออกเลขถ้าผู้เรียกไม่ส่งค่ามา — ด่านที่สองมีไว้กันกรณีที่ทำข้อ 1 แล้วลืมข้อ 2

## รอบรีเซ็ตกับ counter

`periodKey` ของ counter มาจากรอบรีเซ็ต: `-` (ไม่รีเซ็ต), `2026`, `202609`,
`20260922` เลขจึงกลับไปเริ่มที่ `startNumber` เองเมื่อขึ้นรอบใหม่ ไม่มีงานเบื้องหลัง
มาล้างค่า

`validatePattern` บังคับว่ารอบรีเซ็ตต้องมี token วันที่รองรับครบ — รีเซ็ตรายเดือน
โดย pattern ไม่มีทั้งปีและเดือนคือสั่งให้ออกเลขซ้ำตรง ๆ

### เขตเวลา

วัน/เดือน/ปีตัดตามเวลาไทย ผ่าน `RUN_NUMBER_TZ_OFFSET_MINUTES = 420`
ของเดิมตัดตาม UTC ทำให้คำขอที่ส่ง 02:00 ของวันที่ 1 ได้เลขของเดือนก่อน
ตั้งค่านั้นเป็น `0` เพื่อกลับไปใช้ UTC

## counter ไม่ผูก FK กับ setting

ตั้งใจ ถ้าผูกไว้ การลบ setting แล้วสร้างใหม่จะพาลำดับกลับไปเริ่มที่ 1 แล้วออกเลขซ้ำ
กับเอกสารที่ส่งออกไปแล้ว (NFR-03) ด้วยเหตุเดียวกัน แถวที่ใช้งานอยู่แถวสุดท้ายของ
ชนิดเอกสารจึงลบและปิดไม่ได้ (`RUN_NUMBER_SETTING_IN_USE`)

## ผลของการแยกเป็น service

`RunNumberService.issue` อยู่คนละ process กับผู้เรียก HTTP เข้า transaction ของ
Postgres ไม่ได้ เลขจึงออก **นอก** transaction ที่บันทึกเอกสาร สามอย่างที่ทำให้
ยอมรับได้:

1. **ออกเลขหลังตรวจทุกอย่างผ่านแล้ว** — `submit` ทำ `assertSubmittable`,
   `assertReceivable`, `assertRoutable` ก่อน การสร้างที่ถูกปฏิเสธจึงไม่กินเลข
2. **`Idempotency-Key`** — `submit` ส่ง `run-number:REQUEST:<requestId>:<typeCode>:<attempt>`
   การ retry จึงได้เลขเดิมกลับมา ไม่ใช่เลขใหม่ (เก็บไว้ 24 ชม.)
   การสร้างเอกสาร CRM ไม่ส่งคีย์ เพราะ `IdempotencyInterceptor` ของ core-service
   คุม retry ของคำขอทั้งใบไว้ชั้นนอกแล้ว
3. **ช่องว่างเลขยอมรับได้ เลขซ้ำไม่ได้** — transaction ที่ล้มโดยไม่มีใคร retry
   ทิ้งเลขที่กินไปแล้ว ซึ่งเป็นกฎเดิมของระบบนี้อยู่แล้ว

**ลำดับ deploy: run-number-service ต้องขึ้นก่อน core-service** ถ้ามันไม่ตอบ
การสร้างเอกสารทุกชนิดล้มพร้อมกัน

### การยืนยันตัวตนระหว่าง service

core-service ยืนยันตัว **ในฐานะ service** ไม่ใช่ส่งต่อ token ของคนที่กดปุ่ม —
run-number-service เป็นปลายทางที่ service เรียกกันเอง ไม่มีหน้าที่รู้จักคน

token มาจาก `ApiKeyService.integrationToken()` (client_credentials ของ
`KEYCLOAK_CLIENT_ID`/`SECRET` ที่อยู่ใน env ของทุก service อยู่แล้ว) ส่วนบริษัทของ
เอกสารส่งผ่าน header `X-Company-Id` ซึ่ง `CompanyGuard` ตั้งเป็นบริษัทที่ทำงานอยู่
ให้บัญชีบริการ — บริษัทจึงมาจากด่าน ไม่ใช่จาก body ที่ปลอมได้

route ประกาศ `@Authenticated()` + `@InternalService()` ป้ายหลังคือสิ่งที่ทำให้
`RemotePrincipalGuard` ยอมรับบัญชีบริการที่ไม่มี API key **เฉพาะ route นี้** และ
ยอมรับโดยให้ **สิทธิ์ว่าง** — route ที่ประกาศ `@Permissions()` จึงยังปฏิเสธ
เหมือนเดิม AUTH-06 ไม่ถูกเจาะ (`remote-principal.guard.spec.ts` คุมไว้ทั้งสองทาง)

สิทธิ์สร้างเอกสาร (`request.create`, `crm.sales.manage`) ถูกตรวจที่ service ต้นทาง
ไปแล้ว ที่นี่จึงไม่ตรวจซ้ำ

**ทำไมไม่ออก `rfk_` API key ให้ core** — `remote-principal.guard.ts` เขียนทับ
`X-Company-Id` ด้วยบริษัทของกุญแจเสมอ กุญแจหนึ่งดอกจึงผูกบริษัทเดียว แต่ core
ต้องออกเลขให้ทุกบริษัท

### การข้ามรหัสที่ถูกใช้ไปแล้ว

รหัสไม่ซ้ำทั้งฐานข้อมูลขณะที่ counter แยกต่อบริษัท เลขถัดไปจึงชนของบริษัทอื่นได้
(`Company.docPrefix` ไม่ unique) การวนหาเลขว่างอยู่ที่ **core-service** ผ่าน
`RunNumberClient.issueUnused` เพราะตารางที่ตอบว่ารหัสถูกใช้หรือยังอยู่ที่นั่น
run-number-service เองไม่รู้และไม่ควรรู้

## เลขของไฟล์แนบ

หนึ่งไฟล์จริงหนึ่งเลข เก็บใน `stored_files` จับคู่กับตารางไฟล์เดิมด้วย `storageKey` เพราะไฟล์เดียว
อาจมีหลายแถวใช้ร่วมกัน ทุกจุดแนบใช้ `FileRegistry` (`core-service/src/files/`):

- `store` ขอเลขแล้วเก็บไฟล์ กลุ่มที่ยังไม่ตั้งรูปแบบได้ `fileNo = null` ไฟล์แนบได้แต่ไม่มีเลข
- `register` ลงทะเบียนใน transaction เดียวกับแถวไฟล์
- `markDeleted` แถวทะเบียนยังอยู่พร้อม `deletedAt` เลขจึงไม่ถูกใช้ซ้ำ ใส่ `sharedIn` เมื่อแถวอื่นอาจใช้ไฟล์เดียวกัน
- `numbersOf` / `numbered` อ่านเลขเป็นชุดสำหรับหน้าจอ

ไฟล์ที่ระบบรับเองและไม่มีใครส่งซ้ำได้ (ไฟล์จาก LINE, ฉบับลงนามจากระบบลงนาม) ใช้ `numberOptional`:
ขอเลขไม่ได้ก็ยังเก็บไฟล์ไว้ แต่ไฟล์นั้นไม่มีเลข
ไฟล์ที่ตั้งใจไม่ให้เลขอยู่ในรายการของ `files/run-number-coverage.spec.ts` พร้อมเหตุผล Customer Portal ไม่แสดงเลข

## เลข default เมื่อ service นี้ล่ม

`RunNumberClient` ลองซ้ำ 2 ครั้ง แล้วถาม `/health` 2 ครั้ง ล่มจริงทั้งหมดจึงออกเลข
`REQ-OSD-X261222-213305-7K2F` เอง (`X` = เลข default) เลขนี้อยู่ถาวรและไม่แตะตัวนับ
4xx, ยังไม่ตั้งรูปแบบ, แลก token ไม่ได้ และ 5xx ที่ health ปกติ ตอบ error เสมอ ไม่ใช้ default
ทุกเลขมี audit `run_number.default_used` แจ้งผู้มีสิทธิ์ `admin.run-number.manage` ครั้งแรกของรอบ
และขึ้นแถบแดงบนหน้าตั้งค่า 7 วัน

## เพิ่มกลุ่มหรือชนิดใหม่

**ที่แนบไฟล์ใหม่** — เพิ่มแถวไฟล์ให้กลุ่มใน `RUN_NUMBER_GROUPS` แล้วเก็บผ่าน `FileRegistry` ไม่ต้องมี migration

**เลขเอกสารชนิดใหม่**

1. `RUN_NUMBER_DOC_TYPES` ใน `libs/share/src/run-number/run-number.types.ts`
2. `MASTER_TOKENS` ในไฟล์ `run-number-tokens.ts` (ใส่ `[]` ถ้ายังไม่มี token)
3. `RUN_NUMBER_FALLBACK` ในไฟล์ `run-number-fallback.ts`
4. กลุ่มและชื่อไทยใน `RUN_NUMBER_GROUPS` — `run-number-groups.spec.ts` ล้มถ้าลืม
5. migration เพิ่มคอลัมน์เก็บเลข แถวตั้งค่าไม่ต้อง seed เพราะมีรูปแบบสำรองในข้อ 3
6. ทุกจุดที่สร้างเอกสารขอเลขผ่าน `DocumentNumbersService.next` (เพิ่มตารางใน
   `document-number.repository.ts`) หรือ `RunNumberClient.issueUnused`

คอลัมน์ `docType` เป็น text ไม่ใช่ enum ของ Postgres เพิ่มชนิดใหม่
จึงไม่ต้องแก้ชนิดข้อมูล

## ตารางเก่า

`doc_number_configs`, `doc_number_counters` และ counter ของ CRM สี่ตัวยังอยู่ใน
ฐานข้อมูลแต่ **ไม่มีโค้ดอ่านแล้ว** เก็บไว้หนึ่ง release เพื่อให้ถอยกลับได้ แล้วลบ
ด้วย migration ตามหลัง
