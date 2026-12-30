import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ALL_PERMISSIONS, PERMISSIONS } from './permissions';
import {
  CUSTOMER_TABS,
  TABS_ADDED_LATER,
  withCustomerTabGrants,
} from './customer-tabs';

describe('customer tab permissions (2 ธ.ค. 2569)', () => {
  it('a customer reader with no other module keeps only the tabs of its own data', () => {
    expect(withCustomerTabGrants(['crm.customer.read'])).toEqual([
      'crm.customer.read',
      'c360.contacts.read',
      'c360.locations.read',
      'c360.branches.read',
      'c360.segments.read',
      'c360.contracts.read',
      'c360.projects.read',
      'c360.history.read',
      'c360.timeline.read',
      'c360.kyc.read',
    ]);
  });

  it('adds a module tab only with that module', () => {
    const granted = withCustomerTabGrants([
      'crm.customer.read',
      'crm.deal.read',
      'request.read',
    ]);
    expect(granted).toEqual(
      expect.arrayContaining([
        'c360.deals.read',
        'c360.requests.read',
        'c360.cases.read',
      ]),
    );
    expect(granted).not.toContain('c360.quotations.read');
    expect(granted).not.toContain('c360.financials.read');
  });

  it('grants no tab without crm.customer.read', () => {
    expect(withCustomerTabGrants(['crm.deal.read', 'request.read'])).toEqual([
      'crm.deal.read',
      'request.read',
    ]);
  });

  it('a tab added later is never handed out on its own', () => {
    expect(
      withCustomerTabGrants(['crm.customer.read', 'ticket.read', 'calllog.read']),
    ).not.toContain('c360.coordination.read');
  });

  it('the migration grants by the same table', () => {
    const sql = readFileSync(
      join(
        __dirname,
        '../../../prisma/migrations/20261202100000_customer_tab_permissions/migration.sql',
      ),
      'utf8',
    );
    const rows = [...sql.matchAll(/\('(c360\.[a-z-]+\.read)', (NULL|'[a-z.]+')\)/g)];
    expect(
      Object.fromEntries(
        rows.map(([, tab, pair]) => [
          tab,
          pair === 'NULL' ? null : pair.slice(1, -1),
        ]),
      ),
    ).toEqual(
      Object.fromEntries(
        Object.entries(CUSTOMER_TABS).filter(
          ([tab]) => !TABS_ADDED_LATER.has(tab),
        ),
      ),
    );
  });

  it('names every c360 permission exactly once, pairs from the catalog', () => {
    expect(Object.keys(CUSTOMER_TABS)).toEqual([...PERMISSIONS.c360]);
    const pairs = Object.values(CUSTOMER_TABS)
      .flat()
      .filter(
      (pair): pair is NonNullable<typeof pair> => pair !== null,
    );
    expect(
      pairs.filter((code) => !(ALL_PERMISSIONS as readonly string[]).includes(code)),
    ).toEqual([]);
  });
});
