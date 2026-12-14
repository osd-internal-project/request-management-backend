import type { TQueryClient } from '@request-management/share';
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
import { RowReader } from '../row-values';

const CONTRACT_KINDS = ['standard', 'nda', 'msa', 'other'] as const;
const CONTRACT_STATUSES = ['active', 'renewed', 'ended', 'cancelled'] as const;
const STAGES = [
  'qualifying',
  'proposing',
  'negotiating',
  'won',
  'lost',
] as const;
const DEAL_TYPES = ['new_business', 'upsell', 'cross_sell', 'renewal'] as const;
const QUOTATION_STATUSES = [
  'draft',
  'pending_approval',
  'approved',
  'sent',
  'accepted',
  'declined',
  'superseded',
  'cancelled',
] as const;
const SALE_ORDER_STATUSES = ['open', 'cancelled'] as const;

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

/** เจ้าของที่ตารางบังคับ: ไฟล์ → ผู้รับแทน → ผู้นำเข้า. */
async function requiredOwner(
  ctx: RowContext,
  db: TQueryClient,
  r: RowReader,
  field = 'owner',
): Promise<string> {
  const owner = await resolveOwner(ctx, db, r.text(field));
  if (owner.substituted) r.warn(`${field}: not_found_used_fallback`);
  if (owner.userId) return owner.userId;
  r.warn(`${field}: empty_used_importer`);
  return ctx.actor.userId;
}

// --- สัญญา ---------------------------------------------------------------------

