import {
  cleanLeadSources,
  DEFAULT_LEAD_SOURCES,
  leadSourcesOf,
} from './lead-sources';

describe('lead sources (ตั้งค่า CRM → แหล่งที่มาของ Lead)', () => {
  it('nothing saved answers the default list, event included', () => {
    expect(leadSourcesOf(undefined)).toEqual(DEFAULT_LEAD_SOURCES);
    expect(leadSourcesOf([])).toHaveLength(11);
    expect(leadSourcesOf([]).map((row) => row.code)).toContain('event');
  });

  it('a saved list is answered as saved, malformed rows dropped', () => {
    expect(
      leadSourcesOf([
        { code: 'expo', label: 'Expo', active: false },
        { code: 'walk-in', label: 'Walk-in' },
        { label: 'no code' },
        'junk',
      ]),
    ).toEqual([
      { code: 'expo', label: 'Expo', active: false },
      { code: 'walk-in', label: 'Walk-in', active: true },
    ]);
  });

  it('cleans codes and labels, keeping the order given', () => {
    expect(
      cleanLeadSources([
        { code: ' Direct-Sales ', label: ' Direct Sales ' },
        { code: 'event', label: 'Event', active: false },
      ]),
    ).toEqual([
      { code: 'direct-sales', label: 'Direct Sales', active: true },
      { code: 'event', label: 'Event', active: false },
    ]);
  });

  it.each([
    ['a code with spaces', [{ code: 'direct sales', label: 'x' }]],
    ['a blank label', [{ code: 'web', label: '  ' }]],
    [
      'a code given twice',
      [
        { code: 'web', label: 'Web' },
        { code: 'WEB', label: 'Web 2' },
      ],
    ],
  ])('refuses %s', (_name, input) => {
    expect(() => cleanLeadSources(input)).toThrow();
  });
});
