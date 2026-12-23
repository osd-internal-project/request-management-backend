import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import {
  BaseRepository,
  PrismaService,
  TQueryClient,
  TxOption,
} from '@request-management/share';

/** CRM sales objects — thin repositories, rules live in the services. */

/** CD-83 — one row of a grouped total: how many, and their summed `amount`. */
export interface AmountGroup {
  key: string | null;
  count: number;
  amount: number;
}

@Injectable()
export class LeadRepository extends BaseRepository<PrismaService['lead']> {
  constructor(prisma: PrismaService) {
    super(prisma);
  }

  protected delegate(client: TQueryClient) {
    return client.lead;
  }

  /** รหัส Lead นี้มีใบถืออยู่แล้วหรือไม่ — ทุกบริษัท เพราะคอลัมน์ unique ทั้งตาราง. */
  async codeTaken(leadCode: string, option?: TxOption): Promise<boolean> {
    const row = (await this.findUnique(
      { where: { leadCode }, select: { id: true } },
      option,
    )) as { id: string } | null;

    return row !== null;
  }

  /** CD-73 — จำนวน Lead ต่อรหัสสถานะ ตาม where. */
  async countByStatus(
    where: Prisma.LeadWhereInput,
  ): Promise<{ status: string; count: number }[]> {
    const rows = await this.prisma.lead.groupBy({
      by: ['status'],
      where,
      _count: { _all: true },
    });
    return rows.map((row) => ({ status: row.status, count: row._count._all }));
  }

  /**
   * Write `set` into `intakeData` and drop `remove`, in one statement — two
   * channels writing different keys at once must not overwrite each other,
   * which a read-modify-write in the app would. Times from the app clock (see
   * `WebhookDeliveryRepository.claimDue`).
   */
  async mergeIntakeData(
    id: string,
    set: Record<string, unknown>,
    remove: string[],
    updatedBy: string,
    now = new Date(),
  ) {
    const rows = await this.prisma.$queryRaw<
      { id: string; name: string; status: string; sourceCode: string | null }[]
    >`
      UPDATE "leads"
         SET "intakeData" = (COALESCE("intakeData", '{}'::jsonb) || ${JSON.stringify(set)}::jsonb) - ${remove}::text[],
             "updatedBy" = ${updatedBy},
             "updatedAt" = (${now.toISOString()}::timestamptz AT TIME ZONE 'UTC')
       WHERE "id" = ${id}
   RETURNING "id", "name", "status", "sourceCode"`;
    return rows[0];
  }
}

/** รายการสถานะ Lead ต่อบริษัท — ตั้งค่าได้จากหน้า admin, ไม่ใช่ enum ในโค้ด. */
@Injectable()
export class LeadStatusRepository extends BaseRepository<
  PrismaService['leadStatusSetting']
> {
  constructor(prisma: PrismaService) {
    super(prisma);
  }

  protected delegate(client: TQueryClient) {
    return client.leadStatusSetting;
  }
}

/** กิจกรรมบน Lead — append-mostly: complete/reopen แต่ไม่ลบ. */
@Injectable()
export class LeadActivityRepository extends BaseRepository<
  PrismaService['leadActivity']
