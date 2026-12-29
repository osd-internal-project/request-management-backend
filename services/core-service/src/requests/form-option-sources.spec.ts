import { FormOptionSources } from './form-option-sources';

describe('an answer that is no longer in its master list', () => {
  it('is reported at the field or the table cell that holds it', async () => {
    const sources = new FormOptionSources();
    sources.register({
      name: 'cost_centers',
      label: 'ศูนย์ต้นทุน',
      unknownValues: (_companyId, values) =>
        Promise.resolve(values.filter((value) => value === 'CC-OLD')),
    });
    const center = { type: 'string', 'x-options-source': 'cost_centers' };
    const schema = {
      properties: {
        cost_center: center,
        lines: { type: 'array', items: { properties: { center } } },
      },
    };

    await expect(
      sources.assertValid('company-osd', schema, {
        cost_center: 'CC-OLD',
        lines: [{ center: 'CC-1' }, { center: 'CC-OLD' }],
      }),
    ).rejects.toMatchObject({
      details: [{ field: 'cost_center' }, { field: 'lines[1].center' }],
    });
  });
});
