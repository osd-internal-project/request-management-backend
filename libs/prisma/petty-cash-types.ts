/**
 * The forms of `FI05` (advance) and `FI06` (petty cash), shared by their seeds
 * (`seed-petty-cash-type.ts`, `seed-petty-cash-claim-type.ts`) and the prod SQL
 * generator `osd-types-extra-sql.ts`, so both write the same type.
 */

/**
 * Screen 1's "ข้อมูลผู้ขอเบิกเงินทดรอง", minus what the request already owns.
 *
 * เลขที่เอกสาร, วันที่ขอ and ผู้ขอ are on the screen but not here: they are
 * `requestNo`, `submittedAt` and `requesterId`, issued by the system at submit.
 * Repeating them in the form would let a caller send a document number that
 * disagrees with the one the counter hands out.
 *
 * The SO block is optional on the screen ("ข้อมูลอ้างอิง SO (ไม่บังคับ)") and
 * optional here. It is left as form fields rather than `refType`/`refId`
 * because the screen carries four separate references — SO, ticket, project
 * and an originating request — and that column pair holds one.
 */
export const FI05_FORM_SCHEMA = {
  type: 'object',
  required: [
    'requester_department',
    'cost_center',
    'payee',
    'needed_by',
    'clear_by',
    'purpose',
    'expense_items',
  ],
  properties: {
    requester_department: {
      type: 'string',
      title: 'แผนก',
      maxLength: 120,
      'x-order': 10,
    },
    cost_center: {
      type: 'string',
      title: 'Cost Center',
      maxLength: 60,
      'x-order': 20,
    },
    payee: {
      type: 'string',
      title: 'ผู้รับเงิน',
      maxLength: 120,
      'x-order': 30,
    },
    needed_by: {
      type: 'string',
      format: 'date',
      title: 'วันที่ต้องการใช้เงิน',
      'x-order': 40,
    },
    /*
      The date the advance must be cleared against receipts. Screen 1 warns
      that unspent money is returned and an overspend is claimed back at the
      clearing step, so this is not a nice-to-have — it is the date the whole
      obligation hangs on, and it is required.
    */
    clear_by: {
      type: 'string',
      format: 'date',
      title: 'กำหนดส่งเคลียร์ภายใน',
      'x-order': 50,
    },
    purpose: {
      type: 'string',
      title: 'วัตถุประสงค์การเบิกเงินทดรอง',
      maxLength: 2000,
      'x-multiline': true,
      'x-order': 60,
    },
    remark: {
      type: 'string',
      title: 'หมายเหตุ',
      maxLength: 2000,
      'x-multiline': true,
      'x-order': 70,
    },
    so_no: { type: 'string', title: 'เลขที่ SO', maxLength: 60, 'x-order': 80 },
    so_subject: {
      type: 'string',
      title: 'Subject SO',
      maxLength: 200,
      'x-order': 90,
    },
    ticket_no: {
      type: 'string',
      title: 'Ticket No.',
      maxLength: 60,
      'x-order': 100,
    },
    project_code: {
      type: 'string',
      title: 'Project',
      maxLength: 60,
      'x-order': 110,
    },
    /*
      "รายละเอียดค่าใช้จ่ายโดยประมาณ" — the table that produces the amount.

      A table rather than a single `amount` field because the screen totals the
      rows and the accountant checks each line against its cost centre. The
      total itself is not stored: it is the sum of `amount`, and a stored copy
      is one edit away from disagreeing with the rows it claims to total.

      `maxItems` matches nothing on the screen — the screen has no cap — but
      `assertSubmittable` reports one failure per empty required cell, and an
      unbounded table is an unbounded error response.
    */
    expense_items: {
      type: 'array',
      title: 'รายละเอียดค่าใช้จ่ายโดยประมาณ',
      maxItems: 20,
      'x-order': 120,
      items: {
        type: 'object',
        required: ['description', 'cost_center', 'amount'],
        properties: {
          description: {
            type: 'string',
            title: 'รายการค่าใช้จ่าย',
            maxLength: 200,
            'x-order': 10,
          },
          cost_center: {
            type: 'string',
            title: 'Cost Center',
            maxLength: 60,
            'x-order': 20,
          },
          amount: {
            type: 'number',
            title: 'จำนวนเงิน (บาท)',
            'x-order': 30,
          },
          note: {
            type: 'string',
            title: 'หมายเหตุ',
            maxLength: 200,
            'x-order': 40,
          },
        },
      },
    },
  },
};

