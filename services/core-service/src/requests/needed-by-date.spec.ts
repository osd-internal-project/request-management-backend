import {
  FI05_FORM_SCHEMA,
  FI06_FORM_SCHEMA,
} from '../../../../libs/prisma/petty-cash-types';
import { SOP_DOCREQ_FORM } from '../../../../libs/prisma/sop-docreq-flow';
import { withDisbursementBindings } from '../../../../libs/prisma/disbursement-flows';
import {
  answersWithNeededBy,
  calendarDate,
  isPastDay,
  neededByChangedIn,
  neededByEdit,
  neededByOf,
  neededByText,
  requiresNeededBy,
  takeNeededBy,
} from './needed-by-date';

const day = (value: string) => new Date(`${value}T00:00:00.000Z`);
/** An instant given as Bangkok wall time. */
const bangkok = (value: string) => new Date(`${value}+07:00`);
const WORKDAY_END = 17 * 60 + 30;

describe('วันที่ต้องการ: reading a date', () => {
  it('keeps the day it was given, in Bangkok and in UTC', () => {
    const date = calendarDate('2027-01-15');
    expect(date).toEqual(day('2027-01-15'));
    expect(neededByText(date)).toBe('2027-01-15');
    expect(
      new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Bangkok' }).format(
        date!,
      ),
    ).toBe('2027-01-15');
  });

  it.each([
    '2026-02-31',
    '2026-13-01',
    '0000-01-01',
    '15/01/2027',
    '2027-1-5',
    '2027-01-15T00:00:00Z',
    'อาทิตย์หน้า',
    '',
    20270115,
    null,
  ])('has no day in %p', (value) => {
    expect(calendarDate(value)).toBeNull();
  });
});

describe('วันที่ต้องการ: taking it out of a body', () => {
  it('reads the new field first, then needed_by_date, then needed_by', () => {
    const form = { needed_by_date: '2027-01-16', needed_by: '2027-01-17' };
    expect(takeNeededBy('2027-01-15', form).neededByDate).toEqual(
      day('2027-01-15'),
    );
    expect(takeNeededBy(undefined, form).neededByDate).toEqual(
      day('2027-01-16'),
    );
    expect(
      takeNeededBy(undefined, { ...form, needed_by_date: '' }).neededByDate,
    ).toEqual(day('2027-01-17'));
  });

  it('takes both old names out of the form and nothing else', () => {
    const form = {
      subject: 'x',
      needed_by_date: '2027-01-16',
      needed_by: '2027-01-17',
      items: [{ needed_by: '2027-01-18' }],
    };
    expect(takeNeededBy(undefined, form).answers).toEqual({
      subject: 'x',
      items: [{ needed_by: '2027-01-18' }],
    });
    // the caller's own object is left alone
    expect(form.needed_by).toBe('2027-01-17');
  });

  it('tells "nothing said" from "no date"', () => {
    expect(takeNeededBy(undefined, { a: 1 }).neededByDate).toBeUndefined();
    expect(takeNeededBy(undefined).neededByDate).toBeUndefined();
    expect(
      takeNeededBy(null, { needed_by: '2027-01-17' }).neededByDate,
    ).toBeNull();
    expect(takeNeededBy(undefined, { needed_by: '' }).neededByDate).toBeNull();
  });

  it.each([
    ['the new field', '2026-02-31', {}],
    ['an empty new field', '', {}],
    ['an old name', undefined, { needed_by: '2026-02-31' }],
    ['an old name that is not text', undefined, { needed_by_date: 20260231 }],
  ])('refuses a day that does not exist in %s', (_where, given, form) => {
    expect(() => takeNeededBy(given, form)).toThrow(
      expect.objectContaining({
        code: 'VALIDATION_FAILED',
        httpStatus: 400,
        details: [expect.objectContaining({ field: 'needed_by_date' })],
      }) as Error,
    );
  });
});

describe('วันที่ต้องการ: a request from before the column', () => {
  it('is read from its form, needed_by_date first, a wrong one skipped', () => {
    expect(neededByOf({ formData: { needed_by: '2026-10-08' } })).toEqual(
      day('2026-10-08'),
    );
    expect(
      neededByOf({
        formData: { needed_by_date: '2026-02-31', needed_by: '2026-10-08' },
      }),
    ).toEqual(day('2026-10-08'));
    expect(
      neededByOf({
        neededByDate: day('2027-01-15'),
        formData: { needed_by: '2026-10-08' },
      }),
    ).toEqual(day('2027-01-15'));
    expect(neededByOf({ formData: null })).toBeNull();
  });
});

describe('วันที่ต้องการ: what reads answers by key', () => {
  it('finds the date under both old names', () => {
    expect(
      answersWithNeededBy({
        neededByDate: day('2027-01-15'),
        formData: { amount: 5 },
      }),
    ).toEqual({
      amount: 5,
      needed_by_date: '2027-01-15',
      needed_by: '2027-01-15',
    });
  });

  it('gets the form as it is when there is no date in the column', () => {
    const formData = { needed_by: '2026-10-08' };
    expect(answersWithNeededBy({ neededByDate: null, formData })).toBe(
      formData,
    );
  });
});