> {
  constructor(prisma: PrismaService) {
    super(prisma);
  }

  protected delegate(client: TQueryClient) {
    return client.leadActivity;
  }

  /**
   * แดชบอร์ดงานขายบน Lead — สรุปกิจกรรมที่ทำแล้วต่อ Lead: จำนวนรวม, 30 วันล่าสุด,
   * 30 วันก่อนหน้า, การเข้าพบ, ครั้งล่าสุด (หัวข้อ + รายละเอียด) และนัดถัดไป.
   * เวลาใช้นาฬิกาของแอป (ดู `LeadRepository.mergeIntakeData`). ไม่ตัดข้อความใน
   * SQL — ตัดใน service เพราะฐานที่เป็น SQL_ASCII ตัดกลางตัวอักษรไทยได้.
   */
  async rollupByLead(
    leadIds: string[],
    now: Date,
  ): Promise<LeadActivityRollup[]> {
    if (!leadIds.length) return [];

    const at = (daysAgo: number) =>
      new Date(now.getTime() - daysAgo * 86_400_000).toISOString();
    const [counts, last, next] = await Promise.all([
      this.prisma.$queryRaw<
        {
          leadId: string;
          total: number;
          last30: number;
          prev30: number;
          meetings: number;
          meetings30: number;
          lastAt: Date | null;
        }[]
      >`
        SELECT a."leadId",
               COUNT(*)::int AS "total",
               COUNT(*) FILTER (WHERE a."completedAt" >= (${at(30)}::timestamptz AT TIME ZONE 'UTC'))::int AS "last30",
               COUNT(*) FILTER (WHERE a."completedAt" <  (${at(30)}::timestamptz AT TIME ZONE 'UTC')
                                  AND a."completedAt" >= (${at(60)}::timestamptz AT TIME ZONE 'UTC'))::int AS "prev30",
               COUNT(*) FILTER (WHERE a."type" IN ('meeting', 'visit'))::int AS "meetings",
               COUNT(*) FILTER (WHERE a."type" IN ('meeting', 'visit')
                                  AND a."completedAt" >= (${at(30)}::timestamptz AT TIME ZONE 'UTC'))::int AS "meetings30",
               MAX(a."completedAt") AS "lastAt"
          FROM "lead_activities" a
         WHERE a."leadId" = ANY(${leadIds}::text[]) AND a."completedAt" IS NOT NULL
         GROUP BY a."leadId"`,
      this.prisma.$queryRaw<
        { leadId: string; subject: string; detail: string | null }[]
      >`
        SELECT DISTINCT ON (a."leadId") a."leadId", a."subject", a."detail"
          FROM "lead_activities" a
         WHERE a."leadId" = ANY(${leadIds}::text[]) AND a."completedAt" IS NOT NULL
         ORDER BY a."leadId", a."completedAt" DESC`,
      this.prisma.$queryRaw<{ leadId: string; subject: string; dueAt: Date }[]>`
        SELECT DISTINCT ON (a."leadId") a."leadId", a."subject", a."dueAt"
          FROM "lead_activities" a
         WHERE a."leadId" = ANY(${leadIds}::text[]) AND a."completedAt" IS NULL
           AND a."dueAt" >= (${now.toISOString()}::timestamptz AT TIME ZONE 'UTC')
         ORDER BY a."leadId", a."dueAt" ASC`,
    ]);

    const byLead = new Map<string, LeadActivityRollup>();
    const entry = (leadId: string) => {
      let found = byLead.get(leadId);
      if (!found) {
        found = {
          leadId,
          total: 0,
          last30: 0,
          prev30: 0,
          meetings: 0,
          meetings30: 0,
          lastAt: null,
          lastSubject: null,
          lastDetail: null,
          nextSubject: null,
          nextDueAt: null,
        };
        byLead.set(leadId, found);
      }
      return found;
    };
    for (const row of counts) Object.assign(entry(row.leadId), row);
    for (const row of last) {
      Object.assign(entry(row.leadId), {
        lastSubject: row.subject,
        lastDetail: row.detail,
      });
    }
    for (const row of next) {
      Object.assign(entry(row.leadId), {
        nextSubject: row.subject,
        nextDueAt: row.dueAt,
      });
    }
    return [...byLead.values()];
  }

  /**
   * กิจกรรมที่ทำแล้วตั้งแต่ `since` นับต่อสัปดาห์ (เริ่มวันจันทร์ ตามเวลาไทย) ชนิด
   * และ Lead. `completedAt` เก็บเป็น UTC จึงบวก 7 ชั่วโมงก่อนตัดสัปดาห์.
   */
  async weeklyDone(
    leadIds: string[],
    since: Date,
  ): Promise<{ week: string; type: string; leadId: string; count: number }[]> {
    if (!leadIds.length) return [];

    return this.prisma.$queryRaw`
      SELECT to_char(date_trunc('week', a."completedAt" + INTERVAL '7 hours'), 'YYYY-MM-DD') AS "week",
             a."type"::text AS "type",
             a."leadId",
             COUNT(*)::int AS "count"
        FROM "lead_activities" a
       WHERE a."leadId" = ANY(${leadIds}::text[])
         AND a."completedAt" >= (${since.toISOString()}::timestamptz AT TIME ZONE 'UTC')
       GROUP BY 1, 2, 3`;
  }
}