/**
 * Screen 4's "การตรวจสอบของบัญชี" and "ความเห็นของบัญชี".
 *
 * **The three checks are required but cannot be enforced true.**
 * `assertReceiverFormComplete` rejects a blank field, and `isBlank` treats
 * `false` as present on purpose (a `0` or a `false` is an answer). So a caller
 * may send `false` and pass. They are listed in `required` because that is
 * what puts them in front of whoever fills the form in — a chatbot reads
 * `required` to decide what to ask — and the truth of each tick is the
 * accountant's statement, which no schema can check anyway.
 */
export const FI05_RECEIVER_FORM_SCHEMA = {
  type: 'object',
  required: [
    'checked_cost_center',
    'checked_documents',
    'checked_authority',
    'note',
  ],
  properties: {
    checked_cost_center: {
      type: 'boolean',
      title: 'ตรวจสอบ Cost Center และงบประมาณคงเหลือเรียบร้อย',
      'x-order': 10,
    },
    checked_documents: {
      type: 'boolean',
      title: 'ตรวจสอบเอกสารประกอบครบถ้วนถูกต้อง',
      'x-order': 20,
    },
    checked_authority: {
      type: 'boolean',
      title:
        'ตรวจสอบวงเงินขออนุมัติตรงตามระดับอำนาจอนุมัติ (Authorization Matrix)',
      'x-order': 30,
    },
    note: {
      type: 'string',
      title: 'ความเห็นของบัญชี',
      maxLength: 2000,
      'x-multiline': true,
      'x-order': 40,
    },
  },
};

/**
 * Empty, and that is the screen.
 *
 * "เอกสารประกอบ (ใบเสนอราคา / แผนงาน ถ้ามี)" — *ถ้ามี*. Naming a code here
 * would make `assertSubmittable` refuse every request raised through the
 * external API, which has no way to attach a file.
 */
export const FI05_REQUIRED_DOCS: { code: string; name: string }[] = [];

export const FI05_RETURN_REASON_CODES = [
  { code: 'INFO_INCOMPLETE', name: 'ข้อมูลไม่ครบ' },
  { code: 'DOC_MISSING', name: 'เอกสารประกอบไม่ครบ' },
  { code: 'COST_CENTER_INVALID', name: 'Cost Center หรืองบประมาณไม่ถูกต้อง' },
  { code: 'AMOUNT_EXCEEDS_LIMIT', name: 'วงเงินเกินอำนาจอนุมัติ' },
  { code: 'CLEAR_DATE_UNREALISTIC', name: 'กำหนดส่งเคลียร์ไม่สมเหตุสมผล' },
  { code: 'OTHER', name: 'อื่น ๆ (ระบุ)' },
];

