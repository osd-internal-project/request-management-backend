import { AppError, hasPermission } from '@request-management/share';
import type {
  CustomerTabPermission,
  Principal,
} from '@request-management/share';

/** 403 unless the viewer's roles open at least one of these customer tabs. */
export function assertCustomerTab(
  principal: Principal,
  ...tabs: CustomerTabPermission[]
): void {
  if (tabs.some((tab) => hasPermission(principal, tab))) return;
  throw new AppError('FORBIDDEN', 'ไม่มีสิทธิ์ดูแท็บนี้ของลูกค้า');
}

/**
 * The detail with the lists of tabs the viewer may not open emptied, not just
 * hidden on screen. `object`: the repository's include is not in its return type.
 */
export function withoutHiddenTabs<T extends object>(
  customer: T,
  principal: Principal,
): T {
  const sees = (tab: CustomerTabPermission) => hasPermission(principal, tab);
  return {
    ...customer,
    ...(sees('c360.contacts.read') ? {} : { contacts: [] }),
    ...(sees('c360.locations.read') ? {} : { locations: [] }),
    ...(sees('c360.branches.read') ? {} : { branchCustomers: [] }),
    ...(sees('c360.segments.read') ? {} : { segments: [] }),
  };
}