/** สรุปกิจกรรมของ Lead หนึ่งใบ — `LeadActivityRepository.rollupByLead`. */
export interface LeadActivityRollup {
  leadId: string;
  total: number;
  last30: number;
  prev30: number;
  meetings: number;
  meetings30: number;
  lastAt: Date | null;
  lastSubject: string | null;
  lastDetail: string | null;
  nextSubject: string | null;
  nextDueAt: Date | null;
}

/** CD-65 กิจกรรมบนโอกาสการขาย — append-mostly เหมือนของ Lead. */
@Injectable()
export class OpportunityActivityRepository extends BaseRepository<
  PrismaService['opportunityActivity']
> {
  constructor(prisma: PrismaService) {
    super(prisma);
  }

  protected delegate(client: TQueryClient) {
    return client.opportunityActivity;
  }
}

/** CD-75 รูปที่แนบกับกิจกรรมบนโอกาสการขาย. */
@Injectable()
export class OpportunityActivityPhotoRepository extends BaseRepository<
  PrismaService['opportunityActivityPhoto']
> {
  constructor(prisma: PrismaService) {
    super(prisma);
  }

  protected delegate(client: TQueryClient) {
    return client.opportunityActivityPhoto;
  }
}

/** CD-78 การจองเลขหมายของดีล (Reserve-phone). */
@Injectable()
export class OpportunityPhoneReservationRepository extends BaseRepository<
  PrismaService['opportunityPhoneReservation']
> {
  constructor(prisma: PrismaService) {
    super(prisma);
  }

  protected delegate(client: TQueryClient) {
    return client.opportunityPhoneReservation;
  }
}

/** CD-79 เงื่อนไขการค้ามาตรฐานของบริษัท. */
@Injectable()
export class TradeTermStandardRepository extends BaseRepository<
  PrismaService['tradeTermStandard']
> {
  constructor(prisma: PrismaService) {
    super(prisma);
  }

  protected delegate(client: TQueryClient) {
    return client.tradeTermStandard;
  }
}

/** CD-79 รอบการต่อรอง — บันทึกแล้วไม่แก้ นอกจากผลการส่งฝ่ายกฎหมาย. */
@Injectable()
export class NegotiationRoundRepository extends BaseRepository<
  PrismaService['negotiationRound']
> {
  constructor(prisma: PrismaService) {
    super(prisma);
  }

  protected delegate(client: TQueryClient) {
    return client.negotiationRound;
  }
}

/** What the opportunity list and the 360° tab both select. */
export const OPPORTUNITY_LIST_SELECT = {
  id: true,
  opportunityCode: true,
  title: true,
  stage: true,
  amount: true,
  currency: true,
  probability: true,
  expectedCloseAt: true,
  customerId: true,
  customer: { select: { id: true, customerCode: true, nameTh: true } },
  /// ผู้มุ่งหวัง — shown in place of the customer while `customerId` is null. */
  prospectName: true,
  prospectTaxId: true,
  ownerUserId: true,
  /// CD-65 — วันติดตามถัดไป / ดีลเงียบ บนรายการและกระดาน.
  lastActivityAt: true,
  nextFollowUpAt: true,
  staleAlertedAt: true,
  createdAt: true,
  updatedAt: true,
} satisfies Prisma.OpportunitySelect;

@Injectable()
export class OpportunityRepository extends BaseRepository<
  PrismaService['opportunity']
