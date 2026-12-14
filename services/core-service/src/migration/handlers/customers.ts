import {
  isValidThaiTaxId,
  normalizeCustomerName,
} from '../../crm/customer-name';
import {
  auditCreated,
  findCustomer,
  findRef,
  resolveOwner,
  saveRef,
} from '../lookup';
import type {
  FinishNote,
  KindHandler,
  RowContext,
  RowData,
} from '../migration.types';
import { digits, RowReader } from '../row-values';

const TYPES = ['corporate', 'individual', 'government'] as const;
const STATUSES = ['active', 'inactive', 'suspended'] as const;
const CONTACT_ROLES = [
  'decision_maker',
  'user',
  'procurement',
  'finance',
  'other',
] as const;

/** รหัสลูกค้าระหว่างรอรหัสจริงจาก Odoo (14 ธ.ค. 2569) — เขียนทับเมื่อ Odoo ตอบ. */
export function temporaryCustomerCode(
  companyCode: string,
  legacyCode: string,
): string {
  return `TMP-${companyCode}-${legacyCode}`.slice(0, 60);
}

export const customersHandler: KindHandler = {
  kind: 'customers',
  after: [],
  columns: [
    { key: 'legacy_code', required: true, example: '03062' },
    { key: 'type', type: 'enum', values: TYPES, example: 'corporate' },
    { key: 'name_th', required: true, example: 'บริษัท ตัวอย่าง จำกัด' },
    { key: 'name_en', example: 'Example Co., Ltd.' },
    { key: 'tax_id', example: '0105549126493' },
    { key: 'branch_code', example: '00000' },
    { key: 'branch_name', example: 'สำนักงานใหญ่' },
    { key: 'head_office_legacy_code' },
    { key: 'status', type: 'enum', values: STATUSES, example: 'active' },
    { key: 'inactive_reason' },
    { key: 'customer_group', example: 'Customer OSD' },
    { key: 'owner', example: 'somchai' },
    { key: 'created_at', type: 'datetime', example: '2020-01-09 11:10' },
  ],
  keyOf: (row) => (row.legacy_code ?? '').trim(),
  // สาขาอ้างสำนักงานใหญ่ที่อาจอยู่แถวถัดไป — ทำหลังแถวที่ไม่มีสำนักงานใหญ่
  passOf: (row) => ((row.head_office_legacy_code ?? '').trim() ? 1 : 0),

  async process(row, rowNo, ctx, db) {
    const r = new RowReader(row);
    const legacyCode = r.need('legacy_code', 60);
    const nameTh = r.need('name_th', 300);
    const type = r.pick('type', TYPES) ?? 'corporate';
    const status = r.pick('status', STATUSES) ?? 'active';
    const createdAt = r.at('created_at');
    const headCode = r.text('head_office_legacy_code', 60);

    const rawTax = digits(r.raw('tax_id'));
    let taxId: string | null = null;
    if (rawTax) {
      if (rawTax.length === 13 && isValidThaiTaxId(rawTax)) taxId = rawTax;
      else r.warn('tax_id: invalid_not_stored');
    }
    const rawBranch = digits(r.raw('branch_code'));
    if (rawBranch.length > 5) r.fail('branch_code: invalid');
    const branchCode = rawBranch ? rawBranch.padStart(5, '0') : '00000';
    if (r.failed) return { action: 'error', reasons: r.reasons };

    // สำนักงานใหญ่อยู่ในไฟล์เดียวกันแต่ยังไม่ถูกสร้าง (สาขาของสาขา: ข้อมูลจริงซ้อนถึงสามชั้น)
    // — ขอทำแถวนี้ใหม่หลังแถวอื่น ต้องอยู่ก่อนการจดลง ctx.seen
    if (
      headCode &&
      headCode !== legacyCode &&
      ctx.mode === 'commit' &&
      ctx.fileKeys.has(headCode) &&
      !(await findCustomer(ctx, db, headCode))
    ) {
      return {
        action: 'error',
        reasons: [`head_office_legacy_code: not_found (${headCode})`],
        retry: true,
      };
    }

    if (ctx.seen.has(legacyCode)) {
      return {
        action: 'skip_duplicate',
        reasons: [`duplicate_of_row: ${ctx.seen.get(legacyCode)}`],
      };
    }
    ctx.seen.set(legacyCode, rowNo);

    const existing = await findCustomer(ctx, db, legacyCode);
    if (existing) {
      return {
        action: 'skip_duplicate',
        reasons: ['already_imported'],
        recordId: existing.id,
      };
    }

    // เลขภาษี+สาขา ห้ามซ้ำในบริษัท — ผูกรหัสเดิมเข้ากับรายที่มีอยู่ ให้ไฟล์ถัดไปอ้างถึงได้
    if (taxId) {
      const sameBranch = await db.customer.findFirst({
        where: { companyId: ctx.companyId, taxId, branchCode },
        select: { id: true, customerCode: true },
      });
      if (sameBranch) {
        if (ctx.mode === 'commit') {
          await saveRef(ctx, db, 'customer', legacyCode, sameBranch.id);
        }
        return {
          action: 'skip_duplicate',
          reasons: [`same_tax_branch: ${sameBranch.customerCode}`],
          recordId: sameBranch.id,
        };
      }
      const branchKey = `tax:${taxId}|${branchCode}`;
      if (ctx.seen.has(branchKey)) {
        return {
          action: 'error',
          reasons: [`same_tax_branch_as_row: ${ctx.seen.get(branchKey)}`],
        };
      }
      ctx.seen.set(branchKey, rowNo);
    }

    let headOfficeId: string | null = null;
    if (headCode) {
      const head = await findCustomer(ctx, db, headCode);
      if (head) headOfficeId = head.id;
      else if (ctx.mode === 'dry_run' && ctx.fileKeys.has(headCode)) {
        // สำนักงานใหญ่อยู่ในไฟล์เดียวกัน — จะถูกสร้างก่อนตอน commit; จดไว้ให้ finish ตรวจวง
        pendingHeads(ctx).set(legacyCode, { head: headCode, rowNo });
      } else {
        return {
          action: 'error',
          reasons: [`head_office_legacy_code: not_found (${headCode})`],
        };
      }
    }

    const owner = await resolveOwner(ctx, db, r.text('owner'));
    if (owner.substituted) r.warn('owner: not_found_used_fallback');

    const groupName = r.text('customer_group', 200);
    let segmentValueId: string | null = null;
    if (groupName) {
      const value = await db.customerSegmentValue.findFirst({
        where: {
          dimension: { companyId: ctx.companyId, code: 'type' },
          OR: [
            { nameTh: { equals: groupName, mode: 'insensitive' } },
            { code: { equals: groupName, mode: 'insensitive' } },
          ],
        },
        select: { id: true },
      });
      if (value) segmentValueId = value.id;
      else r.warn(`customer_group: not_found (${groupName})`);
    }

    const customerCode = temporaryCustomerCode(ctx.companyCode, legacyCode);
    const codeTaken = await db.customer.findUnique({
      where: { customerCode },
      select: { id: true },
    });
    if (codeTaken) {
      return {
        action: 'error',
        reasons: [`customer_code: taken (${customerCode})`],
      };
    }

    if (ctx.mode === 'dry_run') {
      return { action: 'create', warnings: r.warnings };
    }

    const inactive = status !== 'active';
    const reason = r.text('inactive_reason', 500);
    const created = await db.customer.create({
      data: {
        customerCode,
        companyId: ctx.companyId,
        type,
        nameTh,
        nameEn: r.text('name_en', 300),
        normalizedName: normalizeCustomerName(nameTh),
        taxId,
        branchCode,
        branchName: r.text('branch_name', 200),
        headOfficeId,
        status,
        approvalStatus: 'approved',
        accountOwnerUserId: owner.userId,
        deactivatedAt: status === 'inactive' ? ctx.now : null,
        deactivateReason:
          status === 'inactive'
            ? (reason ?? 'สถานะเดิมไม่ใช้งาน (ย้ายข้อมูล)')
            : null,
        suspendReason:
          status === 'suspended'
            ? (reason ?? 'สถานะเดิมระงับ (ย้ายข้อมูล)')
            : null,
        createdAt: createdAt ?? ctx.now,
        createdBy: ctx.actor.userId,
        externalCodes: {
          create: {
            system: 'legacy',
            externalCode: legacyCode,
            payload: {
              jobId: ctx.jobId,
              rowNo,
              ...(rawTax && !taxId ? { taxIdRaw: rawTax } : {}),
              ...(inactive ? { status } : {}),
            },
            createdBy: ctx.actor.userId,
          },
        },
        ...(segmentValueId
          ? {
              segments: {
                create: {
                  valueId: segmentValueId,
                  assignedBy: ctx.actor.userId,
                },
              },
            }
          : {}),
      },
      select: { id: true },
    });
    await db.customerTimelineEvent.create({
      data: {
        companyId: ctx.companyId,
        customerId: created.id,
        refType: 'customer',
        refId: created.id,
        eventType: 'customer.created',
        summary: `ย้ายข้อมูลลูกค้าจากระบบเดิม (รหัสเดิม ${legacyCode})`,
        actorId: ctx.actor.userId,
        actorName: ctx.actor.displayName,
        occurredAt: createdAt ?? ctx.now,
      },
    });
    await saveRef(ctx, db, 'customer', legacyCode, created.id);
    await auditCreated(ctx, db, 'customer', created.id, legacyCode);
    return { action: 'create', warnings: r.warnings, recordId: created.id };
  },

  /**
   * ตอนตรวจ: สำนักงานใหญ่ที่อ้างถึงกันเป็นวง (ข้อมูล Service-D มีจริงสองคู่) ไม่มีวันสร้างได้
   * — เตือนทุกแถวที่สายของมันไปจบในวง เพราะแถวเหล่านั้นจะผิดพลาดตอนนำเข้าจริง.
   */
  finish(ctx) {
    const heads = pendingHeads(ctx);
    const notes: FinishNote[] = [];
    for (const [code, { rowNo }] of heads) {
      const walked = new Set<string>([code]);
      let next = heads.get(code)?.head;
      while (next !== undefined && heads.has(next) && !walked.has(next)) {
        walked.add(next);
        next = heads.get(next)?.head;
      }
      if (next !== undefined && walked.has(next)) {
        notes.push({ rowNo, warning: 'head_office_legacy_code: cycle' });
      }
    }
    return Promise.resolve(notes);
  },
};

