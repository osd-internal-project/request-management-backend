import {
  auditCreated,
  findCustomer,
  findRef,
  findUser,
  resolveOwner,
  saveRef,
} from '../lookup';
import type { KindHandler, RowContext, RowData } from '../migration.types';
import { RowReader } from '../row-values';

const PROJECT_STATUSES = ['active', 'on_hold', 'closed', 'cancelled'] as const;
const ASSET_KINDS = ['equipment', 'software'] as const;
const ASSET_STATUSES = ['active', 'replaced', 'removed'] as const;
const ACTIVITY_TYPES = [
  'call',
  'email',
  'meeting',
  'task',
  'note',
  'visit',
  'line',
  'social',
] as const;
const OUTCOMES = [
  'reached',
  'no_answer',
  'interested',
  'not_interested',
] as const;
const TARGETS = ['lead', 'opportunity', 'customer'] as const;
/** บทบาทของผู้จัดการในทีมโครงการ — ข้อความเดียวกับที่ `ProjectsService.open` เขียน. */
const MANAGER_ROLE = 'ผู้จัดการโครงการ';

const day = (value: Date | null) =>
  value ? value.toISOString().slice(0, 10) : null;

const skipSeen = (ctx: RowContext, key: string, rowNo: number) => {
  if (ctx.seen.has(key)) {
    return {
      action: 'skip_duplicate' as const,
      reasons: [`duplicate_of_row: ${ctx.seen.get(key)}`],
    };
  }
  ctx.seen.set(key, rowNo);
  return null;
};

const notFound = (field: string, value: string) => ({
  action: 'error' as const,
  reasons: [`${field}: not_found (${value})`],
});

// --- โครงการ -------------------------------------------------------------------

