import { presalesFactsOf, projectTypeCodeOf } from './presales-request-rules';

const SCHEMA = {
  type: 'object',
  properties: {
    subject: { type: 'string', 'x-bind': 'presales.title' },
    kind: { type: 'string', 'x-bind': 'presales.project_type' },
    urgency: { type: 'string', 'x-bind': 'presales.priority' },
    budget: { type: 'number', 'x-bind': 'presales.customer_budget' },
    close_on: { type: 'string', 'x-bind': 'presales.expected_close_date' },
    need_by: { type: 'string', 'x-bind': 'presales.required_date' },
  },
};

describe('CD-297 presalesFactsOf', () => {
  it('reads each fact through its x-bind tag, whatever the field is called', () => {
    expect(
      presalesFactsOf(SCHEMA, {
        subject: '  Firewall สาขาใหม่ ',
        kind: 'SECURITY - Security',
        urgency: 'เร่งด่วน',
        budget: 1500000,
        close_on: '2027-01-31',
        need_by: '2026-12-25',
      }),
    ).toEqual({
      title: 'Firewall สาขาใหม่',
      projectTypeCode: 'SECURITY',
      projectTypeName: 'Security',
      priority: 'URGENT',
      customerBudget: '1500000.00',
      expectedCloseDate: new Date('2027-01-31T00:00:00.000Z'),
      requiredDate: new Date('2026-12-25T00:00:00.000Z'),
    });
  });

  it('falls back to the plain keys on a form with no tags', () => {
    const facts = presalesFactsOf(
      { type: 'object', properties: {} },
      { title: 'ขยาย Wi-Fi', project_type: 'NETWORK', priority: 'ปานกลาง' },
    );
    expect(facts).toMatchObject({
      title: 'ขยาย Wi-Fi',
      projectTypeCode: 'NETWORK',
      projectTypeName: null,
      priority: 'MEDIUM',
    });
  });

  it('leaves out what was not answered or does not parse, rather than guessing', () => {
    expect(
      presalesFactsOf(SCHEMA, {
        urgency: 'ด่วนที่สุด',
        budget: -1,
        close_on: '31/01/2027',
        need_by: '2026-02-30',
      }),
    ).toEqual({
      title: '',
      projectTypeCode: null,
      projectTypeName: null,
      priority: null,
      customerBudget: null,
      expectedCloseDate: null,
      requiredDate: null,
    });
  });

  it('keeps a hyphenated project type name whole', () => {
    expect(
      presalesFactsOf(SCHEMA, { kind: 'MA - Managed Service - MA' }),
    ).toMatchObject({
      projectTypeCode: 'MA',
      projectTypeName: 'Managed Service - MA',
    });
    expect(projectTypeCodeOf('NETWORK')).toBe('NETWORK');
  });

  it('takes a budget typed with thousands separators', () => {
    expect(
      presalesFactsOf(SCHEMA, { budget: '2,500,000.5' }).customerBudget,
    ).toBe('2500000.50');
  });
});
