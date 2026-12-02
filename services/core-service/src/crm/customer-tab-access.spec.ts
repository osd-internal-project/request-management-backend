import type { Principal } from '@request-management/share';
import { assertCustomerTab, withoutHiddenTabs } from './customer-tab-access';

const viewer = (permissions: string[]) => ({ permissions }) as unknown as Principal;

const detail = {
  id: 'c1',
  nameTh: 'ลูกค้า',
  contacts: [{ id: 'ct1' }],
  locations: [{ id: 'l1' }],
  branchCustomers: [{ id: 'b1' }],
  segments: [{ id: 's1' }],
};

describe('customer tab access (2 ธ.ค. 2569)', () => {
  it('empties the lists of tabs the viewer cannot open and keeps the rest', () => {
    expect(
      withoutHiddenTabs(detail, viewer(['c360.contacts.read', 'c360.segments.read'])),
    ).toEqual({
      id: 'c1',
      nameTh: 'ลูกค้า',
      contacts: [{ id: 'ct1' }],
      locations: [],
      branchCustomers: [],
      segments: [{ id: 's1' }],
    });
  });

  it('leaves the detail whole for a viewer holding every list tab', () => {
    expect(
      withoutHiddenTabs(
        detail,
        viewer([
          'c360.contacts.read',
          'c360.locations.read',
          'c360.branches.read',
          'c360.segments.read',
        ]),
      ),
    ).toEqual(detail);
  });

  it('refuses a tab the viewer does not hold, passes when any named tab is held', () => {
    expect(() => assertCustomerTab(viewer(['crm.customer.read']), 'c360.kyc.read')).toThrow(
      'ไม่มีสิทธิ์ดูแท็บนี้ของลูกค้า',
    );
    expect(() =>
      assertCustomerTab(viewer(['c360.cases.read']), 'c360.requests.read', 'c360.cases.read'),
    ).not.toThrow();
  });
});