export const projectsHandler: KindHandler = {
  kind: 'projects',
  after: ['customers', 'contracts'],
  columns: [
    { key: 'project_code', required: true, example: 'PC00714' },
    { key: 'name', required: true, example: 'IP Phone @Branch' },
    { key: 'customer_legacy_code', example: '00001' },
    { key: 'contract_no', example: 'OSD2407-010' },
    {
      key: 'status',
      type: 'enum',
      values: PROJECT_STATUSES,
      example: 'active',
    },
    { key: 'manager', example: 'walaiporn' },
    { key: 'start_on', type: 'date' },
    { key: 'end_on', type: 'date', example: '2027-06-30' },
    { key: 'contract_value', type: 'number' },
    { key: 'currency', example: 'THB' },
    { key: 'note' },
    { key: 'created_at', type: 'datetime' },
  ],
  keyOf: (row) => (row.project_code ?? '').trim(),

  async process(row, rowNo, ctx, db) {
    const r = new RowReader(row);
    const projectNo = r.need('project_code', 60);
    const name = r.need('name', 500);
    const customerCode = r.text('customer_legacy_code', 60);
    const contractNo = r.text('contract_no', 100);
    const status = r.pick('status', PROJECT_STATUSES) ?? 'active';
    const startOn = r.date('start_on');
    let endOn = r.date('end_on');
    const contractValue = r.num('contract_value');
    const createdAt = r.at('created_at');
    if (r.failed) return { action: 'error', reasons: r.reasons };

    const seen = skipSeen(ctx, projectNo, rowNo);
    if (seen) return seen;

    const existing = await db.project.findFirst({
      where: { companyId: ctx.companyId, projectNo },
      select: { id: true },
    });
    if (existing) {
      if (ctx.mode === 'commit') {
        await saveRef(ctx, db, 'project', projectNo, existing.id);
      }
      return {
        action: 'skip_duplicate',
        reasons: ['already_exists'],
        recordId: existing.id,
      };
    }
    const customer = customerCode
      ? await findCustomer(ctx, db, customerCode)
      : null;
    if (customerCode && !customer) {
      return notFound('customer_legacy_code', customerCode);
    }

    // สัญญาผูกได้โครงการเดียว: ใบที่ถูกใช้แล้ว (ในระบบ หรือแถวก่อนหน้าของไฟล์นี้) ไม่ผูกซ้ำ
    let contract: {
      id: string;
      title: string;
      endOn: Date;
      startOn: Date | null;
      value: unknown;
      currency: string;
      signedOn: Date | null;
      customerId: string | null;
      opportunityId: string | null;
    } | null = null;
    if (contractNo) {
      const found = await db.customerContract.findFirst({
        where: { companyId: ctx.companyId, contractNo },
        select: {
          id: true,
          title: true,
          endOn: true,
          startOn: true,
          value: true,
          currency: true,
          signedOn: true,
          customerId: true,
          opportunityId: true,
          project: { select: { id: true } },
        },
      });
      const usedKey = `contract:${contractNo}`;
      if (!found)
        r.warn(`contract_no: not_found_left_unlinked (${contractNo})`);
      else if (found.project || ctx.seen.has(usedKey))
        r.warn(
          `contract_no: already_has_project_left_unlinked (${contractNo})`,
        );
      else {
        contract = found;
        ctx.seen.set(usedKey, rowNo);
      }
      // วันสิ้นสุดอ่านจากสัญญาได้แม้ไม่ผูก
      endOn ??= found?.endOn ?? null;
    }
    if (!endOn) return { action: 'error', reasons: ['end_on: required'] };

    const manager = await resolveOwner(ctx, db, r.text('manager'));
    if (!manager.userId)
      return { action: 'error', reasons: ['manager: required'] };
    if (manager.substituted) r.warn('manager: not_found_used_fallback');
    else if (!r.text('manager')) r.warn('manager: empty_used_fallback');

    if (ctx.mode === 'dry_run')
      return { action: 'create', warnings: r.warnings };

    const value =
      contractValue ??
      (contract?.value == null ? null : Number(contract.value));
    const currency =
      r.text('currency', 3)?.toUpperCase() ?? contract?.currency ?? 'THB';
    const begin = startOn ?? contract?.startOn ?? null;
    const at = createdAt ?? ctx.now;
    const created = await db.project.create({
      data: {
        companyId: ctx.companyId,
        projectNo,
        name,
        contractId: contract?.id ?? null,
        customerId: customer?.id ?? contract?.customerId ?? null,
        opportunityId: contract?.opportunityId ?? null,
        managerUserId: manager.userId,
        status,
        startOn: begin,
        endOn,
        contractValue: value,
        currency,
        // รูปเดียวกับ `baselineOf` — โครงการเดิมไม่มี Solution/BOQ ให้คัดลอก
        baseline: {
          contract: {
            contractNo: contract ? (contractNo ?? '') : '',
            title: contract?.title ?? name,
            party: customer?.nameTh ?? '',
            value,
            currency,
            startOn: day(begin),
            endOn: day(endOn),
            signedOn: day(contract?.signedOn ?? null),
          },
          solution: null,
          scope: null,
          boq: [],
          labor: [],
          cost: null,
          installments: [],
          capturedAt: ctx.now.toISOString(),
        },
        missing: [],
        note: r.long('note', 4000),
        openedAt: at,
        openedBy: ctx.actor.userId,
        members: {
          create: {
            userId: manager.userId,
            role: MANAGER_ROLE,
            addedBy: ctx.actor.userId,
          },
        },
      },
      select: { id: true },
    });
    await saveRef(ctx, db, 'project', projectNo, created.id);
    await auditCreated(ctx, db, 'project', created.id, projectNo);
    return { action: 'create', warnings: r.warnings, recordId: created.id };
  },
};

// --- สินค้าของลูกค้า ---------------------------------------------------------------

const serialKey = (serial: string) => serial.replace(/\s+/g, '').toUpperCase();

