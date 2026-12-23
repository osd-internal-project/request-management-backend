import { Permission } from './permissions';

/**
 * สิทธิ์เดิมที่ถูกแยกตามหน้าจอ (30 พ.ย. 2569) → สิทธิ์ใหม่ที่ผู้ถือเดิมต้องได้ด้วย เพื่อไม่ให้ใครเสียสิทธิ์.
 * migration `*_permission_split_by_screen` คัดลอก grant ตามตารางนี้ และ seed ใช้ตารางเดียวกัน.
 */
export const SPLIT_GRANTS = {
  'crm.sales.read': [
    'crm.deal.read',
    'crm.quotation.read',
    'crm.order.read',
    'crm.target.read',
    // การ์ดเลขหมายที่จองบนหน้าดีล (22 ธ.ค. 2569) — เคยเห็นด้วย crm.deal.read
    'crm.phonenumber.read',
  ],
  'crm.sales.manage': [
    'crm.deal.manage',
    'crm.quotation.manage',
    'crm.order.manage',
    'crm.visit.manage',
  ],
  'crm.customer.read': ['crm.keeper.read'],
  'crm.customer.manage': ['crm.keeper.manage'],
  'crm.lead.read': [
    'crm.targetaccount.read',
    'agent.find.read',
    'agent.research.read',
    'agent.products.read',
    'agent.proposal.read',
    // แดชบอร์ดงานขายบน Lead (14 ธ.ค. 2569) — รายการทำงานของคนที่ถือ Lead
    'crm.followup.read',
    'crm.weeklysummary.read',
  ],
  // ภาพรวมและเทียบรายคน — เฉพาะผู้ที่เห็น Lead ทั้งบริษัท
  'crm.lead.read.all': ['crm.salesoverview.read', 'crm.salesexecutive.read'],
  'crm.lead.manage': [
    'crm.targetaccount.manage',
    'agent.find.manage',
    'agent.research.manage',
    'agent.products.manage',
    'agent.proposal.manage',
  ],
  'integration.crm.sales.read': [
    'integration.crm.deal.read',
    'integration.crm.quotation.read',
    'integration.crm.order.read',
    'integration.crm.target.read',
  ],
  'integration.crm.sales.manage': [
    'integration.crm.deal.manage',
    'integration.crm.quotation.manage',
    'integration.crm.order.manage',
  ],
  'integration.crm.lead.read': ['integration.crm.targetaccount.read'],
  'integration.crm.lead.manage': ['integration.crm.targetaccount.manage'],
} as const satisfies Partial<Record<Permission, readonly Permission[]>>;

const IMPLIED: Readonly<Record<string, readonly Permission[] | undefined>> =
  SPLIT_GRANTS;

/** The set plus every split permission its old grants imply, without duplicates. */
export function withSplitGrants<T extends string>(
  permissions: readonly T[],
): (T | Permission)[] {
  const out = new Set<T | Permission>(permissions);
  for (const held of permissions) {
    for (const implied of IMPLIED[held] ?? []) out.add(implied);
  }
  return [...out];
}
