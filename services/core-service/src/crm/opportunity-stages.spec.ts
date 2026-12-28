import {
  cleanOpportunityStages,
  DEFAULT_OPPORTUNITY_STAGES,
  isEarlierOpportunityStage,
  isOpenOpportunityStage,
  opportunityStagesOf,
  startingOpportunityStage,
} from './opportunity-stages';

describe('opportunity stages (ตั้งค่าสถานะโอกาสการขาย)', () => {
  it('nothing saved answers the default list, starting at New', () => {
    expect(opportunityStagesOf(undefined)).toEqual(DEFAULT_OPPORTUNITY_STAGES);
    expect(opportunityStagesOf([]).map((row) => row.code)).toEqual([
      'new',
      'qualifying',
      'assign_presales',
      'value_proposition',
      'proposing',
      'negotiating',
      'won',
      'lost',
    ]);
    expect(startingOpportunityStage(opportunityStagesOf([]))).toBe('new');
  });

  it('a saved list missing a system stage gets it back; system stages stay on', () => {
    const rows = opportunityStagesOf([
      { code: 'demo', label: 'Demo', active: false },
      { code: 'qualifying', label: 'Qualify', active: false },
      'junk',
    ]);
    expect(rows.map((row) => row.code)).toEqual([
      'demo',
      'qualifying',
      'proposing',
      'negotiating',
      'won',
      'lost',
    ]);
    expect(rows[0]).toEqual({
      code: 'demo',
      label: 'Demo',
      color: 'default',
      active: false,
    });
    expect(rows[1].active).toBe(true);
    // the first open stage that is on
    expect(startingOpportunityStage(rows)).toBe('qualifying');
  });

  it('only won and lost are closed', () => {
    expect(isOpenOpportunityStage('value_proposition')).toBe(true);
    expect(isOpenOpportunityStage('won')).toBe(false);
    expect(isOpenOpportunityStage('lost')).toBe(false);
  });

  it('the automation moves a deal forward only', () => {
    const stages = opportunityStagesOf([]);
    expect(isEarlierOpportunityStage(stages, 'new', 'proposing')).toBe(true);
    expect(
      isEarlierOpportunityStage(stages, 'value_proposition', 'proposing'),
    ).toBe(true);
    expect(isEarlierOpportunityStage(stages, 'negotiating', 'proposing')).toBe(
      false,
    );
    expect(isEarlierOpportunityStage(stages, 'won', 'negotiating')).toBe(false);
    expect(isEarlierOpportunityStage(stages, 'gone', 'proposing')).toBe(false);
  });

  it('a saved list is cleaned: codes lowercased, system stages kept on', () => {
    const rows = cleanOpportunityStages([
      ...DEFAULT_OPPORTUNITY_STAGES.map((row) =>
        row.code === 'won' ? { ...row, active: false } : row,
      ),
      { code: ' Demo_Poc ', label: ' Demo / POC ' },
    ]);
    expect(rows.find((row) => row.code === 'won')?.active).toBe(true);
    expect(rows[rows.length - 1]).toEqual({
      code: 'demo_poc',
      label: 'Demo / POC',
      color: 'default',
      active: true,
    });
  });

  it.each([
    ['a bad code', [...DEFAULT_OPPORTUNITY_STAGES, { code: '1x', label: 'x' }]],
    ['no label', [...DEFAULT_OPPORTUNITY_STAGES, { code: 'x', label: ' ' }]],
    [
      'a repeated code',
      [...DEFAULT_OPPORTUNITY_STAGES, { code: 'new', label: 'New 2' }],
    ],
    [
      'a system stage removed',
      DEFAULT_OPPORTUNITY_STAGES.filter((row) => row.code !== 'proposing'),
    ],
  ])('refuses %s', (_name, input) => {
    expect(() => cleanOpportunityStages(input)).toThrow();
  });
});