export const assetsHandler: KindHandler = {
  kind: 'assets',
  after: ['customers', 'projects'],
  columns: [
    { key: 'legacy_ref', required: true, example: 'P-00834' },
    { key: 'customer_legacy_code', required: true, example: '00001' },
    { key: 'project_code', example: 'PC00714' },
    { key: 'kind', type: 'enum', values: ASSET_KINDS, example: 'equipment' },
    { key: 'name', required: true, example: 'Dell Server PowerEdge R340' },
    { key: 'product_code', example: 'SNSR3404' },
    { key: 'model' },
    { key: 'serial_no', example: 'JDD7Q03' },
    { key: 'location', example: 'สาขาสำนักงานใหญ่' },
    { key: 'status', type: 'enum', values: ASSET_STATUSES, example: 'active' },
    { key: 'installed_on', type: 'date' },
    { key: 'warranty_start', type: 'date' },
    { key: 'warranty_end', type: 'date' },
    { key: 'note' },
  ],
  keyOf: (row) => (row.legacy_ref ?? '').trim(),

  async process(row, rowNo, ctx, db) {
    const r = new RowReader(row);
    const legacyRef = r.need('legacy_ref', 60);
    const customerCode = r.need('customer_legacy_code', 60);
    const name = r.need('name', 500);
    const projectCode = r.text('project_code', 60);
    const kind = r.pick('kind', ASSET_KINDS) ?? 'equipment';
    const status = r.pick('status', ASSET_STATUSES) ?? 'active';
    const installedOn = r.date('installed_on');
    let warrantyStart = r.date('warranty_start');
    const warrantyEnd = r.date('warranty_end');
    if (r.failed) return { action: 'error', reasons: r.reasons };

    const seen = skipSeen(ctx, legacyRef, rowNo);
    if (seen) return seen;
    const done = await findRef(ctx, db, 'asset', legacyRef);
    if (done) {
      return {
        action: 'skip_duplicate',
        reasons: ['already_imported'],
        recordId: done,
      };
    }
    const customer = await findCustomer(ctx, db, customerCode);
    if (!customer) return notFound('customer_legacy_code', customerCode);

    let projectId: string | null = null;
    if (projectCode) {
      projectId = await findRef(ctx, db, 'project', projectCode);
      if (!projectId) {
        const found = await db.project.findFirst({
          where: { companyId: ctx.companyId, projectNo: projectCode },
          select: { id: true },
        });
        projectId = found?.id ?? null;
      }
      if (!projectId) return notFound('project_code', projectCode);
    }

    // Serial ห้ามซ้ำในบริษัท — รายการที่ซ้ำยังเข้าได้ โดยย้าย Serial ไปไว้ในหมายเหตุ
    const rawSerial = r.text('serial_no', 200);
    let serialNo = rawSerial;
    if (rawSerial) {
      const key = `serial:${serialKey(rawSerial)}`;
      const taken =
        ctx.seen.has(key) ||
        Boolean(
          await db.serviceAsset.findFirst({
            where: { companyId: ctx.companyId, serialNo: rawSerial },
            select: { id: true },
          }),
        );
      if (taken) {
        serialNo = null;
        r.warn(`serial_no: duplicate_moved_to_note (${rawSerial})`);
      } else {
        ctx.seen.set(key, rowNo);
      }
    }

    if (warrantyEnd && !warrantyStart) warrantyStart = installedOn;
    const coverable = Boolean(warrantyStart && warrantyEnd);
    if (warrantyEnd && !warrantyStart)
      r.warn('warranty_start: missing_not_covered');
    if (warrantyStart && warrantyEnd && warrantyEnd < warrantyStart) {
      return { action: 'error', reasons: ['warranty_end: before_start'] };
    }
    if (ctx.mode === 'dry_run')
      return { action: 'create', warnings: r.warnings };

    const note = [
      r.long('note', 3000),
      serialNo === null && rawSerial
        ? `Serial (ซ้ำในทะเบียน): ${rawSerial}`
        : null,
      warrantyEnd && !coverable ? `ประกันสิ้นสุด ${day(warrantyEnd)}` : null,
    ]
      .filter(Boolean)
      .join('\n');
    const created = await db.serviceAsset.create({
      data: {
        companyId: ctx.companyId,
        customerId: customer.id,
        projectId,
        kind,
        source: 'import',
        productCode: r.text('product_code', 100),
        name,
        model: r.text('model', 200),
        serialNo,
        location: r.text('location', 500),
        installedOn,
        status,
        note: note || null,
        createdBy: ctx.actor.userId,
      },
      select: { id: true },
    });
    await db.serviceAssetHistory.create({
      data: {
        companyId: ctx.companyId,
        assetId: created.id,
        action: 'created',
        after: { jobId: ctx.jobId, legacyRef, source: 'migration' },
        actorId: ctx.actor.userId,
      },
    });

    if (coverable && warrantyStart && warrantyEnd) {
      // สินค้าของลูกค้า/โครงการเดียวกันที่ประกันช่วงเดียวกัน ใช้สิทธิ์ประกันใบเดียว
      const cover = `warranty:${customer.id}|${projectId ?? ''}|${day(warrantyStart)}|${day(warrantyEnd)}`;
      let entitlementId = ctx.state.get(cover) as string | undefined;
      if (!entitlementId) {
        const found = await db.serviceEntitlement.findFirst({
          where: {
            companyId: ctx.companyId,
            customerId: customer.id,
            projectId,
            kind: 'warranty',
            source: 'migration',
            startOn: warrantyStart,
            endOn: warrantyEnd,
            cancelledAt: null,
          },
          select: { id: true },
        });
        entitlementId =
          found?.id ??
          (
            await db.serviceEntitlement.create({
              data: {
                companyId: ctx.companyId,
                customerId: customer.id,
                projectId,
                kind: 'warranty',
                title: 'ประกันสินค้า (ย้ายจากระบบเดิม)',
                startOn: warrantyStart,
                endOn: warrantyEnd,
                source: 'migration',
                createdBy: ctx.actor.userId,
              },
              select: { id: true },
            })
          ).id;
        ctx.state.set(cover, entitlementId);
      }
      await db.serviceEntitlementAsset.create({
        data: {
          entitlementId,
          assetId: created.id,
          addedBy: ctx.actor.userId,
        },
      });
    }
    await saveRef(ctx, db, 'asset', legacyRef, created.id);
    await auditCreated(ctx, db, 'asset', created.id, legacyRef);
    return { action: 'create', warnings: r.warnings, recordId: created.id };
  },
};

