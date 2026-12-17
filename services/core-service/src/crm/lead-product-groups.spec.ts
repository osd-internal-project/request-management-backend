import {
  cleanLeadProductGroups,
  DEFAULT_LEAD_PRODUCT_GROUPS,
  leadProductGroupsOf,
  splitSubProducts,
} from './lead-product-groups';

describe('lead product groups', () => {
  it('nothing saved gives the defaults, Solution among them', () => {
    expect(leadProductGroupsOf(undefined)).toEqual(DEFAULT_LEAD_PRODUCT_GROUPS);
    expect(leadProductGroupsOf([])).toEqual([
      { name: 'Solution', active: true, solution: true, subProducts: [] },
    ]);
  });

  it('reads a saved list, dropping what is not a group', () => {
    expect(
      leadProductGroupsOf([
        {
          name: 'Network',
          subProducts: [{ name: 'Router' }, { name: 'Switch', active: false }, 7],
        },
        { name: 'Solution', solution: true, subProducts: [{ name: 'X' }] },
        'junk',
      ]),
    ).toEqual([
      {
        name: 'Network',
        active: true,
        solution: false,
        subProducts: [
          { name: 'Router', active: true },
          { name: 'Switch', active: false },
        ],
      },
      { name: 'Solution', active: true, solution: true, subProducts: [] },
    ]);
  });

  it('cleans what the admin screen sends', () => {
    expect(
      cleanLeadProductGroups([
        { name: ' Network ', sub_products: [{ name: ' Router ' }] },
        { name: 'Solution', solution: true, sub_products: [{ name: 'X' }] },
      ]),
    ).toEqual([
      {
        name: 'Network',
        active: true,
        solution: false,
        subProducts: [{ name: 'Router', active: true }],
      },
      { name: 'Solution', active: true, solution: true, subProducts: [] },
    ]);
  });

  it.each([
    [[{ name: ' ' }]],
    [[{ name: 'Network' }, { name: 'network' }]],
    [[{ name: 'Network', sub_products: [{ name: '' }] }]],
    [[{ name: 'Network', sub_products: [{ name: 'A, B' }] }]],
    [[{ name: 'Network', sub_products: [{ name: 'A' }, { name: 'a' }] }]],
  ])('refuses %j', (input) => {
    expect(() => cleanLeadProductGroups(input)).toThrow();
  });

  it('splits the Sub Products a Lead holds', () => {
    expect(splitSubProducts(' Router, Switch ,Router,')).toEqual([
      'Router',
      'Switch',
    ]);
    expect(splitSubProducts(null)).toEqual([]);
  });
});