function pendingHeads(
  ctx: RowContext,
): Map<string, { head: string; rowNo: number }> {
  let map = ctx.state.get('heads') as
    Map<string, { head: string; rowNo: number }> | undefined;
  if (!map) {
    map = new Map();
    ctx.state.set('heads', map);
  }
  return map;
}

const contactKey = (row: RowData): string =>
  (row.legacy_ref ?? '').trim() ||
  [row.customer_legacy_code, row.name, row.phone, row.email]
    .map((part) => (part ?? '').trim().toLowerCase())
    .join('|');

export const customerContactsHandler: KindHandler = {
  kind: 'customer_contacts',
  after: ['customers'],
  columns: [
    { key: 'legacy_ref', example: 'C-000123' },
    { key: 'customer_legacy_code', required: true, example: '03062' },
    { key: 'name', required: true, example: 'คุณสมชาย ใจดี' },
    { key: 'role', type: 'enum', values: CONTACT_ROLES, example: 'other' },
    { key: 'position', example: 'ผู้จัดการฝ่ายไอที' },
    { key: 'phone', example: '0812345678' },
    { key: 'email', example: 'somchai@example.com' },
    { key: 'line_id' },
    { key: 'note' },
    { key: 'is_primary', type: 'boolean', example: 'yes' },
    { key: 'active', type: 'boolean', example: 'yes' },
    { key: 'created_at', type: 'datetime' },
  ],
  keyOf: contactKey,

  async process(row, rowNo, ctx, db) {
    const r = new RowReader(row);
    const customerCode = r.need('customer_legacy_code', 60);
    const name = r.need('name', 200);
    const role = r.pick('role', CONTACT_ROLES) ?? 'other';
    const isPrimary = r.flag('is_primary') ?? false;
    const active = r.flag('active') ?? true;
    const createdAt = r.at('created_at');
    const email = r.text('email', 200);
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      r.warn('email: format');
    }
    if (r.failed) return { action: 'error', reasons: r.reasons };

    const key = contactKey(row);
    if (ctx.seen.has(key)) {
      return {
        action: 'skip_duplicate',
        reasons: [`duplicate_of_row: ${ctx.seen.get(key)}`],
      };
    }
    ctx.seen.set(key, rowNo);
    const done = await findRef(ctx, db, 'customer_contact', key);
    if (done) {
      return {
        action: 'skip_duplicate',
        reasons: ['already_imported'],
        recordId: done,
      };
    }
    const customer = await findCustomer(ctx, db, customerCode);
    if (!customer) {
      return {
        action: 'error',
        reasons: [`customer_legacy_code: not_found (${customerCode})`],
      };
    }
    if (ctx.mode === 'dry_run')
      return { action: 'create', warnings: r.warnings };

    const created = await db.customerContact.create({
      data: {
        customerId: customer.id,
        name,
        role,
        position: r.text('position', 200),
        phone: r.text('phone', 100),
        email,
        lineId: r.text('line_id', 100),
        note: r.long('note', 2000),
        isPrimary,
        active,
        createdAt: createdAt ?? ctx.now,
        createdBy: ctx.actor.userId,
      },
      select: { id: true },
    });
    await saveRef(ctx, db, 'customer_contact', key, created.id);
    await auditCreated(ctx, db, 'customer_contact', created.id, key);
    return { action: 'create', warnings: r.warnings, recordId: created.id };
  },
};