// --- Lead ----------------------------------------------------------------------

export const leadsHandler: KindHandler = {
  kind: 'leads',
  after: ['customers'],
  columns: [
    { key: 'legacy_ref', required: true, example: 'L-000045' },
    { key: 'lead_code' },
    { key: 'name', required: true, example: 'บริษัท ตัวอย่าง จำกัด' },
    { key: 'name_en' },
    { key: 'tax_id' },
    { key: 'contact_name', example: 'คุณสมชาย ใจดี' },
    { key: 'contact_position' },
    { key: 'phone', example: '021234567' },
    { key: 'mobile', example: '0812345678' },
    { key: 'email', example: 'somchai@example.com' },
    { key: 'status', example: 'new' },
    { key: 'disqualify_reason' },
    { key: 'source_code' },
    { key: 'source_detail' },
    { key: 'industry' },
    { key: 'product_group' },
    { key: 'sub_product' },
    { key: 'project_revenue', type: 'number' },
    { key: 'address_line' },
    { key: 'district' },
    { key: 'province' },
    { key: 'postal_code' },
    { key: 'customer_legacy_code' },
    { key: 'owner', example: 'somchai' },
    { key: 'note' },
    { key: 'created_at', type: 'datetime', example: '2025-03-14 09:30' },
  ],
  keyOf: (row) => (row.legacy_ref ?? '').trim(),

  async process(row, rowNo, ctx, db) {
    const r = new RowReader(row);
    const legacyRef = r.need('legacy_ref', 100);
    const name = r.need('name', 300);
    const leadCode = r.text('lead_code', 60);
    const customerCode = r.text('customer_legacy_code', 60);
    const projectRevenue = r.num('project_revenue');
    const createdAt = r.at('created_at');
    const email = r.text('email', 200);
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
      r.warn('email: format');
    if (r.failed) return { action: 'error', reasons: r.reasons };

    const seen = skipSeen(ctx, legacyRef, rowNo);
    if (seen) return seen;
    const done = await findRef(ctx, db, 'lead', legacyRef);
    if (done) {
      return {
        action: 'skip_duplicate',
        reasons: ['already_imported'],
        recordId: done,
      };
    }

    // สถานะต้องเป็นรหัสที่บริษัทตั้งไว้ — ไม่ระบุ = สถานะตั้งต้นของบริษัท
    let statuses = ctx.state.get('leadStatuses') as
      { codes: Set<string>; fallback: string } | undefined;
    if (!statuses) {
      const rows = await db.leadStatusSetting.findMany({
        where: { companyId: ctx.companyId, active: true },
        select: { code: true, isDefault: true },
      });
      statuses = {
        codes: new Set(rows.map((item) => item.code)),
        fallback: rows.find((item) => item.isDefault)?.code ?? 'new',
      };
      ctx.state.set('leadStatuses', statuses);
    }
    const wanted = r
      .text('status', 60)
      ?.toLowerCase()
      .replace(/[\s-]+/g, '_');
    if (wanted && statuses.codes.size && !statuses.codes.has(wanted)) {
      return { action: 'error', reasons: [`status: unknown (${wanted})`] };
    }
    const status = wanted ?? statuses.fallback;

    if (leadCode) {
      const taken = await db.lead.findUnique({
        where: { leadCode },
        select: { id: true },
      });
      if (taken)
        return { action: 'error', reasons: [`lead_code: taken (${leadCode})`] };
    }
    const customer = customerCode
      ? await findCustomer(ctx, db, customerCode)
      : null;
    if (customerCode && !customer) {
      return notFound('customer_legacy_code', customerCode);
    }
    // ไม่ระบุเจ้าของ = อยู่กองกลาง; ระบุแต่จับคู่ไม่ได้ = ผู้รับแทน
    const ownerText = r.text('owner');
    let ownerUserId: string | null = null;
    if (ownerText) {
      const owner = await resolveOwner(ctx, db, ownerText);
      ownerUserId = owner.userId;
      if (owner.substituted) r.warn('owner: not_found_used_fallback');
    }
    if (ctx.mode === 'dry_run')
      return { action: 'create', warnings: r.warnings };

    const created = await db.lead.create({
      data: {
        companyId: ctx.companyId,
        leadCode,
        name,
        nameEn: r.text('name_en', 300),
        taxId: r.text('tax_id', 20),
        contactName: r.text('contact_name', 200),
        contactPosition: r.text('contact_position', 200),
        phone: r.text('phone', 100),
        mobile: r.text('mobile', 100),
        email,
        note: r.long('note', 4000),
        industry: r.text('industry', 200),
        productGroup: r.text('product_group', 200),
        subProduct: r.text('sub_product', 200),
        projectRevenue,
        addressLine: r.text('address_line', 500),
        district: r.text('district', 200),
        province: r.text('province', 200),
        postalCode: r.text('postal_code', 10),
        sourceCode: r.text('source_code', 60),
        sourceDetail: r.text('source_detail', 500),
        status,
        disqualifyReason: r.text('disqualify_reason', 1000),
        customerId: customer?.id ?? null,
        ownerUserId,
        intakeData: { migration: { jobId: ctx.jobId, legacyRef } },
        createdAt: createdAt ?? ctx.now,
        createdBy: ctx.actor.userId,
      },
      select: { id: true },
    });
    await saveRef(ctx, db, 'lead', legacyRef, created.id);
    await auditCreated(ctx, db, 'lead', created.id, legacyRef);
    return { action: 'create', warnings: r.warnings, recordId: created.id };
  },
};

