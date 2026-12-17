import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import {
  CreateRequestTypeDto,
  ReturnRequestDto,
  UpdateRequestTypeDto,
} from './dto/request.dto';

/** Every failing field, the way `ValidationPipe` would collect them. */
function fieldsRejecting(dto: object): string[] {
  return validateSync(dto, { whitelist: true })
    .flatMap((error) => [
      error.property,
      ...(error.children ?? []).flatMap((child) =>
        Object.keys(child.children?.[0]?.constraints ?? {}).length
          ? [`${error.property}[].${child.children?.[0]?.property ?? ''}`]
          : [],
      ),
    ])
    .filter(Boolean);
}

/**
 * The 400 the A2 screen hit on 1 ก.ย. 2569, pinned so it cannot come back.
 *
 * `returnReasonCodes` was seeded as `{ code, label }` while `CodedLabelDto`
 * requires `{ code, name }`. A2 loaded a seeded type, sent the entries back
 * untouched on save, and the request was rejected before it reached the
 * service — with `Bad Request Exception`, which names nothing. Neither seeded
 * type could be edited at all.
 *
 * Written against the DTO rather than through HTTP because the DTO is where
 * the refusal happened, and this way the rule is checked on every run instead
 * of only when somebody opens the screen.
 */
describe('A2 can save a type whose coded lists came from the seed', () => {
  const payload = {
    name: 'ขอส่วนลด',
    required_docs: [{ code: 'QUOTE_DRAFT', name: 'ใบเสนอราคาฉบับร่าง' }],
    return_reason_codes: [
      { code: 'DOC_INCOMPLETE', name: 'เอกสารไม่ครบ' },
      { code: 'OTHER', name: 'อื่น ๆ (ระบุ)' },
    ],
  };

  it('accepts the shape the screen sends', () => {
    const dto = plainToInstance(UpdateRequestTypeDto, payload);

    expect(fieldsRejecting(dto)).toEqual([]);
  });

  /**
   * The exact payload that produced the reported failure. Kept as a negative
   * so the reason the migration exists stays legible: `label` is not a second
   * accepted spelling, it is the shape that was migrated away.
   */
  it('still refuses the old `label` spelling, naming the field', () => {
    const dto = plainToInstance(UpdateRequestTypeDto, {
      ...payload,
      return_reason_codes: [{ code: 'DOC_INCOMPLETE', label: 'เอกสารไม่ครบ' }],
    });

    expect(fieldsRejecting(dto)).toContain('return_reason_codes[].name');
  });

  /** `[]` reopens the type to every group — a value, not an omission. */
  it('accepts an empty coded list', () => {
    const dto = plainToInstance(UpdateRequestTypeDto, {
      ...payload,
      return_reason_codes: [],
    });

    expect(fieldsRejecting(dto)).toEqual([]);
  });
});

/**
 * REQ-04 — the other half of the same drift.
 *
 * `request-actions.tsx` sent `{ reason_codes: [] }`, a field the API has never
 * had, so every return of a request that was not awaiting approval answered
 * 400. The client wrapper declared that wrong shape faithfully, which is why
 * the compiler had nothing to object to.
 */
describe('REQ-04 return names one code, not a list', () => {
  it('accepts a single code with a note', () => {
    const dto = plainToInstance(ReturnRequestDto, {
      reason_code: 'DOC_INCOMPLETE',
      note: 'ขาดใบเสนอราคา',
    });

    expect(fieldsRejecting(dto)).toEqual([]);
  });

  /**
   * 17 ธ.ค. 2569: whether a code is needed depends on the type's list, which
   * only the service can read. The DTO lets a missing or empty code through and
   * `assertKnownReturnReason` refuses it when the type declares a list
   * (submit-rules.spec.ts).
   */
  it('leaves a missing code to the service — the plural field is still not a code', () => {
    const dto = plainToInstance(ReturnRequestDto, {
      reason_codes: [],
      note: 'ขาดใบเสนอราคา',
    });

    expect(fieldsRejecting(dto)).toEqual([]);
    expect(dto.reason_code).toBeUndefined();
  });

  it('leaves an empty code to the service', () => {
    const dto = plainToInstance(ReturnRequestDto, {
      reason_code: '',
      note: 'ขาดใบเสนอราคา',
    });

    expect(fieldsRejecting(dto)).toEqual([]);
  });

  it('refuses a code that is not a string', () => {
    const dto = plainToInstance(ReturnRequestDto, {
      reason_code: ['DOC_INCOMPLETE'],
      note: 'ขาดใบเสนอราคา',
    });

    expect(fieldsRejecting(dto)).toContain('reason_code');
  });
});

/** A2's "เพิ่มประเภทคำขอ" refused catalog-style codes such as HR-S-001 (12 พ.ย. 2569). */
describe('A2 can create a type whose code carries a hyphen', () => {
  const codeRejected = (code: string) =>
    fieldsRejecting(
      plainToInstance(CreateRequestTypeDto, {
        code,
        name: 'HR Request Careers',
        form_schema: { type: 'object', properties: {} },
      }),
    ).includes('code');

  it('accepts HR-S-001 and HR_CAREERS', () => {
    expect(codeRejected('HR-S-001')).toBe(false);
    expect(codeRejected('HR_CAREERS')).toBe(false);
  });

  it('still refuses lower case and spaces', () => {
    expect(codeRejected('hr-s-001')).toBe(true);
    expect(codeRejected('HR S 001')).toBe(true);
  });
});

describe('A2 SLA warning lead time is 1–168 whole hours, or cleared', () => {
  const rejects = (value: unknown) => [
    fieldsRejecting(
      plainToInstance(UpdateRequestTypeDto, { sla_warn_hours: value }),
    ),
    fieldsRejecting(
      plainToInstance(CreateRequestTypeDto, {
        code: 'IT',
        name: 'ขอ IT',
        form_schema: { type: 'object', properties: {} },
        sla_warn_hours: value,
      }),
    ).filter((field) => field === 'sla_warn_hours'),
  ];

  it.each([1, 4, 168])('accepts %p', (value) => {
    expect(rejects(value)).toEqual([[], []]);
  });

  it('accepts null on update: the box was cleared, back to the default', () => {
    expect(
      fieldsRejecting(
        plainToInstance(UpdateRequestTypeDto, { sla_warn_hours: null }),
      ),
    ).toEqual([]);
  });

  it.each([0, 169, -1, 2.5, '8'])('refuses %p', (value) => {
    expect(rejects(value)).toEqual([['sla_warn_hours'], ['sla_warn_hours']]);
  });
});

describe('a request type description is optional plain text of at most 500 characters', () => {
  const update = (description: unknown) =>
    fieldsRejecting(plainToInstance(UpdateRequestTypeDto, { description }));

  it('accepts text up to the limit, and null to clear it', () => {
    expect(update('ใช้เมื่อต้องการเปลี่ยนค่าบนระบบจริง')).toEqual([]);
    expect(update('ก'.repeat(500))).toEqual([]);
    expect(update(null)).toEqual([]);
  });

  it('refuses 501 characters and anything that is not text', () => {
    expect(update('ก'.repeat(501))).toEqual(['description']);
    expect(update(42)).toEqual(['description']);
  });
});