> {
  constructor(prisma: PrismaService) {
    super(prisma);
  }

  protected delegate(client: TQueryClient) {
    return client.opportunity;
  }

  /**
   * รหัสนี้ถูกใช้ไปแล้วหรือยัง — ไม่ปักบริษัท ต่างจากการค้นหาเอกสาร.
   * ตอบว่าดัชนี unique จะยอมรับรหัสนี้ไหม ไม่ใช่ว่าผู้เรียกเห็นแถวไหม.
   */
  async codeTaken(
    opportunityCode: string,
    option?: TxOption,
  ): Promise<boolean> {
    const row = (await this.findUnique(
      { where: { opportunityCode }, select: { id: true } },
      option,
    )) as { id: string } | null;

    return row !== null;
  }

  /** มูลค่ารวมของโอกาสการขายตาม where — used by the 360° summary card. */
  async sumAmount(where: Prisma.OpportunityWhereInput): Promise<number> {
    const result = await this.prisma.opportunity.aggregate({
      where,
      _sum: { amount: true },
    });
    return Number(result._sum.amount ?? 0);
  }

  /** CD-83 — จำนวนและมูลค่ารวมต่อเจ้าของ ตาม where. */
  async totalsByOwner(
    where: Prisma.OpportunityWhereInput,
  ): Promise<AmountGroup[]> {
    const rows = await this.prisma.opportunity.groupBy({
      by: ['ownerUserId'],
      where,
      _count: { _all: true },
      _sum: { amount: true },
    });
    return rows.map((row) => ({
      key: row.ownerUserId,
      count: row._count._all,
      amount: Number(row._sum.amount ?? 0),
    }));
  }

  /** CD-83 — จำนวนและมูลค่ารวมต่อเหตุผลปิดแพ้ ตาม where (`null` = ไม่ระบุ). */
  async totalsByLostReason(
    where: Prisma.OpportunityWhereInput,
  ): Promise<AmountGroup[]> {
    const rows = await this.prisma.opportunity.groupBy({
      by: ['lostReasonCode'],
      where,
      _count: { _all: true },
      _sum: { amount: true },
    });
    return rows.map((row) => ({
      key: row.lostReasonCode,
      count: row._count._all,
      amount: Number(row._sum.amount ?? 0),
    }));
  }
}

@Injectable()
export class OpportunityProductRepository extends BaseRepository<
  PrismaService['opportunityProduct']
> {
  constructor(prisma: PrismaService) {
    super(prisma);
  }

  protected delegate(client: TQueryClient) {
    return client.opportunityProduct;
  }
}

@Injectable()
export class OpportunityLostReasonRepository extends BaseRepository<
  PrismaService['opportunityLostReason']
> {
  constructor(prisma: PrismaService) {
    super(prisma);
  }

  protected delegate(client: TQueryClient) {
    return client.opportunityLostReason;
  }
}

/** What the sale-order list and the opportunity detail both select. */
export const SALE_ORDER_LIST_SELECT = {
  id: true,
  saleOrderCode: true,
  status: true,
  amount: true,
  currency: true,
  note: true,
  orderedAt: true,
  cancelledAt: true,
  cancelReason: true,
  opportunityId: true,
  opportunity: { select: { id: true, opportunityCode: true, title: true } },
  customerId: true,
  customer: { select: { id: true, customerCode: true, nameTh: true } },
  quotationId: true,
  quotation: { select: { id: true, quotationNo: true, version: true } },
  // CD-88 — รายการสินค้า + สถานะส่งเข้า SAP (ใบหนึ่งมีไม่กี่บรรทัด เลือกมาเลย).
  lines: {
    orderBy: { lineNo: 'asc' },
    select: {
      id: true,
      lineNo: true,
      productCode: true,
      description: true,
      quantity: true,
      unit: true,
      unitPrice: true,
      discountPct: true,
      lineTotal: true,
    },
  },
  erpStatus: true,
  erpOrderNo: true,
  erpSyncedAt: true,
  erpLastError: true,
  ownerUserId: true,
  createdAt: true,
  updatedAt: true,
} satisfies Prisma.SaleOrderSelect;