export const contractsHandler: KindHandler = {
  kind: 'contracts',
  after: ['customers'],
  columns: [
    { key: 'contract_no', required: true, example: 'OSD2407-010' },
    { key: 'customer_legacy_code', example: '03062' },
    { key: 'counterparty_name' },
    { key: 'title', required: true, example: 'IP Phone @Branch' },
    { key: 'kind', type: 'enum', values: CONTRACT_KINDS, example: 'standard' },
    { key: 'start_on', type: 'date', example: '2024-07-01' },
    { key: 'end_on', required: true, type: 'date', example: '2027-06-30' },
    { key: 'value', type: 'number', example: '1250000.00' },
    { key: 'currency', example: 'THB' },
    {
      key: 'status',
      type: 'enum',
      values: CONTRACT_STATUSES,
      example: 'active',
    },
    { key: 'signed_on', type: 'date' },
    { key: 'owner', example: 'somchai' },
    { key: 'note' },
    { key: 'created_at', type: 'datetime' },
  ],
  keyOf: (row) => (row.contract_no ?? '').trim(),

  async process(row, rowNo, ctx, db) {
    const r = new RowReader(row);
    const contractNo = r.need('contract_no', 100);
    const title = r.need('title', 500);
    const customerCode = r.text('customer_legacy_code', 60);
    const counterparty = r.text('counterparty_name', 300);
    const kind = r.pick('kind', CONTRACT_KINDS) ?? 'standard';
    const startOn = r.date('start_on');
    const endOn = r.date('end_on');
    if (!endOn && !r.reasons.some((reason) => reason.startsWith('end_on')))
      r.fail('end_on: required');
    const value = r.num('value');
    const status = r.pick('status', CONTRACT_STATUSES);
    const signedOn = r.date('signed_on');
    const createdAt = r.at('created_at');
    if (!customerCode && !counterparty)
      r.fail('customer_legacy_code: required');
    if (r.failed || !endOn) return { action: 'error', reasons: r.reasons };

    const seen = skipSeen(ctx, contractNo, rowNo);
    if (seen) return seen;

    const existing = await db.customerContract.findFirst({
      where: { companyId: ctx.companyId, contractNo },
      select: { id: true },
    });
    if (existing) {
      if (ctx.mode === 'commit') {
        await saveRef(ctx, db, 'contract', contractNo, existing.id);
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
    const ownerUserId = await requiredOwner(ctx, db, r);
    if (ctx.mode === 'dry_run')
      return { action: 'create', warnings: r.warnings };

    const created = await db.customerContract.create({
      data: {
        companyId: ctx.companyId,
        customerId: customer?.id ?? null,
        counterpartyName: customer ? null : counterparty,
        kind,
        contractNo,
        title,
        startOn,
        endOn,
        value,
        currency: r.text('currency', 3)?.toUpperCase() ?? 'THB',
        // ไม่ระบุสถานะ: ดูจากวันสิ้นสุด
        status:
          status ?? (endOn.getTime() < ctx.now.getTime() ? 'ended' : 'active'),
        signedOn,
        signedVia: signedOn ? 'legacy' : null,
        ownerUserId,
        note: r.long('note', 4000),
        createdAt: createdAt ?? ctx.now,
        createdBy: ctx.actor.userId,
      },
      select: { id: true },
    });
    if (customer) {
      await db.customerTimelineEvent.create({
        data: {
          companyId: ctx.companyId,
          customerId: customer.id,
          refType: 'contract',
          refId: created.id,
          eventType: 'customer.contract_added',
          summary: `ย้ายสัญญา ${contractNo} จากระบบเดิม`,
          actorId: ctx.actor.userId,
          actorName: ctx.actor.displayName,
          occurredAt: createdAt ?? ctx.now,
        },
      });
    }
    await saveRef(ctx, db, 'contract', contractNo, created.id);
    await auditCreated(ctx, db, 'contract', created.id, contractNo);
    return { action: 'create', warnings: r.warnings, recordId: created.id };
  },
};

// --- ดีล ------------------------------------------------------------------------

export const opportunitiesHandler: KindHandler = {
  kind: 'opportunities',
  after: ['customers'],
  columns: [
    { key: 'opportunity_code', required: true, example: 'OSD_OPP2601-012' },
    { key: 'customer_legacy_code', example: '03062' },
    { key: 'prospect_name' },
    { key: 'title', required: true, example: 'D-Callcenter 50 Licenses' },
    { key: 'stage', type: 'enum', values: STAGES, example: 'won' },
    {
      key: 'deal_type',
      type: 'enum',
      values: DEAL_TYPES,
      example: 'new_business',
    },
    { key: 'amount', type: 'number', example: '850000.00' },
    { key: 'currency', example: 'THB' },
    { key: 'probability', type: 'number', example: '100' },
    { key: 'expected_close_at', type: 'date' },
    { key: 'won_at', type: 'datetime' },
    { key: 'lost_at', type: 'datetime' },
    { key: 'lost_reason' },
    { key: 'owner', example: 'somchai' },
    { key: 'created_at', type: 'datetime' },
  ],
  keyOf: (row) => (row.opportunity_code ?? '').trim(),

  async process(row, rowNo, ctx, db) {
    const r = new RowReader(row);
    const code = r.need('opportunity_code', 100);
    const title = r.need('title', 500);
    const customerCode = r.text('customer_legacy_code', 60);
    const prospect = r.text('prospect_name', 300);
    const stage = r.pick('stage', STAGES) ?? 'qualifying';
    const dealType = r.pick('deal_type', DEAL_TYPES) ?? 'new_business';
    const amount = r.num('amount');
    const probability = r.int('probability');
    if (probability !== null && (probability < 0 || probability > 100))
      r.fail('probability: invalid');
    const expectedCloseAt = r.at('expected_close_at');
    const wonAt = r.at('won_at');
    const lostAt = r.at('lost_at');
    const createdAt = r.at('created_at');
    if (!customerCode && !prospect) r.fail('customer_legacy_code: required');
    if (r.failed) return { action: 'error', reasons: r.reasons };

    const seen = skipSeen(ctx, code, rowNo);
    if (seen) return seen;

    const existing = await db.opportunity.findUnique({
      where: { opportunityCode: code },
      select: { id: true, companyId: true },
    });
    if (existing) {
      if (existing.companyId !== ctx.companyId) {
        return {
          action: 'error',
          reasons: ['opportunity_code: taken_other_company'],
        };
      }
      if (ctx.mode === 'commit') {
        await saveRef(ctx, db, 'opportunity', code, existing.id);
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
    const ownerUserId = await requiredOwner(ctx, db, r);
    if (ctx.mode === 'dry_run')
      return { action: 'create', warnings: r.warnings };

    const at = createdAt ?? ctx.now;
    const open = stage !== 'won' && stage !== 'lost';
    const created = await db.opportunity.create({
      data: {
        opportunityCode: code,
        companyId: ctx.companyId,
        customerId: customer?.id ?? null,
        prospectName: customer ? null : prospect,
        title,
        stage,
        dealType,
        amount,
        currency: r.text('currency', 3)?.toUpperCase() ?? 'THB',
        probability,
        expectedCloseAt,
        wonAt: stage === 'won' ? (wonAt ?? at) : null,
        lostAt: stage === 'lost' ? (lostAt ?? at) : null,
        lostReasonText: stage === 'lost' ? r.text('lost_reason', 1000) : null,
        ownerUserId,
        lastActivityAt: at,
        // ดีลเดิมที่ยังเปิด: ไม่ให้ตัวเฝ้าดีลเงียบแจ้งเตือนย้อนหลังทันทีที่ย้ายเข้า
        staleAlertedAt: open ? ctx.now : null,
        createdAt: at,
        createdBy: ctx.actor.userId,
      },
      select: { id: true },
    });
    await saveRef(ctx, db, 'opportunity', code, created.id);
    await auditCreated(ctx, db, 'opportunity', created.id, code);
    return { action: 'create', warnings: r.warnings, recordId: created.id };
  },
};

/**
 * ดีลรองรับของเอกสารที่ระบบเดิมไม่ได้ผูกดีล — ใบเสนอราคาและใบสั่งขายในระบบนี้ต้องมีดีลเสมอ.
 * รหัส `OPP-MIG-<เลขเอกสาร>` ทำให้รันซ้ำแล้วได้ดีลเดิม.
 */
async function placeholderDeal(
  ctx: RowContext,
  db: TQueryClient,
  input: {
    documentNo: string;
    documentLabel: string;
    title: string;
    customerId: string | null;
    prospectName: string | null;
    stage: (typeof STAGES)[number];
    amount: number | null;
    ownerUserId: string;
    at: Date;
  },
): Promise<string> {
  const code = `OPP-MIG-${input.documentNo}`.slice(0, 100);
  const known = await findRef(ctx, db, 'opportunity', code);
  if (known) return known;
  const existing = await db.opportunity.findUnique({
    where: { opportunityCode: code },
    select: { id: true, companyId: true },
  });
  if (existing && existing.companyId === ctx.companyId) return existing.id;

  const created = await db.opportunity.create({
    data: {
      opportunityCode: code,
      companyId: ctx.companyId,
      customerId: input.customerId,
      prospectName: input.customerId ? null : input.prospectName,
      title: input.title,
      stage: input.stage,
      amount: input.amount,
      wonAt: input.stage === 'won' ? input.at : null,
      lostAt: input.stage === 'lost' ? input.at : null,
      ownerUserId: input.ownerUserId,
      lastActivityAt: input.at,
      staleAlertedAt: ctx.now,
      createdAt: input.at,
      createdBy: ctx.actor.userId,
    },
    select: { id: true },
  });
  await db.opportunityActivity.create({
    data: {
      companyId: ctx.companyId,
      opportunityId: created.id,
      type: 'note',
      subject: `ดีลสร้างแทนจาก${input.documentLabel}เดิม`,
      detail: `ระบบเดิมไม่ได้ผูก${input.documentLabel} ${input.documentNo} กับดีล จึงสร้างดีลนี้ไว้รองรับตอนย้ายข้อมูล`,
      completedAt: input.at,
      completedBy: ctx.actor.userId,
      createdAt: input.at,
      createdBy: ctx.actor.userId,
    },
  });
  await saveRef(ctx, db, 'opportunity', code, created.id);
  await auditCreated(ctx, db, 'opportunity', created.id, code);
  return created.id;
}

// --- ใบเสนอราคา ---------------------------------------------------------------

const quotationKey = (no: string | undefined, version: string | undefined) =>
  `${(no ?? '').trim()}#${(version ?? '').trim() || '1'}`;

export const quotationsHandler: KindHandler = {
  kind: 'quotations',
  after: ['customers', 'opportunities'],
  columns: [
    { key: 'quotation_no', required: true, example: 'OSD_QT2601-049' },
    { key: 'version', type: 'number', example: '1' },
    { key: 'opportunity_code', example: 'OSD_OPP2601-012' },
    { key: 'customer_legacy_code', example: '03062' },
    { key: 'party_name', example: 'บริษัท ตัวอย่าง จำกัด' },
    { key: 'party_tax_id' },
    { key: 'contact_name' },
    { key: 'title', required: true, example: 'D-Callcenter 50 Licenses' },
    {
      key: 'status',
      required: true,
      type: 'enum',
      values: QUOTATION_STATUSES,
      example: 'accepted',
    },
    { key: 'currency', example: 'THB' },
    { key: 'valid_until', type: 'date' },
    { key: 'payment_terms' },
    { key: 'delivery_time' },
    { key: 'warranty' },
    { key: 'note' },
    { key: 'subtotal', type: 'number', example: '850000.00' },
    { key: 'discount_total', type: 'number', example: '0' },
    { key: 'net_total', type: 'number', example: '850000.00' },
    { key: 'vat_pct', type: 'number', example: '7' },
    { key: 'vat_amount', type: 'number', example: '59500.00' },
    { key: 'grand_total', type: 'number', example: '909500.00' },
    { key: 'cost_total', type: 'number' },
    { key: 'sent_at', type: 'datetime' },
    { key: 'responded_at', type: 'datetime' },
    { key: 'owner', example: 'somchai' },
    { key: 'created_at', type: 'datetime' },
  ],
  keyOf: (row) => quotationKey(row.quotation_no, row.version),

  async process(row, rowNo, ctx, db) {
    const r = new RowReader(row);
    const quotationNo = r.need('quotation_no', 100);
    const version = r.int('version') ?? 1;
    if (version < 1) r.fail('version: invalid');
    const title = r.need('title', 500);
    const status = r.pick('status', QUOTATION_STATUSES);
    if (!status && !r.reasons.some((reason) => reason.startsWith('status')))
      r.fail('status: required');
    const customerCode = r.text('customer_legacy_code', 60);
    const opportunityCode = r.text('opportunity_code', 100);
    const subtotal = r.num('subtotal') ?? 0;
    const discountTotal = r.num('discount_total') ?? 0;
    const netTotal = r.num('net_total') ?? subtotal - discountTotal;
    const vatPct = r.num('vat_pct') ?? 7;
    const vatAmount = r.num('vat_amount') ?? 0;
    const grandTotal = r.num('grand_total') ?? netTotal + vatAmount;
    const costTotal = r.num('cost_total');
    const validUntil = r.at('valid_until');
    const sentAt = r.at('sent_at');
    const respondedAt = r.at('responded_at');
    const createdAt = r.at('created_at');
    if (r.failed || !status) return { action: 'error', reasons: r.reasons };

    const key = quotationKey(quotationNo, String(version));
    const seen = skipSeen(ctx, key, rowNo);
    if (seen) return seen;

    const existing = await db.quotation.findUnique({
      where: { quotationNo_version: { quotationNo, version } },
      select: { id: true, companyId: true },
    });
    if (existing) {
      if (existing.companyId !== ctx.companyId) {
        return {
          action: 'error',
          reasons: ['quotation_no: taken_other_company'],
        };
      }
      if (ctx.mode === 'commit') {
        await saveRef(ctx, db, 'quotation', key, existing.id);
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
    const partyName = r.text('party_name', 300) ?? customer?.nameTh ?? null;
    if (!partyName)
      return { action: 'error', reasons: ['party_name: required'] };

    let opportunityId: string | null = null;
    if (opportunityCode) {
      opportunityId = await findRef(ctx, db, 'opportunity', opportunityCode);
      if (!opportunityId) {
        const found = await db.opportunity.findFirst({
          where: { companyId: ctx.companyId, opportunityCode },
          select: { id: true },
        });
        opportunityId = found?.id ?? null;
      }
      if (!opportunityId) return notFound('opportunity_code', opportunityCode);
    } else {
      r.warn('opportunity_code: empty_deal_will_be_created');
    }
    const ownerUserId = await requiredOwner(ctx, db, r);
    if (ctx.mode === 'dry_run')
      return { action: 'create', warnings: r.warnings };

    const at = createdAt ?? ctx.now;
    opportunityId ??= await placeholderDeal(ctx, db, {
      documentNo: quotationNo,
      documentLabel: 'ใบเสนอราคา',
      title,
      customerId: customer?.id ?? null,
      prospectName: partyName,
      stage:
        status === 'accepted'
          ? 'won'
          : status === 'declined' || status === 'cancelled'
            ? 'lost'
            : 'proposing',
      amount: netTotal,
      ownerUserId,
      at,
    });

    const margin = costTotal === null ? 0 : netTotal - costTotal;
    const created = await db.quotation.create({
      data: {
        quotationNo,
        version,
        companyId: ctx.companyId,
        opportunityId,
        customerId: customer?.id ?? null,
        partyName,
        partyTaxId: r.text('party_tax_id', 20) ?? customer?.taxId ?? null,
        contactName: r.text('contact_name', 200),
        title,
        status,
        currency: r.text('currency', 3)?.toUpperCase() ?? 'THB',
        validUntil,
        paymentTerms: r.long('payment_terms', 2000),
        deliveryTime: r.text('delivery_time', 500),
        warranty: r.text('warranty', 500),
        note: r.long('note', 4000),
        subtotal,
        discountTotal,
        netTotal,
        vatPct,
        vatAmount,
        grandTotal,
        costTotal: costTotal ?? 0,
        marginAmount: margin,
        marginPct:
          costTotal !== null && netTotal > 0
            ? Math.round((margin / netTotal) * 10000) / 100
            : null,
        approvalRequired: false,
        sentAt,
        respondedAt,
        cancelledAt: status === 'cancelled' ? (respondedAt ?? at) : null,
        cancelReason: status === 'cancelled' ? 'ยกเลิกในระบบเดิม' : null,
        ownerUserId,
        createdAt: at,
        createdBy: ctx.actor.userId,
      },
      select: { id: true },
    });
    await saveRef(ctx, db, 'quotation', key, created.id);
    await auditCreated(ctx, db, 'quotation', created.id, key);
    return { action: 'create', warnings: r.warnings, recordId: created.id };
  },
};

interface LineTotals {
  sum: number;
  lastRowNo: number;
}

/** ยอดบรรทัดสะสมต่อเอกสาร ใช้ตรวจกับยอดหัวเอกสารตอนจบงาน. */
function addLineTotal(
  ctx: RowContext,
  documentId: string,
  rowNo: number,
  total: number,
): void {
  let totals = ctx.state.get('lineTotals') as
    Map<string, LineTotals> | undefined;
  if (!totals) {
    totals = new Map();
    ctx.state.set('lineTotals', totals);
  }
  const current = totals.get(documentId) ?? { sum: 0, lastRowNo: rowNo };
  totals.set(documentId, {
    sum: current.sum + total,
    lastRowNo: Math.max(current.lastRowNo, rowNo),
  });
}

const LINE_COLUMNS = [
  { key: 'line_no', required: true, type: 'number', example: '1' },
  { key: 'product_code', example: 'DC-LIC' },
  { key: 'description', required: true, example: 'D-Callcenter Agent License' },
  { key: 'quantity', required: true, type: 'number', example: '50' },
  { key: 'unit', example: 'License' },
  { key: 'unit_price', required: true, type: 'number', example: '17000.00' },
  { key: 'discount_pct', type: 'number', example: '0' },
  { key: 'line_total', type: 'number', example: '850000.00' },
] as const;

/** ค่าร่วมของบรรทัดใบเสนอราคา/ใบสั่งขาย. */
function readLine(r: RowReader) {
  const lineNo = r.int('line_no');
  if (
    lineNo === null &&
    !r.reasons.some((reason) => reason.startsWith('line_no'))
  )
    r.fail('line_no: required');
  const description = r.long('description', 4000);
  if (!description) r.fail('description: required');
  const quantity = r.num('quantity');
  if (
    quantity === null &&
    !r.reasons.some((reason) => reason.startsWith('quantity'))
  )
    r.fail('quantity: required');
  const unitPrice = r.num('unit_price');
  if (
    unitPrice === null &&
    !r.reasons.some((reason) => reason.startsWith('unit_price'))
  )
    r.fail('unit_price: required');
  const discountPct = r.num('discount_pct') ?? 0;
  if (discountPct < 0 || discountPct > 100) r.fail('discount_pct: invalid');
  const given = r.num('line_total');
  const lineTotal =
    given ??
    Math.round((quantity ?? 0) * (unitPrice ?? 0) * (100 - discountPct)) / 100;
  return {
    lineNo: lineNo ?? 0,
    description: description ?? '',
    quantity: quantity ?? 0,
    unitPrice: unitPrice ?? 0,
    discountPct,
    lineTotal,
    productCode: r.text('product_code', 100),
    unit: r.text('unit', 50),
  };
}

const quotationLineKey = (row: RowData): string =>
  `${quotationKey(row.quotation_no, row.version)}/${(row.line_no ?? '').trim()}`;

export const quotationLinesHandler: KindHandler = {
  kind: 'quotation_lines',
  after: ['quotations'],
  columns: [
    { key: 'quotation_no', required: true, example: 'OSD_QT2601-049' },
    { key: 'version', type: 'number', example: '1' },
    ...LINE_COLUMNS,
    { key: 'unit_cost', type: 'number' },
    { key: 'line_cost', type: 'number' },
  ],
  keyOf: quotationLineKey,

  async process(row, rowNo, ctx, db) {
    const r = new RowReader(row);
    const quotationNo = r.need('quotation_no', 100);
    const version = r.int('version') ?? 1;
    const line = readLine(r);
    const unitCost = r.num('unit_cost') ?? 0;
    const lineCost =
      r.num('line_cost') ?? Math.round(line.quantity * unitCost * 100) / 100;
    if (r.failed) return { action: 'error', reasons: r.reasons };

    const seen = skipSeen(ctx, quotationLineKey(row), rowNo);
    if (seen) return seen;

    const docKey = quotationKey(quotationNo, String(version));
    let quotationId = await findRef(ctx, db, 'quotation', docKey);
    if (!quotationId) {
      const found = await db.quotation.findFirst({
        where: { companyId: ctx.companyId, quotationNo, version },
        select: { id: true },
      });
      quotationId = found?.id ?? null;
    }
    if (!quotationId) return notFound('quotation_no', docKey);

    const existing = await db.quotationLine.findUnique({
      where: { quotationId_lineNo: { quotationId, lineNo: line.lineNo } },
      select: { id: true, lineTotal: true },
    });
    if (existing) {
      addLineTotal(ctx, quotationId, rowNo, Number(existing.lineTotal));
      return {
        action: 'skip_duplicate',
        reasons: ['already_exists'],
        recordId: existing.id,
      };
    }
    addLineTotal(ctx, quotationId, rowNo, line.lineTotal);
    if (ctx.mode === 'dry_run')
      return { action: 'create', warnings: r.warnings };

    const created = await db.quotationLine.create({
      data: { quotationId, ...line, unitCost, lineCost },
      select: { id: true },
    });
    return { action: 'create', warnings: r.warnings, recordId: created.id };
  },

  async finish(ctx, db) {
    return headerMismatches(ctx, async (ids) =>
      (
        await db.quotation.findMany({
          where: { companyId: ctx.companyId, id: { in: ids } },
          select: {
            id: true,
            quotationNo: true,
            subtotal: true,
            netTotal: true,
          },
        })
      ).map((doc) => ({
        id: doc.id,
        no: doc.quotationNo,
        // ระบบเดิมบางใบเก็บยอดก่อนส่วนลด บางใบหลังส่วนลด — ตรงกับค่าใดค่าหนึ่งถือว่าตรง
        totals: [Number(doc.subtotal), Number(doc.netTotal)],
      })),
    );
  },
};

async function headerMismatches(
  ctx: RowContext,
  load: (
    ids: string[],
  ) => Promise<{ id: string; no: string; totals: number[] }[]>,
): Promise<FinishNote[]> {
  const totals = ctx.state.get('lineTotals') as
    Map<string, LineTotals> | undefined;
  if (!totals?.size) return [];
  const notes: FinishNote[] = [];
  const ids = [...totals.keys()];
  for (let start = 0; start < ids.length; start += 500) {
    for (const doc of await load(ids.slice(start, start + 500))) {
      const lines = totals.get(doc.id);
      if (!lines) continue;
      const sum = Math.round(lines.sum * 100) / 100;
      if (!doc.totals.some((total) => Math.abs(total - sum) < 0.01)) {
        notes.push({
          rowNo: lines.lastRowNo,
          warning: `header_total_mismatch: ${doc.no} (${sum} / ${doc.totals[0]})`,
        });
      }
    }
  }
  return notes;
}

// --- ใบสั่งขาย -----------------------------------------------------------------

export const saleOrdersHandler: KindHandler = {
  kind: 'sale_orders',
  after: ['customers', 'opportunities', 'quotations'],
  columns: [
    { key: 'sale_order_no', required: true, example: 'OSD_SO2509-016' },
    { key: 'customer_legacy_code', required: true, example: '03062' },
    { key: 'opportunity_code', example: 'OSD_OPP2601-012' },
    { key: 'quotation_no', example: 'OSD_QT2601-049' },
    { key: 'quotation_version', type: 'number', example: '1' },
    { key: 'title', example: 'D-Callcenter 50 Licenses' },
    {
      key: 'status',
      type: 'enum',
      values: SALE_ORDER_STATUSES,
      example: 'open',
    },
    { key: 'amount', type: 'number', example: '850000.00' },
    { key: 'currency', example: 'THB' },
    { key: 'note' },
    { key: 'ordered_at', type: 'datetime', example: '2025-09-16' },
    { key: 'cancelled_at', type: 'datetime' },
    { key: 'cancel_reason' },
    { key: 'owner', example: 'somchai' },
    { key: 'created_at', type: 'datetime' },
  ],
  keyOf: (row) => (row.sale_order_no ?? '').trim(),

  async process(row, rowNo, ctx, db) {
    const r = new RowReader(row);
    const code = r.need('sale_order_no', 100);
    const customerCode = r.need('customer_legacy_code', 60);
    const opportunityCode = r.text('opportunity_code', 100);
    const quotationNo = r.text('quotation_no', 100);
    const quotationVersion = r.int('quotation_version') ?? 1;
    const status = r.pick('status', SALE_ORDER_STATUSES) ?? 'open';
    const amount = r.num('amount');
    const orderedAt = r.at('ordered_at');
    const cancelledAt = r.at('cancelled_at');
    const createdAt = r.at('created_at');
    if (r.failed) return { action: 'error', reasons: r.reasons };

    const seen = skipSeen(ctx, code, rowNo);
    if (seen) return seen;

    const existing = await db.saleOrder.findUnique({
      where: { saleOrderCode: code },
      select: { id: true, companyId: true },
    });
    if (existing) {
      if (existing.companyId !== ctx.companyId) {
        return {
          action: 'error',
          reasons: ['sale_order_no: taken_other_company'],
        };
      }
      if (ctx.mode === 'commit') {
        await saveRef(ctx, db, 'sale_order', code, existing.id);
      }
      return {
        action: 'skip_duplicate',
        reasons: ['already_exists'],
        recordId: existing.id,
      };
    }
    const customer = await findCustomer(ctx, db, customerCode);
    if (!customer) return notFound('customer_legacy_code', customerCode);

    let quotation: { id: string; opportunityId: string } | null = null;
    if (quotationNo) {
      quotation = await db.quotation.findFirst({
        where: {
          companyId: ctx.companyId,
          quotationNo,
          version: quotationVersion,
        },
        select: { id: true, opportunityId: true },
      });
      if (!quotation) {
        return notFound(
          'quotation_no',
          quotationKey(quotationNo, String(quotationVersion)),
        );
      }
    }
    let opportunityId: string | null = null;
    if (opportunityCode) {
      const found = await db.opportunity.findFirst({
        where: { companyId: ctx.companyId, opportunityCode },
        select: { id: true },
      });
      if (!found) return notFound('opportunity_code', opportunityCode);
      opportunityId = found.id;
    } else if (quotation) {
      opportunityId = quotation.opportunityId;
    } else {
      r.warn('opportunity_code: empty_deal_will_be_created');
    }
    const ownerUserId = await requiredOwner(ctx, db, r);
    if (ctx.mode === 'dry_run')
      return { action: 'create', warnings: r.warnings };

    const at = orderedAt ?? createdAt ?? ctx.now;
    opportunityId ??= await placeholderDeal(ctx, db, {
      documentNo: code,
      documentLabel: 'ใบสั่งขาย',
      title: r.text('title', 500) ?? `ใบสั่งขาย ${code}`,
      customerId: customer.id,
      prospectName: null,
      stage: status === 'cancelled' ? 'lost' : 'won',
      amount,
      ownerUserId,
      at,
    });

    const created = await db.saleOrder.create({
      data: {
        saleOrderCode: code,
        companyId: ctx.companyId,
        opportunityId,
        customerId: customer.id,
        quotationId: quotation?.id ?? null,
        status,
        amount,
        currency: r.text('currency', 3)?.toUpperCase() ?? 'THB',
        note: r.long('note', 4000),
        orderedAt: at,
        cancelledAt: status === 'cancelled' ? (cancelledAt ?? at) : null,
        cancelReason:
          status === 'cancelled'
            ? (r.text('cancel_reason', 1000) ?? 'ยกเลิกในระบบเดิม')
            : null,
        ownerUserId,
        // เอกสารเดิมไม่ส่ง ERP (รอฝ่ายบัญชีตัดสินเรื่อง Odoo)
        erpStatus: 'skipped',
        createdAt: createdAt ?? at,
        createdBy: ctx.actor.userId,
      },
      select: { id: true },
    });
    await saveRef(ctx, db, 'sale_order', code, created.id);
    await auditCreated(ctx, db, 'sale_order', created.id, code);
    return { action: 'create', warnings: r.warnings, recordId: created.id };
  },
};

const saleOrderLineKey = (row: RowData): string =>
  `${(row.sale_order_no ?? '').trim()}/${(row.line_no ?? '').trim()}`;

export const saleOrderLinesHandler: KindHandler = {
  kind: 'sale_order_lines',
  after: ['sale_orders'],
  columns: [
    { key: 'sale_order_no', required: true, example: 'OSD_SO2509-016' },
    ...LINE_COLUMNS,
  ],
  keyOf: saleOrderLineKey,

  async process(row, rowNo, ctx, db) {
    const r = new RowReader(row);
    const code = r.need('sale_order_no', 100);
    const line = readLine(r);
    if (r.failed) return { action: 'error', reasons: r.reasons };

    const seen = skipSeen(ctx, saleOrderLineKey(row), rowNo);
    if (seen) return seen;

    let saleOrderId = await findRef(ctx, db, 'sale_order', code);
    if (!saleOrderId) {
      const found = await db.saleOrder.findFirst({
        where: { companyId: ctx.companyId, saleOrderCode: code },
        select: { id: true },
      });
      saleOrderId = found?.id ?? null;
    }
    if (!saleOrderId) return notFound('sale_order_no', code);

    const existing = await db.saleOrderLine.findUnique({
      where: { saleOrderId_lineNo: { saleOrderId, lineNo: line.lineNo } },
      select: { id: true, lineTotal: true },
    });
    if (existing) {
      addLineTotal(ctx, saleOrderId, rowNo, Number(existing.lineTotal));
      return {
        action: 'skip_duplicate',
        reasons: ['already_exists'],
        recordId: existing.id,
      };
    }
    addLineTotal(ctx, saleOrderId, rowNo, line.lineTotal);
    if (ctx.mode === 'dry_run')
      return { action: 'create', warnings: r.warnings };

    const created = await db.saleOrderLine.create({
      data: { saleOrderId, ...line },
      select: { id: true },
    });
    return { action: 'create', warnings: r.warnings, recordId: created.id };
  },

  async finish(ctx, db) {
    return headerMismatches(ctx, async (ids) =>
      (
        await db.saleOrder.findMany({
          where: { companyId: ctx.companyId, id: { in: ids } },
          select: { id: true, saleOrderCode: true, amount: true },
        })
      )
        .filter((doc) => doc.amount !== null)
        .map((doc) => ({
          id: doc.id,
          no: doc.saleOrderCode,
          // ใบสั่งขายเก็บยอดเดียว: ข้อมูล Service-D เป็นยอดรวม VAT 7% เกือบทุกใบ
          // (1,814 จาก 1,872) — ตรงกับยอดก่อนหรือหลัง VAT ถือว่าตรง
          totals: [
            Number(doc.amount),
            Math.round((Number(doc.amount) / 1.07) * 100) / 100,
          ],
        })),
    );
  },
};
