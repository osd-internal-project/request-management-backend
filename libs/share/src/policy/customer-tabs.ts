import { Permission } from './permissions';

/**
 * แท็บหน้าลูกค้า 360° (2 ธ.ค. 2569) → สิทธิ์ของ module ที่ข้อมูลแท็บนั้นมาจาก
 * (`null` = ข้อมูลของลูกค้าเอง, หลายตัว = ถือตัวใดตัวหนึ่ง). แท็บขึ้นเมื่อถือทั้งสองตัว.
 * migration `*_customer_tab_permissions` มอบตามตารางนี้ และ seed ใช้ตารางเดียวกัน.
 */
export const CUSTOMER_TABS = {
  'c360.contacts.read': null,
  'c360.account.read': 'crm.keeper.read',
  'c360.locations.read': null,
  'c360.branches.read': null,
  'c360.segments.read': null,
  'c360.deals.read': 'crm.deal.read',
  'c360.quotations.read': 'crm.quotation.read',
  'c360.pricing-exceptions.read': 'crm.sales.read',
  'c360.versions.read': 'crm.sales.read',
  'c360.installed-base.read': 'service.asset.read',
  'c360.entitlements.read': 'service.asset.read',
  'c360.orders.read': 'crm.order.read',
  'c360.requests.read': 'request.read',
  'c360.coordination.read': ['ticket.read', 'calllog.read'],
  'c360.contracts.read': null,
  'c360.projects.read': null,
  'c360.cases.read': 'request.read',
  'c360.history.read': null,
  'c360.timeline.read': null,
  'c360.kyc.read': null,
  'c360.financials.read': 'crm.customer.financial.read',
  'c360.assets.read': 'service.asset.read',
} as const satisfies Record<string, Permission | readonly Permission[] | null>;

export type CustomerTabPermission = keyof typeof CUSTOMER_TABS;

/** แท็บที่เพิ่มหลังแยกสิทธิ์รายแท็บ: ไม่มีใครเคยเห็นมาก่อน ผู้ดูแลเปิดให้เอง. */
export const TABS_ADDED_LATER: ReadonlySet<string> = new Set([
  'c360.coordination.read',
] satisfies CustomerTabPermission[]);

/**
 * The set plus every customer tab it could already see before tabs had their
 * own permission: all of them for a `crm.customer.read` holder, less the ones
 * whose data comes from a module the set does not hold.
 */
export function withCustomerTabGrants<T extends string>(
  permissions: readonly T[],
): (T | Permission)[] {
  const out = new Set<T | Permission>(permissions);
  if (!permissions.includes('crm.customer.read' as T)) return [...out];

  const held = new Set<string>(permissions);
  for (const [tab, pair] of Object.entries(CUSTOMER_TABS)) {
    if (TABS_ADDED_LATER.has(tab) || Array.isArray(pair)) continue;
    if (pair === null || held.has(pair as string)) out.add(tab as Permission);
  }
  return [...out];
}