// The money was already spent: every row is a receipt, and accounting pays it back.
export const FI06_FORM_SCHEMA = {
  type: 'object',
  required: ['cost_center', 'payee', 'purpose', 'expense_items'],
  properties: {
    cost_center: {
      type: 'string',
      title: 'Cost Center',
      maxLength: 60,
      'x-order': 20,
    },
    payee: {
      type: 'string',
      title: 'ผู้รับเงิน',
      maxLength: 120,
      'x-order': 25,
    },
    purpose: {
      type: 'string',
      title: 'วัตถุประสงค์',
      maxLength: 2000,
      'x-multiline': true,
      'x-order': 30,
    },
    remark: {
      type: 'string',
      title: 'หมายเหตุ',
      maxLength: 2000,
      'x-multiline': true,
      'x-order': 40,
    },
    // Optional and always shown: the form cannot hide them behind a "has SO" choice.
    so_no: { type: 'string', title: 'เลขที่ SO', maxLength: 60, 'x-order': 41 },
    so_subject: {
      type: 'string',
      title: 'Subject SO',
      maxLength: 200,
      'x-order': 42,
    },
    ticket_no: {
      type: 'string',
      title: 'Ticket No.',
      maxLength: 60,
      'x-order': 43,
    },
    project_code: {
      type: 'string',
      title: 'Project',
      maxLength: 60,
      'x-order': 44,
    },
    expense_items: {
      type: 'array',
      title: 'รายการค่าใช้จ่าย (ตามใบเสร็จ)',
      maxItems: 20,
      'x-order': 50,
      items: {
        type: 'object',
        required: ['receipt_date', 'description', 'amount'],
        properties: {
          receipt_date: {
            type: 'string',
            format: 'date',
            title: 'วันที่ใบเสร็จ',
            'x-order': 10,
          },
          description: {
            type: 'string',
            title: 'รายการค่าใช้จ่าย',
            maxLength: 200,
            'x-order': 20,
          },
          cost_center: {
            type: 'string',
            title: 'Cost Center',
            maxLength: 60,
            'x-order': 30,
          },
          amount: { type: 'number', title: 'จำนวนเงิน (บาท)', 'x-order': 40 },
          note: {
            type: 'string',
            title: 'หมายเหตุ',
            maxLength: 200,
            'x-order': 50,
          },
        },
      },
    },
  },
};

// Same keys as FI05's, because `close`/`pay` hand the accountant's checks to `complete`.
export const FI06_RECEIVER_FORM_SCHEMA = {
  type: 'object',
  required: [
    'checked_cost_center',
    'checked_documents',
    'checked_authority',
    'note',
  ],
  properties: {
    checked_cost_center: {
      type: 'boolean',
      title: 'ตรวจสอบ Cost Center และงบประมาณคงเหลือเรียบร้อย',
      'x-order': 10,
    },
    checked_documents: {
      type: 'boolean',
      title: 'ตรวจสอบใบเสร็จครบถ้วนถูกต้อง',
      'x-order': 20,
    },
    checked_authority: {
      type: 'boolean',
      title: 'ยอดเบิกตรงตามระดับอำนาจอนุมัติ',
      'x-order': 30,
    },
    note: {
      type: 'string',
      title: 'ความเห็นของผู้ตรวจ',
      maxLength: 2000,
      'x-multiline': true,
      'x-order': 40,
    },
  },
};

export const FI06_RETURN_REASON_CODES = [
  { code: 'RECEIPT_MISSING', name: 'ใบเสร็จไม่ครบ/ไม่ชัด' },
  { code: 'OVER_LIMIT', name: 'เกินวงเงินที่เบิกได้' },
  { code: 'COST_CENTER_INVALID', name: 'Cost Center ไม่ถูกต้อง' },
  { code: 'OTHER', name: 'อื่น ๆ (ระบุ)' },
];

/** Name and SLA of each type, as its seed writes them. */
export const PETTY_TYPES = {
  FI05: { name: 'ขอเบิกเงินทดรองจ่าย (Petty Cash / Advance)', slaHours: 3 * 24 },
  FI06: { name: 'ขอเบิกเงินสดย่อย (Petty Cash)', slaHours: 2 * 24 },
} as const;

/**
 * The before-work ladder both types publish: the requester's own head.
 * `up: 1` climbs past a headless POSITION to the department manager.
 */
export function preApprovalMatrix(code: 'FI05' | 'FI06') {
  return {
    subjectType: `request:${code}:pre`,
    currency: 'THB',
    version: 1,
    effectiveFrom: new Date('2026-01-01T00:00:00Z'),
    publishedAt: new Date('2026-01-01T00:00:00Z'),
    levels: [{ type: 'supervisor', up: 1 }],
    // NOT NULL and read by nothing; see the note on `ApprovalMatrix.tiers`.
    tiers: [{ upto: null, chain: ['department_manager'] }],
  };
}