const locationKey = (row: RowData): string =>
  (row.legacy_ref ?? '').trim() ||
  [row.customer_legacy_code, row.name, row.line1, row.postal_code]
    .map((part) => (part ?? '').trim().toLowerCase())
    .join('|');

export const customerLocationsHandler: KindHandler = {
  kind: 'customer_locations',
  after: ['customers'],
  columns: [
    { key: 'legacy_ref', example: 'A-000123' },
    { key: 'customer_legacy_code', required: true, example: '03062' },
    { key: 'name', example: 'สำนักงานใหญ่' },
    {
      key: 'line1',
      required: true,
      example: '313 อาคารซี.พี.ทาวเวอร์ ถนนสีลม',
    },
    { key: 'line2' },
    { key: 'sub_district', example: 'สีลม' },
    { key: 'district', example: 'บางรัก' },
    { key: 'province', example: 'กรุงเทพมหานคร' },
    { key: 'postal_code', example: '10500' },
    { key: 'country', example: 'TH' },
    { key: 'is_billing', type: 'boolean', example: 'yes' },
    { key: 'is_site', type: 'boolean', example: 'yes' },
    { key: 'is_primary', type: 'boolean', example: 'yes' },
    { key: 'active', type: 'boolean', example: 'yes' },
    { key: 'created_at', type: 'datetime' },
  ],
  keyOf: locationKey,

  async process(row, rowNo, ctx, db) {
    const r = new RowReader(row);
    const customerCode = r.need('customer_legacy_code', 60);
    const line1 = r.need('line1', 500);
    const isBilling = r.flag('is_billing') ?? false;
    const isSite = r.flag('is_site') ?? true;
    const isPrimary = r.flag('is_primary') ?? false;
    const active = r.flag('active') ?? true;
    const createdAt = r.at('created_at');
    const postal = digits(r.raw('postal_code'));
    if (postal && postal.length !== 5) r.warn('postal_code: format');
    if (r.failed) return { action: 'error', reasons: r.reasons };

    const key = locationKey(row);
    if (ctx.seen.has(key)) {
      return {
        action: 'skip_duplicate',
        reasons: [`duplicate_of_row: ${ctx.seen.get(key)}`],
      };
    }
    ctx.seen.set(key, rowNo);
    const done = await findRef(ctx, db, 'customer_location', key);
    if (done) {
      return {
        action: 'skip_duplicate',
        reasons: ['already_imported'],
        recordId: done,
      };
    }
    const customer = await findCustomer(ctx, db, customerCode);
    if (!customer) {
      return {
        action: 'error',
        reasons: [`customer_legacy_code: not_found (${customerCode})`],
      };
    }
    if (ctx.mode === 'dry_run')
      return { action: 'create', warnings: r.warnings };

    const created = await db.customerLocation.create({
      data: {
        customerId: customer.id,
        name: r.text('name', 200),
        line1,
        line2: r.text('line2', 500),
        subDistrict: r.text('sub_district', 200),
        district: r.text('district', 200),
        province: r.text('province', 200),
        postalCode: postal.length === 5 ? postal : null,
        country: r.text('country', 2)?.toUpperCase() ?? 'TH',
        isBilling,
        isSite,
        isPrimary,
        active,
        createdAt: createdAt ?? ctx.now,
        createdBy: ctx.actor.userId,
      },
      select: { id: true },
    });
    await saveRef(ctx, db, 'customer_location', key, created.id);
    await auditCreated(ctx, db, 'customer_location', created.id, key);
    return { action: 'create', warnings: r.warnings, recordId: created.id };
  },
};