/** ใบสั่งขาย — the point where a prospect becomes a customer (PO 10 ก.ย. 2569). */
@Injectable()
export class SaleOrderRepository extends BaseRepository<
  PrismaService['saleOrder']
> {
  constructor(prisma: PrismaService) {
    super(prisma);
  }

  protected delegate(client: TQueryClient) {
    return client.saleOrder;
  }

  /** CD-82 — จำนวนและมูลค่ารวมต่อกลุ่มเจ้าของ (snapshot) ตาม where. */
  async totalsByOrgUnit(
    where: Prisma.SaleOrderWhereInput,
  ): Promise<AmountGroup[]> {
    const rows = await this.prisma.saleOrder.groupBy({
      by: ['ownerOrgUnitId'],
      where,
      _count: { _all: true },
      _sum: { amount: true },
    });
    return rows.map((row) => ({
      key: row.ownerOrgUnitId,
      count: row._count._all,
      amount: Number(row._sum.amount ?? 0),
    }));
  }

  /** CD-83 — จำนวนและมูลค่ารวมต่อเจ้าของ ตาม where. */
  async totalsByOwner(
    where: Prisma.SaleOrderWhereInput,
  ): Promise<AmountGroup[]> {
    const rows = await this.prisma.saleOrder.groupBy({
      by: ['ownerUserId'],
      where,
      _count: { _all: true },
      _sum: { amount: true },
    });
    return rows.map((row) => ({
      key: row.ownerUserId,
      count: row._count._all,
      amount: Number(row._sum.amount ?? 0),
    }));
  }

  /**
   * รหัสนี้ถูกใช้ไปแล้วหรือยัง — ไม่ปักบริษัท ต่างจากการค้นหาเอกสาร.
   * ตอบว่าดัชนี unique จะยอมรับรหัสนี้ไหม ไม่ใช่ว่าผู้เรียกเห็นแถวไหม.
   */
  async codeTaken(saleOrderCode: string, option?: TxOption): Promise<boolean> {
    const row = (await this.findUnique(
      { where: { saleOrderCode }, select: { id: true } },
      option,
    )) as { id: string } | null;

    return row !== null;
  }
}

/**
 * What the quotation list and the opportunity detail both select — no lines.
 * `costTotal`/`marginAmount`/`marginPct` are here on purpose: the
 * `SensitiveFieldInterceptor` (resource `quotation`) removes them for callers
 * who may not see cost, so every endpoint returning this shape must declare
 * `@SensitiveResource('quotation')`.
 */
export const QUOTATION_LIST_SELECT = {
  id: true,
  quotationNo: true,
  version: true,
  title: true,
  status: true,
  currency: true,
  validUntil: true,
  netTotal: true,
  vatAmount: true,
  grandTotal: true,
  costTotal: true,
  marginAmount: true,
  marginPct: true,
  approvalRequired: true,
  approvalRequestId: true,
  opportunityId: true,
  opportunity: { select: { id: true, opportunityCode: true, title: true } },
  customerId: true,
  partyName: true,
  ownerUserId: true,
  submittedAt: true,
  sentAt: true,
  respondedAt: true,
  createdAt: true,
  updatedAt: true,
} satisfies Prisma.QuotationSelect;

/** ใบเสนอราคา (CD-76) — one row per version. */
@Injectable()
export class QuotationRepository extends BaseRepository<
  PrismaService['quotation']
> {
  constructor(prisma: PrismaService) {
    super(prisma);
  }

  protected delegate(client: TQueryClient) {
    return client.quotation;
  }

  /**
   * รหัสนี้ถูกใช้ไปแล้วหรือยัง — ไม่ปักบริษัท ต่างจากการค้นหาเอกสาร.
   * ตอบว่าดัชนี unique จะยอมรับรหัสนี้ไหม ไม่ใช่ว่าผู้เรียกเห็นแถวไหม.
   */
  async codeTaken(quotationNo: string, option?: TxOption): Promise<boolean> {
    const row = (await this.findFirst(
      { where: { quotationNo }, select: { id: true } },
      option,
    )) as { id: string } | null;

    return row !== null;
  }
}

