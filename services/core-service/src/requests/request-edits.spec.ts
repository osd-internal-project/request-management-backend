import { formChanges, lockedFieldsOf } from './request-edits';

const schema = {
  properties: {
    purpose: { type: 'string', title: 'วัตถุประสงค์', 'x-bind': 'disbursement.purpose' },
    expense_items: {
      type: 'array',
      title: 'รายการ',
      items: {
        properties: { amount: { type: 'number', 'x-bind': 'disbursement.lines.amount' } },
      },
    },
    payee: { type: 'string', title: 'ผู้รับเงิน' },
    budget: { type: 'number', title: 'งบประมาณ' },
    priority: { type: 'string', title: 'ความสำคัญ' },
    margin: { type: 'number', title: 'กำไร', 'x-computed': { kind: 'margin_pct' } },
    id_card: { type: 'string', title: 'เลขบัตร', 'x-sensitive': true },
    note: { type: 'string', title: 'หมายเหตุ' },
  },
};

describe('lockedFieldsOf', () => {
  it('locks what a module reads, what a ladder tests and what is computed — nothing else', () => {
    expect(lockedFieldsOf(schema, ['payee'], ['priority'])).toEqual({
      purpose: 'bound',
      expense_items: 'bound',
      payee: 'bound',
      priority: 'approval_condition',
      margin: 'computed',
    });
  });

  it('keeps a computed field that a ladder tests locked as a condition', () => {
    expect(lockedFieldsOf(schema, [], ['margin'])).toMatchObject({
      margin: 'approval_condition',
    });
  });

  it('locks nothing on a form with no markers', () => {
    expect(lockedFieldsOf({ properties: { note: { type: 'string' } } }, [], [])).toEqual({});
  });
});

describe('formChanges', () => {
  it('lists each changed answer with its title, before and after', () => {
    expect(
      formChanges(
        schema,
        { note: 'เดิม', budget: 100, expense_items: [{ amount: 1 }] },
        { note: 'ใหม่', budget: 100, expense_items: [{ amount: 1 }], extra: 'x' },
      ),
    ).toEqual([
      { field: 'note', title: 'หมายเหตุ', before: 'เดิม', after: 'ใหม่' },
      { field: 'extra', title: 'extra', before: undefined, after: 'x' },
    ]);
  });

  it('records a sensitive field by name only', () => {
    expect(formChanges(schema, { id_card: '1111' }, { id_card: '2222' })).toEqual([
      { field: 'id_card', title: 'เลขบัตร', sensitive: true },
    ]);
  });
});