describe('วันที่ต้องการ: an edit', () => {
  const old = {
    status: 'returned' as const,
    neededByDate: day('2026-10-08'),
    formData: { purpose: 'x', needed_by: '2026-10-08' },
  };

  it('leaves the stored names alone when the date is not what changed', () => {
    expect(neededByEdit(old, undefined, { purpose: 'y' })).toEqual({
      form: { purpose: 'y', needed_by: '2026-10-08' },
      change: null,
    });
    expect(neededByEdit(old, '2026-10-08', undefined)).toEqual({
      form: undefined,
      change: null,
    });
  });

  it('sends the old names out of the form with a new date, and records it', () => {
    expect(neededByEdit(old, '2027-01-20', undefined)).toEqual({
      form: { purpose: 'x' },
      change: {
        neededByDate: day('2027-01-20'),
        field: {
          field: 'needed_by_date',
          title: 'วันที่ต้องการ',
          before: '2026-10-08',
          after: '2027-01-20',
        },
      },
    });
  });

  it('clears it with null, and the old name does not bring it back', () => {
    const { form, change } = neededByEdit(old, null, { purpose: 'x' });
    expect(form).toEqual({ purpose: 'x' });
    expect(change?.neededByDate).toBeNull();
    expect(neededByOf({ neededByDate: null, formData: form })).toBeNull();
  });

  it('is refused under either name once the request is on its way', () => {
    for (const status of ['submitted', 'in_progress', 'approved'] as const) {
      const request = { ...old, status };
      for (const edit of [
        () => neededByEdit(request, '2027-01-20', undefined),
        () => neededByEdit(request, undefined, { needed_by: '2027-01-20' }),
        () => neededByEdit(request, undefined, { needed_by_date: '' }),
      ]) {
        expect(edit).toThrow(
          expect.objectContaining({
            code: 'VALIDATION_FAILED',
            details: [
              { field: 'needed_by_date', reason: 'locked_after_submit' },
            ],
          }) as Error,
        );
      }
    }
  });

  it('takes a whole form sent back with its old name unchanged, even a wrong date', () => {
    const request = {
      status: 'in_progress' as const,
      neededByDate: null,
      formData: { purpose: 'x', needed_by: 'อาทิตย์หน้า' },
    };
    expect(
      neededByEdit(request, undefined, {
        purpose: 'y',
        needed_by: 'อาทิตย์หน้า',
      }),
    ).toEqual({
      form: { purpose: 'y', needed_by: 'อาทิตย์หน้า' },
      change: null,
    });
  });
});

describe('วันที่ต้องการ: who must give it', () => {
  it('is the advance form, by its tag and `required`, not by a type code', () => {
    expect(requiresNeededBy(withDisbursementBindings(FI05_FORM_SCHEMA))).toBe(
      true,
    );
    expect(requiresNeededBy(withDisbursementBindings(FI06_FORM_SCHEMA))).toBe(
      false,
    );
    // required, but feeds no disbursement
    expect(SOP_DOCREQ_FORM.required).toContain('needed_by');
    expect(requiresNeededBy(SOP_DOCREQ_FORM)).toBe(false);
  });

  it('follows the tag to a renamed key, and stops when it is not required', () => {
    const properties = { use_on: { 'x-bind': 'disbursement.needed_by' } };
    expect(requiresNeededBy({ required: ['use_on'], properties })).toBe(true);
    expect(requiresNeededBy({ required: [], properties })).toBe(false);
    expect(requiresNeededBy(null)).toBe(false);
  });
});

describe('วันที่ต้องการ: a day that is over', () => {
  it.each([
    ['2027-01-15T17:29:00', 'H8X5', false],
    ['2027-01-15T17:31:00', 'H8X5', true],
    ['2027-01-15T17:31:00', 'H8X7', true],
    ['2027-01-15T17:31:00', 'H24X7', false],
    ['2027-01-15T23:59:59', 'H24X7', false],
    ['2027-01-16T00:00:00', 'H24X7', true],
    // 00:30 in Bangkok is still the day before in UTC
    ['2027-01-15T00:30:00', 'H8X5', false],
    ['2027-01-16T00:30:00', 'H8X5', true],
    ['2027-01-14T23:59:00', 'H8X5', false],
  ] as const)('at %s with %s coverage: %p', (at, coverage, past) => {
    expect(
      isPastDay(day('2027-01-15'), bangkok(at), coverage, WORKDAY_END),
    ).toBe(past);
  });
});

describe('วันที่ต้องการ: changed since the last submit', () => {
  const edit = (before: unknown, after: unknown, field = 'needed_by_date') => ({
    fields: [{ field, before, after }],
  });

  it('compares with what the first edit found', () => {
    expect(neededByChangedIn([], day('2026-10-08'))).toBe(false);
    expect(
      neededByChangedIn(
        [{ fields: [{ field: 'note' }] }, {}],
        day('2026-10-08'),
      ),
    ).toBe(false);
    expect(
      neededByChangedIn([edit('2026-10-01', '2026-10-08')], day('2026-10-08')),
    ).toBe(true);
    expect(
      neededByChangedIn([edit(null, '2026-10-08')], day('2026-10-08')),
    ).toBe(true);
  });

  it('is not changed when it was put back', () => {
    expect(
      neededByChangedIn(
        [edit('2026-10-08', '2026-11-01'), edit('2026-11-01', '2026-10-08')],
        day('2026-10-08'),
      ),
    ).toBe(false);
  });

  it('reads edits made under the old names', () => {
    expect(
      neededByChangedIn(
        [edit('2026-10-01', '2026-10-08', 'needed_by')],
        day('2026-10-08'),
      ),
    ).toBe(true);
  });
});