// --- Activity log -------------------------------------------------------------

const activityKey = (row: RowData): string =>
  (row.legacy_ref ?? '').trim() ||
  [row.target_type, row.target_ref, row.occurred_at, row.type, row.subject]
    .map((part) => (part ?? '').trim().toLowerCase())
    .join('|');

export const activitiesHandler: KindHandler = {
  kind: 'activities',
  after: ['customers', 'opportunities', 'leads'],
  columns: [
    { key: 'legacy_ref', example: 'ACT-000912' },
    {
      key: 'target_type',
      required: true,
      type: 'enum',
      values: TARGETS,
      example: 'lead',
    },
    { key: 'target_ref', required: true, example: 'L-000045' },
    { key: 'type', type: 'enum', values: ACTIVITY_TYPES, example: 'call' },
    { key: 'subject', required: true, example: 'โทรติดตามใบเสนอราคา' },
    { key: 'detail' },
    { key: 'outcome', type: 'enum', values: OUTCOMES },
    { key: 'occurred_at', type: 'datetime', example: '2025-03-14 10:15' },
    { key: 'due_at', type: 'datetime' },
    { key: 'completed_at', type: 'datetime' },
    { key: 'created_by', example: 'somchai' },
  ],
  keyOf: activityKey,

  async process(row, rowNo, ctx, db) {
    const r = new RowReader(row);
    const target = r.pick('target_type', TARGETS);
    if (
      !target &&
      !r.reasons.some((reason) => reason.startsWith('target_type'))
    )
      r.fail('target_type: required');
    const targetRef = r.need('target_ref', 100);
    const subject = r.need('subject', 500);
    const type = r.pick('type', ACTIVITY_TYPES) ?? 'note';
    const outcome = r.pick('outcome', OUTCOMES);
    const occurredAt = r.at('occurred_at');
    const dueAt = r.at('due_at');
    const completedAt = r.at('completed_at');
    const detail = r.long('detail', 8000);
    if (r.failed || !target) return { action: 'error', reasons: r.reasons };

    const key = activityKey(row);
    const seen = skipSeen(ctx, key, rowNo);
    if (seen) return seen;
    const done = await findRef(ctx, db, 'activity', key);
    if (done) {
      return {
        action: 'skip_duplicate',
        reasons: ['already_imported'],
        recordId: done,
      };
    }

    let targetId: string | null = null;
    if (target === 'customer') {
      targetId = (await findCustomer(ctx, db, targetRef))?.id ?? null;
    } else if (target === 'lead') {
      targetId = await findRef(ctx, db, 'lead', targetRef);
      if (!targetId) {
        const found = await db.lead.findFirst({
          where: { companyId: ctx.companyId, leadCode: targetRef },
          select: { id: true },
        });
        targetId = found?.id ?? null;
      }
    } else {
      targetId = await findRef(ctx, db, 'opportunity', targetRef);
      if (!targetId) {
        const found = await db.opportunity.findFirst({
          where: { companyId: ctx.companyId, opportunityCode: targetRef },
          select: { id: true },
        });
        targetId = found?.id ?? null;
      }
    }
    if (!targetId) return notFound('target_ref', `${target} ${targetRef}`);

    const authorText = r.text('created_by');
    const author = await findUser(ctx, db, authorText);
    if (authorText && !author) r.warn('created_by: not_found_used_importer');
    if (ctx.mode === 'dry_run')
      return { action: 'create', warnings: r.warnings };

    const at = occurredAt ?? ctx.now;
    const createdBy = author ?? ctx.fallbackOwnerUserId ?? ctx.actor.userId;
    // กิจกรรมเดิมที่ไม่มีวันนัด ถือว่าเกิดและจบแล้ว ณ เวลานั้น
    const finishedAt = completedAt ?? (dueAt ? null : at);
    let recordId: string;
    if (target === 'customer') {
      const created = await db.customerTimelineEvent.create({
        data: {
          companyId: ctx.companyId,
          customerId: targetId,
          refType: 'migration',
          eventType: `legacy.activity.${type}`,
          summary: detail ? `${subject} — ${detail}`.slice(0, 2000) : subject,
          actorId: author,
          actorName: author ? null : authorText,
          occurredAt: at,
        },
        select: { id: true },
      });
      recordId = created.id;
    } else if (target === 'lead') {
      const created = await db.leadActivity.create({
        data: {
          companyId: ctx.companyId,
          leadId: targetId,
          type,
          subject,
          detail,
          outcome,
          dueAt,
          completedAt: finishedAt,
          completedBy: finishedAt ? createdBy : null,
          createdAt: at,
          createdBy,
        },
        select: { id: true },
      });
      recordId = created.id;
    } else {
      if (outcome) r.warn('outcome: ignored_for_opportunity');
      const created = await db.opportunityActivity.create({
        data: {
          companyId: ctx.companyId,
          opportunityId: targetId,
          type,
          subject,
          detail,
          dueAt,
          completedAt: finishedAt,
          completedBy: finishedAt ? createdBy : null,
          createdAt: at,
          createdBy,
        },
        select: { id: true },
      });
      recordId = created.id;
      await db.opportunity.updateMany({
        where: {
          id: targetId,
          companyId: ctx.companyId,
          OR: [{ lastActivityAt: null }, { lastActivityAt: { lt: at } }],
        },
        data: { lastActivityAt: at },
      });
    }
    await saveRef(ctx, db, 'activity', key, recordId);
    await auditCreated(ctx, db, 'activity', recordId, key);
    return { action: 'create', warnings: r.warnings, recordId };
  },
};
