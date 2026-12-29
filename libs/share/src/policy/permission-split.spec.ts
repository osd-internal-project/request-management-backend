import { ALL_PERMISSIONS } from './permissions';
import { SPLIT_GRANTS, withSplitGrants } from './permission-split';

describe('permission split by screen (30 พ.ย. 2569)', () => {
  it('a holder of the old sales read keeps every screen it used to open', () => {
    expect(withSplitGrants(['crm.sales.read'])).toEqual([
      'crm.sales.read',
      'crm.deal.read',
      'crm.quotation.read',
      'crm.order.read',
      'crm.target.read',
      'crm.phonenumber.read',
    ]);
  });

  it('leaves a set with no split permission untouched', () => {
    expect(withSplitGrants(['request.read', 'audit.read'])).toEqual([
      'request.read',
      'audit.read',
    ]);
  });

  it('never duplicates a permission already held', () => {
    expect(withSplitGrants(['crm.customer.read', 'crm.keeper.read'])).toEqual([
      'crm.customer.read',
      'crm.keeper.read',
    ]);
  });

  it('every key and every implied permission is in the catalog', () => {
    const named = Object.entries(SPLIT_GRANTS).flatMap(([from, to]) => [
      from,
      ...to,
    ]);
    expect(
      named.filter(
        (code) => !(ALL_PERMISSIONS as readonly string[]).includes(code),
      ),
    ).toEqual([]);
  });
});