@Injectable()
export class QuotationLineRepository extends BaseRepository<
  PrismaService['quotationLine']
> {
  constructor(prisma: PrismaService) {
    super(prisma);
  }

  protected delegate(client: TQueryClient) {
    return client.quotationLine;
  }
}

/** CD-82 เป้ายอดขายรายเดือน — ค่าที่มีผลอยู่ตอนนี้เท่านั้น. */
@Injectable()
export class SalesTargetRepository extends BaseRepository<
  PrismaService['salesTarget']
> {
  constructor(prisma: PrismaService) {
    super(prisma);
  }

  protected delegate(client: TQueryClient) {
    return client.salesTarget;
  }
}

/** CD-82 ประวัติการเปลี่ยนเป้า รวมค่าที่รออนุมัติ — append-only นอกจากสถานะ. */
@Injectable()
export class SalesTargetRevisionRepository extends BaseRepository<
  PrismaService['salesTargetRevision']
> {
  constructor(prisma: PrismaService) {
    super(prisma);
  }

  protected delegate(client: TQueryClient) {
    return client.salesTargetRevision;
  }
}

/** CD-71 แคมเปญการตลาดต่อบริษัท. */
@Injectable()
export class CampaignRepository extends BaseRepository<
  PrismaService['campaign']
> {
  constructor(prisma: PrismaService) {
    super(prisma);
  }

  protected delegate(client: TQueryClient) {
    return client.campaign;
  }
}

/** CD-270 ผู้ลงทะเบียนอีเวนต์. */
@Injectable()
export class CampaignRegistrationRepository extends BaseRepository<
  PrismaService['campaignRegistration']
> {
  constructor(prisma: PrismaService) {
    super(prisma);
  }

  protected delegate(client: TQueryClient) {
    return client.campaignRegistration;
  }
}

/** CD-268 งบแคมเปญรายช่องทาง. */
@Injectable()
export class CampaignBudgetLineRepository extends BaseRepository<
  PrismaService['campaignBudgetLine']
> {
  constructor(prisma: PrismaService) {
    super(prisma);
  }

  protected delegate(client: TQueryClient) {
    return client.campaignBudgetLine;
  }
}

/** CD-268 ค่าใช้จ่ายจริงของแคมเปญ. */
@Injectable()
export class CampaignSpendRepository extends BaseRepository<
  PrismaService['campaignSpend']
> {
  constructor(prisma: PrismaService) {
    super(prisma);
  }

  protected delegate(client: TQueryClient) {
    return client.campaignSpend;
  }
}

/** CD-205 — ทะเบียนข้อยกเว้นด้านราคา. */
@Injectable()
export class PricingExceptionRepository extends BaseRepository<
  PrismaService['pricingException']
> {
  constructor(prisma: PrismaService) {
    super(prisma);
  }

  protected delegate(client: TQueryClient) {
    return client.pricingException;
  }
}

/** ไฟล์บน Lead (6 พ.ย. 2569) — proposal ที่แนบไปกับอีเมลขอบคุณ. */
@Injectable()
export class LeadFileRepository extends BaseRepository<
  PrismaService['leadFile']
> {
  constructor(prisma: PrismaService) {
    super(prisma);
  }

  protected delegate(client: TQueryClient) {
    return client.leadFile;
  }
}

/** ผู้ติดต่อเพิ่มเติมของ Lead (12 พ.ย. 2569) — ผู้ติดต่อหลักอยู่บน `leads`. */
@Injectable()
export class LeadContactRepository extends BaseRepository<
  PrismaService['leadContact']
> {
  constructor(prisma: PrismaService) {
    super(prisma);
  }

  protected delegate(client: TQueryClient) {
    return client.leadContact;
  }
}
