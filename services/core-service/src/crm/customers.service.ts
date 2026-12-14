import { Inject, Injectable, Logger } from '@nestjs/common';
import type { Prisma, CustomerStatus } from '@prisma/client';
import {
  accessSubject,
  salesAccessSubject,
  visibleSalesWhere,
  AppError,
  AuditWriter,
  auditActor,
  customerAccessSubject,
  hasPermission,
  paginated,
  Principal,
  CustomerTabPermission,
  PrismaTransactionService,
  toOrderBy,
  toSkipTake,
  TQueryClient,
  visibleCustomersWhere,
  visibleRequestsWhere,
} from '@request-management/share';
import { CompanyMemberRepository } from '../access/company-member.repository';
import { RequestRepository } from '../requests/request.repository';
import { CustomerContractRepository } from './contract.repositories';
import { ServiceWorkOrderRepository } from '../support/support.repositories';
import { CustomerRepository } from './customer.repository';
import {
  CustomerLocationRepository,
  CustomerContactRepository,
  CustomerExternalCodeRepository,
  CustomerFieldChangeRepository,
} from './customer-child.repositories';
import {
  CrmConfigRepository,
  CustomerSegmentAssignmentRepository,
  CustomerSegmentValueRepository,
} from './segment.repositories';
import { RunNumberClient } from '../run-number/run-number.client';
import {
  CustomerDedupService,
  SimilarCustomer,
} from './customer-dedup.service';
import { CustomerTimelineService } from './customer-timeline.service';
import { CustomerErpSyncService } from './customer-erp-sync.service';
import { CustomerApprovalService } from './customer-approval.service';
import { ERP_SYSTEM } from '../erp/erp-client';
import { KycProductRuleRepository } from './kyc-product.repository';
import {
  OpportunityRepository,
  QuotationRepository,
} from './sales.repositories';
import { PDPA_CLIENT } from '../pdpa/pdpa-client';
import type { ContactConsentStatus, PdpaClient } from '../pdpa/pdpa-client';
import { assertCustomerTransition } from './customer-state-machine';
import { isValidThaiTaxId, normalizeCustomerName } from './customer-name';
import {
  CheckDuplicateDto,
  CreateCustomerDto,
  CustomerLocationDto,
  CustomerContactDto,
  ListCustomersQueryDto,
  SetSegmentsDto,
  TimelineQueryDto,
  UpdateCustomerDto,
  UpsertExternalCodeDto,
} from './dto/customer.dto';

/** The sensitive-field rule key for a customer's tax ID (seeded, SCOPE-04). */
const CUSTOMER_TAX_ID = 'customer.taxId';

/** The scalar fields CM-01's per-field history tracks. */
const TRACKED_FIELDS = [
  'type',
  'nameTh',
  'nameEn',
  'taxId',
  'branchCode',
  'branchName',
  'accountOwnerUserId',
  'status',
] as const;

type TrackedField = (typeof TRACKED_FIELDS)[number];

const SORTABLE = [
  'createdAt',
  'updatedAt',
  'customerCode',
  'nameTh',
  'branchCode',
  'branchName',
  'status',
] as const;

/**
 * Customer Master (CM-01…08, โครง CM-09) — the one customer registry.
 *
 * Every read is filtered through `visibleCustomersWhere` (SCOPE-02); a
 * customer outside the caller's reach answers 404, never 403 (SCOPE-03).
 * Every write is a transaction that carries its audit entry, its CM-01
 * field-history rows, and its C360-03 timeline event together.
 */
@Injectable()
export class CustomersService {
  constructor(
    private readonly customers: CustomerRepository,
    private readonly locations: CustomerLocationRepository,
    private readonly contacts: CustomerContactRepository,
    private readonly externalCodes: CustomerExternalCodeRepository,
    private readonly fieldChanges: CustomerFieldChangeRepository,
    private readonly segmentValues: CustomerSegmentValueRepository,
    private readonly assignments: CustomerSegmentAssignmentRepository,
    private readonly members: CompanyMemberRepository,
    private readonly requests: RequestRepository,
    private readonly runNumbers: RunNumberClient,
    private readonly dedup: CustomerDedupService,
    private readonly timeline: CustomerTimelineService,
    private readonly audit: AuditWriter,
    private readonly transactions: PrismaTransactionService,
    private readonly erpSync: CustomerErpSyncService,
    @Inject(PDPA_CLIENT) private readonly pdpa: PdpaClient,
    private readonly kycProducts: KycProductRuleRepository,
    private readonly opportunities: OpportunityRepository,
    private readonly quotations: QuotationRepository,
    private readonly configs: CrmConfigRepository,
    private readonly approval: CustomerApprovalService,
    private readonly contracts: CustomerContractRepository,
    private readonly workOrders: ServiceWorkOrderRepository,
  ) {}

  private readonly logger = new Logger(CustomersService.name);

  // --- register (CM-01/08) -------------------------------------------------

  async list(actor: Principal, query: ListCustomersQueryDto) {
    const { skip, take } = toSkipTake(query);
    const where = this.scopedWhere(actor, query);

    // Most sortable columns repeat (status, branch 00000), and Postgres orders
    // ties however it likes — without a second key a row can show on two pages
    // and another on none.
    // Most customers have no branch name; left to Postgres they would lead a
    // descending sort, burying every row that has one.
    // Unsorted, the register reads in customer-code order: it is how people
    // look a customer up, and unlike `createdAt` it means something after an
    // import, where thousands of rows share one creation time.
    const sorted = toOrderBy(query.sort, SORTABLE) ?? {
      customerCode: 'asc' as const,
    };
    const primary: Prisma.CustomerOrderByWithRelationInput = sorted.branchName
      ? { branchName: { sort: sorted.branchName, nulls: 'last' } }
      : sorted;

    const [rows, total] = await Promise.all([
      this.customers.search(where, {
        skip,
        take,
        orderBy: [primary, { id: 'asc' }],
      }),
      this.customers.countWhere(where),
    ]);

    return paginated(rows as unknown[], query, total);
  }

  async findOne(id: string, actor: Principal) {
    const found = await this.customers.findDetail({
      id,
      AND: [visibleCustomersWhere(customerAccessSubject(actor))],
    });

    if (!found) {
      throw new AppError('NOT_FOUND', 'ไม่พบลูกค้าที่ระบุ');
    }

    return found;
  }

  /**
   * The list filter and the summary counts build here and nowhere else, so a
   * number on a card and the rows behind it cannot disagree (SCOPE-02 — the
   * C360-01 AC repeats it for this module).
   */
  private scopedWhere(
    actor: Principal,
    query: ListCustomersQueryDto,
  ): Prisma.CustomerWhereInput {
    const filters: Prisma.CustomerWhereInput = {};

    if (query.status) filters.status = query.status;
    if (query.view === 'mine') filters.accountOwnerUserId = actor.userId;
    if (query.account_owner_user_id) {
      filters.accountOwnerUserId = query.account_owner_user_id;
    }
    if (query.segment_value_id) {
      filters.segments = { some: { valueId: query.segment_value_id } };
    }
    if (query.search) {
      const q = query.search.trim();
      filters.OR = [
        { nameTh: { contains: q, mode: 'insensitive' } },
        { nameEn: { contains: q, mode: 'insensitive' } },
        { customerCode: { contains: q, mode: 'insensitive' } },
        // CM-08 — a partial match on a masked field is a way to read it one
        // digit at a time. Without the permission only the whole number
        // matches, which is no more than check-duplicate already answers.
        taxIdHidden(actor) ? { taxId: q } : { taxId: { contains: q } },
        { contacts: { some: { active: true, OR: contactMatch(q) } } },
        { locations: { some: { active: true, OR: locationMatch(q) } } },
      ];
    }

    // ค้นหาเพิ่มเติม — every field given narrows the list (AND). Kept inside
    // `filters`, so the summary counts built from it stay in step.
    const fields: Prisma.CustomerWhereInput[] = [];
    const text = (value?: string) => value?.trim() || undefined;
    const code = text(query.customer_code);
    const name = text(query.name);
    const branchCode = text(query.branch_code);
    const branchName = text(query.branch_name);
    const taxId = text(query.tax_id);
    const externalCode = text(query.external_code);

    if (code) {
      fields.push({ customerCode: { contains: code, mode: 'insensitive' } });
    }
    if (name) {
      fields.push({
        OR: [
          { nameTh: { contains: name, mode: 'insensitive' } },
          { nameEn: { contains: name, mode: 'insensitive' } },
        ],
      });
    }
    if (branchCode) fields.push({ branchCode: { contains: branchCode } });
    if (branchName) {
      fields.push({
        branchName: { contains: branchName, mode: 'insensitive' },
      });
    }
    if (taxId) {
      // CM-08 — the same rule as `search`: no partial match on a masked field.
      fields.push(
        taxIdHidden(actor) ? { taxId } : { taxId: { contains: taxId } },
      );
    }
    if (externalCode) {
      fields.push({
        externalCodes: {
          some: {
            externalCode: { contains: externalCode, mode: 'insensitive' },
          },
        },
      });
    }
    if (query.head_office_id) {
      fields.push({
        OR: [
          { id: query.head_office_id },
          { headOfficeId: query.head_office_id },
        ],
      });
    }
    if (query.has_branches === 'true') {
      fields.push({ branchCustomers: { some: {} } });
    }
    if (fields.length) filters.AND = fields;

    // AND rather than spread: the scope where carries its own OR, and merging
    // two ORs by spread silently drops one of them.
    return {
      AND: [visibleCustomersWhere(customerAccessSubject(actor)), filters],
    };
  }

  /**
   * C360-01 — the 360° header card. The numbers and the tabs behind them are
   * counted through the same filters as the tabs' own queries (SCOPE-02), so
   * a card can never disagree with the rows under it. The requests block is
   * `null` for a viewer without `request.read` — the frontend hides the card
   * instead of showing a number that would 403 on click (C360-04). The same
   * holds per section: โอกาสการขาย needs `crm.sales.read` and ยอดค้างชำระ needs
   * `crm.customer.financial.read`, each gated before its query runs.
   */
  /**
   * CD-68 — every request about this customer the viewer may open: raised on
   * the customer itself, or on one of its deals or quotations (a contract
   * request from CD-81/CD-79, a discount from a quotation). Newest first,
   * with what the 360° tabs need to split them into contracts and cases.
   *
   * 404 for a customer out of reach (SCOPE-03); 403 without `request.read` —
   * the page does not ask then (C360-04).
   */
  async requestsOf(id: string, actor: Principal) {
    const customer = await this.findOne(id, actor);
    if (!hasPermission(actor, 'request.read')) {
      throw new AppError('FORBIDDEN', 'ไม่มีสิทธิ์ดูคำขอ');
    }
    const jobs = await this.workOrderRequestIds(customer);
    const [rows, config] = await Promise.all([
      this.requests.findMany({
        where: {
          AND: [
            visibleRequestsWhere(accessSubject(actor)),
            await this.customerRequestsWhere(customer, jobs),
          ],
        },
        orderBy: { createdAt: 'desc' },
        take: 200,
        select: {
          id: true,
          requestNo: true,
          typeCode: true,
          status: true,
          severity: true,
          refType: true,
          refId: true,
          dueAt: true,
          createdAt: true,
          requestType: { select: { name: true } },
          receiver: { select: { id: true, displayName: true } },
          assignee: { select: { id: true, displayName: true } },
          slaClock: {
            select: {
              state: true,
              dueAt: true,
              breachedAt: true,
              responseDueAt: true,
              respondedAt: true,
              responseBreachedAt: true,
            },
          },
        },
      }) as Promise<{ id: string; severity: string | null }[]>,
      this.configs.findFirst({
        where: { companyId: actor.activeCompanyId },
        select: { contractRequestTypeCode: true },
      }) as Promise<{ contractRequestTypeCode: string | null } | null>,
    ]);
    const jobSet = new Set(jobs);
    return {
      contractRequestTypeCode: config?.contractRequestTypeCode ?? null,
      // a case: raised with a severity (CD-67), or a service work order —
      // one made from a request already raised carries no severity
      rows: rows.map((row) => ({
        ...row,
        isCase: Boolean(row.severity) || jobSet.has(row.id),
      })),
    };
  }

  /** The requests that are this customer's service work orders (CD-239). */
  private async workOrderRequestIds(customer: {
    id: string;
    companyId: string;
  }): Promise<string[]> {
    const rows = (await this.workOrders.findMany({
      where: { companyId: customer.companyId, customerId: customer.id },
      select: { requestId: true },
    })) as { requestId: string }[];
    return rows.map((row) => row.requestId);
  }

  /**
   * What "about this customer" means for a request: its ref names the
   * customer (by id, or by code within its company — a service work order
   * sends the code), one of its service work orders, one of its deals (by
   * code or id — screens send the code), one of its quotations, or one of its contracts (CD-67 — a case raised
   * against a contract, by number or id). Request visibility is applied by
   * the caller.
   */
  private async customerRequestsWhere(
    customer: { id: string; customerCode: string; companyId: string },
    jobs: string[],
  ): Promise<Prisma.RequestWhereInput> {
    const { id } = customer;
    const [deals, quotes, contracts] = await Promise.all([
      this.opportunities.findMany({
        where: { customerId: id },
        select: { id: true, opportunityCode: true },
      }) as Promise<{ id: string; opportunityCode: string }[]>,
      this.quotations.findMany({
        where: {
          OR: [{ customerId: id }, { opportunity: { customerId: id } }],
        },
        select: { id: true },
      }) as Promise<{ id: string }[]>,
      this.contracts.findMany({
        where: { customerId: id },
        select: { id: true, contractNo: true },
      }) as Promise<{ id: string; contractNo: string }[]>,
    ]);
    return {
      OR: [
        { refType: 'customer', refId: id },
        {
          refType: 'customer',
          refId: customer.customerCode,
          companyId: customer.companyId,
        },
        // a service work order for this customer, whatever its request names
        ...(jobs.length ? [{ id: { in: jobs } }] : []),
        ...(contracts.length
          ? [
              {
                refType: 'contract',
                refId: {
                  in: contracts.flatMap((row) => [row.contractNo, row.id]),
                },
              },
            ]
          : []),
        ...(deals.length
          ? [
              {
                refType: 'opportunity',
                refId: {
                  in: deals.flatMap((deal) => [deal.opportunityCode, deal.id]),
                },
              },
            ]
          : []),
        ...(quotes.length
          ? [
              {
                refType: 'quotation',
                refId: { in: quotes.map((quote) => quote.id) },
              },
            ]
          : []),
      ],
    };
  }

  async summaryOf(id: string, actor: Principal) {
    const customer = await this.findOne(id, actor);

    // CD-68 — the same "about this customer" as the requests tab, so the
    // card and the rows under it cannot disagree.
    // each card follows its tab (2 ธ.ค. 2569): no tab, no number
    const sees = (tab: CustomerTabPermission) => hasPermission(actor, tab);
    const seesRequests = hasPermission(actor, 'request.read');
    const seesRequestCard = seesRequests && sees('c360.requests.read');
    const seesCaseCard = seesRequests && sees('c360.cases.read');
    const jobs = seesRequests ? await this.workOrderRequestIds(customer) : [];
    const requestWhere = seesRequests
      ? {
          AND: [
            visibleRequestsWhere(accessSubject(actor)),
            await this.customerRequestsWhere(customer, jobs),
          ],
        }
      : {};
    // the same "case" as the cases tab: a severity, or a service work order
    const caseWhere = {
      AND: [
        requestWhere,
        {
          OR: [
            { severity: { not: null } },
            ...(jobs.length ? [{ id: { in: jobs } }] : []),
          ],
        },
      ],
    };
    const stillOpen = {
      status: { notIn: ['completed', 'closed', 'cancelled', 'rejected'] },
    };

    const seesFinancials =
      hasPermission(actor, 'crm.customer.financial.read') &&
      sees('c360.financials.read');

    const salesWhere =
      hasPermission(actor, 'crm.deal.read') && sees('c360.deals.read')
      ? ({
          AND: [
            visibleSalesWhere(salesAccessSubject(actor)),
            { customerId: id },
          ],
        } as never)
      : null;

    const [
      contacts,
      locations,
      branchCustomers,
      requestTotal,
      requestOpen,
      caseTotal,
      caseOpen,
      erpCode,
      opportunityOpenCount,
      opportunityOpenSum,
    ] = await Promise.all([
      sees('c360.contacts.read')
        ? this.contacts.count({ where: { customerId: id, active: true } })
        : Promise.resolve(null),
      sees('c360.locations.read')
        ? this.locations.count({ where: { customerId: id, active: true } })
        : Promise.resolve(null),
      sees('c360.branches.read')
        ? this.customers.countWhere({
            headOfficeId: id,
            mergedIntoCustomerId: null,
          })
        : Promise.resolve(null),
      seesRequestCard
        ? this.requests.count({ where: requestWhere })
        : Promise.resolve(null),
      seesRequestCard
        ? this.requests.count({
            where: { AND: [requestWhere, stillOpen] } as never,
          })
        : Promise.resolve(null),
      seesCaseCard
        ? this.requests.count({ where: caseWhere })
        : Promise.resolve(null),
      seesCaseCard
        ? this.requests.count({
            where: { AND: [caseWhere, stillOpen] } as never,
          })
        : Promise.resolve(null),
      // C360-02/C360-04 — ยอดค้างชำระเป็น permission แยกจาก crm.customer.read
      // (PO ยืนยัน 8 ก.ย.): ไม่มีสิทธิ์ = ไม่อ่าน cache เลย และไม่มี field
      // ให้เห็นใน payload ไม่ใช่ซ่อนแค่ฝั่งหน้าจอ
      seesFinancials
        ? (this.externalCodes.findFirst({
            where: { customerId: id, system: ERP_SYSTEM },
            select: { payload: true },
          }) as Promise<{ payload: unknown } | null>)
        : Promise.resolve(null),
      salesWhere
        ? this.opportunities.count({
            where: {
              AND: [
                salesWhere,
                { stage: { in: ['qualifying', 'proposing', 'negotiating'] } },
              ],
            } as never,
          })
        : Promise.resolve(null),
      salesWhere
        ? this.opportunities.sumAmount({
            AND: [
              salesWhere,
              { stage: { in: ['qualifying', 'proposing', 'negotiating'] } },
            ],
          } as never)
        : Promise.resolve(null),
    ]);

    // C360-02 — ยอดค้างชำระอ่านจาก cache ที่รอบ sync รายชั่วโมงเติมไว้ (CM-06);
    // ไม่มี = ยังไม่เคย sync สำเร็จ และการ์ดฝั่งหน้าจอบอกตรง ๆ ว่ารอ.
    const payload =
      erpCode?.payload && typeof erpCode.payload === 'object'
        ? (erpCode.payload as { receivables?: unknown })
        : null;

    return {
      contacts,
      locations,
      branchCustomers,
      // C360-01 — โอกาสการขายนับผ่าน visibleSalesWhere เดียวกับแท็บ (SCOPE-02);
      // null = viewer ไม่มีแท็บโอกาสการขาย (c360.deals.read + crm.deal.read) → การ์ดถูกซ่อน (C360-04).
      opportunities:
        opportunityOpenCount === null
          ? null
          : {
              open: opportunityOpenCount,
              openAmount: opportunityOpenSum ?? 0,
            },
      requests:
        requestTotal === null
          ? null
          : { total: requestTotal, open: requestOpen },
      // null with the requests card: the same `request.read` (C360-04)
      cases: caseTotal === null ? null : { total: caseTotal, open: caseOpen },
      // ERP_MODE=mock → ตัวเลขใน cache เป็นของปลอม: ตอบ null ให้การ์ดบอกว่ารอ SAP
      // (ไม่มี crm.customer.financial.read ก็ null ด้วย — ไม่เคยอ่าน cache ข้างบน)
      financials: (this.erpSync.receivablesLive
        ? (payload?.receivables ?? null)
        : null) as {
        outstanding: number;
        invoiceCount: number;
        asOf: string;
      } | null,
    };
  }

  /**
   * CM-05 — consent badges for the contacts tab, read LIVE from the central
   * PDPA service every time (the spec forbids copying consent into the
   * contact table). The PDPA service being down degrades to `unknown` per
   * channel — a badge that says "ตรวจไม่ได้" instead of a broken tab.
   */
  async contactConsents(
    customerId: string,
    actor: Principal,
  ): Promise<ContactConsentStatus[]> {
    const found = await this.findOne(customerId, actor);

    const contacts = (
      found as unknown as {
        contacts: { id: string; email: string | null; phone: string | null }[];
      }
    ).contacts;

    if (!contacts.length) return [];

    const queries = contacts.map((contact) => ({
      contactId: contact.id,
      email: contact.email,
      phone: contact.phone,
    }));

    try {
      return await this.pdpa.lookupConsents(queries);
    } catch (error) {
      this.logger.warn(
        `pdpa lookup degraded to unknown: ${error instanceof Error ? error.message : String(error)}`,
      );
      return queries.map((query) => ({
        contactId: query.contactId,
        email: query.email ? ('unknown' as const) : null,
        phone: query.phone ? ('unknown' as const) : null,
        doNotCall: false,
      }));
    }
  }

  /** CM-04 ชุดงาน B — เฉพาะ rule ที่ active สำหรับผู้ใช้ทั่วไป/โมดูลอื่น. */
  async listKycProducts(actor: Principal) {
    return this.kycProducts.findMany({
      where: { companyId: actor.activeCompanyId, active: true },
      select: { id: true, productCode: true, name: true },
      orderBy: { productCode: 'asc' },
    });
  }

  // --- create (CM-01/02/03) ------------------------------------------------

  async create(dto: CreateCustomerDto, actor: Principal) {
    this.assertTaxId(dto.tax_id);

    const owner = await this.resolveAccountOwner(
      dto.account_owner_user_id,
      actor,
    );
    const segmentValueIds = await this.assertSegmentValues(
      dto.segment_value_ids,
      actor.activeCompanyId,
    );

    // ออกเลขนอก transaction และหลังตรวจทุกอย่างผ่าน — docs/architecture/run-number.md
    const customerCode = await this.runNumbers.issueUnused(
      { companyId: actor.activeCompanyId, docType: 'CUSTOMER' },
      (code) => this.customers.codeTaken(code),
    );

    // CD-62 — a new customer of a type the company approves first starts
    // pending: no SAP until its approval request is approved.
    const approvalType = await this.approval.typeFor(
      actor.activeCompanyId,
      dto.type,
    );

    const created = await this.transactions.execute(async (prisma) => {
      const overridden = await this.guardDuplicates(
        {
          nameTh: dto.name_th,
          nameEn: dto.name_en,
          taxId: dto.tax_id,
          branchCode: dto.branch_code,
        },
        actor,
        { confirm: dto.confirm_duplicate, reason: dto.override_reason },
        prisma,
      );

      // Redesign #2 (8 ก.ย. 2569): a second row with the same tax id IS a
      // branch — link it to the head office automatically, never block it.
      const headOffice = dto.tax_id
        ? await this.dedup.headOfficeOf(
            dto.tax_id,
            actor.activeCompanyId,
            prisma,
          )
        : null;

      const status: CustomerStatus = dto.status ?? 'active';

      const row = await this.customers.create(
        {
          data: {
            customerCode,
            companyId: actor.activeCompanyId,
            type: dto.type,
            nameTh: dto.name_th,
            nameEn: dto.name_en ?? null,
            normalizedName: normalizeCustomerName(dto.name_th),
            taxId: dto.tax_id ?? null,
            branchCode: dto.branch_code ?? '00000',
            branchName: dto.branch_name ?? null,
            headOfficeId: headOffice?.id ?? null,
            status,
            approvalStatus: approvalType ? 'pending' : 'approved',
            accountOwnerUserId: owner.id,
            ownerOrgUnitId: owner.orgUnitId,
            dedupOverrideReason: overridden.length
              ? (dto.override_reason ?? null)
              : null,
            createdBy: actor.userId,
            locations: {
              create: (dto.locations ?? []).map((l) =>
                locationData(l, actor.userId),
              ),
            },
            contacts: {
              create: (dto.contacts ?? []).map((c) =>
                contactData(c, actor.userId),
              ),
            },
            segments: {
              create: segmentValueIds.map((valueId) => ({
                valueId,
                assignedBy: actor.userId,
              })),
            },
          },
        },
        { prisma },
      );

      await this.audit.record(
        {
          eventType: 'crm.customer.created',
          companyId: actor.activeCompanyId,
          ...auditActor(actor),
          resourceType: 'customer',
          resourceId: row.id,
          after: {
            customerCode,
            nameTh: row.nameTh,
            taxId: row.taxId,
            status: row.status,
          },
        },
        { prisma },
      );

      if (overridden.length) {
        // CM-03 AC: confirming past the warning is itself an audited event,
        // carrying the reason and exactly which customers were flagged.
        await this.audit.record(
          {
            eventType: 'crm.customer.dedup_overridden',
            companyId: actor.activeCompanyId,
            ...auditActor(actor),
            resourceType: 'customer',
            resourceId: row.id,
            after: {
              reason: dto.override_reason,
              similar: overridden.map((s) => ({
                id: s.id,
                customerCode: s.customerCode,
                similarity: s.similarity,
              })),
            },
          },
          { prisma },
        );
      }

      await this.timeline.publish(
        {
          companyId: actor.activeCompanyId,
          customerId: row.id,
          refType: 'customer',
          refId: row.id,
          eventType: 'customer.created',
          summary: `สร้างลูกค้า ${customerCode} · ${row.nameTh}`,
          actorId: auditActor(actor).actorId,
          actorName: actor.displayName,
        },
        { prisma },
      );

      return row;
    });

    // CM-06: SAP is called AFTER the commit — a slow upstream cannot hold a
    // database transaction open, and a down one becomes a queue row.
    if (approvalType) {
      await this.approval.raiseFor(
        {
          id: created.id,
          companyId: created.companyId,
          customerCode: created.customerCode,
          nameTh: created.nameTh,
          taxId: created.taxId,
          type: created.type,
        },
        approvalType,
        actor,
      );
    } else if (created.status === 'active') {
      this.erpSync.kickCustomer(created.id);
    }

    return this.findOne(created.id, actor);
  }

  // --- update (CM-01 field history) ----------------------------------------

  async update(id: string, dto: UpdateCustomerDto, actor: Principal) {
    const found = await this.requireEditable(id, actor);
    this.assertTaxId(dto.tax_id);

    const next: Partial<Record<TrackedField, unknown>> = {
      type: dto.type,
      nameTh: dto.name_th,
      nameEn: dto.name_en,
      taxId: dto.tax_id,
      branchCode: dto.branch_code,
      branchName: dto.branch_name,
      accountOwnerUserId: dto.account_owner_user_id,
    };

    const changed = TRACKED_FIELDS.filter(
      (field) =>
        next[field] !== undefined && next[field] !== (found as never)[field],
    );

    if (!changed.length) return this.findOne(id, actor);

    const owner = changed.includes('accountOwnerUserId')
      ? await this.resolveAccountOwner(dto.account_owner_user_id, actor)
      : null;

    const identityChanged = (
      ['nameTh', 'nameEn', 'taxId', 'branchCode'] as const
    ).some((field) => changed.includes(field));

    await this.transactions.execute(async (prisma) => {
      if (identityChanged) {
        await this.guardDuplicates(
          {
            nameTh: dto.name_th ?? found.nameTh,
            nameEn: dto.name_en ?? found.nameEn,
            taxId: dto.tax_id ?? found.taxId,
            branchCode: dto.branch_code ?? found.branchCode,
            excludeCustomerId: id,
          },
          actor,
          { confirm: dto.confirm_duplicate, reason: dto.override_reason },
          prisma,
        );
      }

      const data: Prisma.CustomerUncheckedUpdateInput = {
        updatedBy: actor.userId,
      };
      for (const field of changed) data[field] = next[field] as never;
      if (changed.includes('nameTh')) {
        data.normalizedName = normalizeCustomerName(dto.name_th!);
      }
      if (owner) {
        data.accountOwnerUserId = owner.id;
        data.ownerOrgUnitId = owner.orgUnitId;
      }

      // A tax-id change moves the row between เครือ — recompute the head link
      // the same way create does (null when it is now the only row).
      if (changed.includes('taxId')) {
        const head = dto.tax_id
          ? await this.dedup.headOfficeOf(
              dto.tax_id,
              actor.activeCompanyId,
              prisma,
              { excludeCustomerId: id },
            )
          : null;
        data.headOfficeId = head?.id ?? null;
      }

      await this.customers.update({ where: { id }, data }, { prisma });

      // CM-01 AC: แก้ field ใดเก็บประวัติ ใคร–เมื่อไร–ค่าก่อน/หลัง — one row
      // per field, in the same transaction as the change itself.
      await this.fieldChanges.createMany(
        changed.map((field) => ({
          customerId: id,
          field,
          before: (found as never)[field] ?? null,
          after: (next[field] as Prisma.InputJsonValue) ?? null,
          changedBy: actor.userId,
        })),
        { prisma },
      );

      await this.audit.record(
        {
          eventType: 'crm.customer.updated',
          companyId: actor.activeCompanyId,
          ...auditActor(actor),
          resourceType: 'customer',
          resourceId: id,
          before: pick(found, changed),
          after: pick(next, changed),
        },
        { prisma },
      );
    });

    this.erpSync.kickCustomer(id);

    return this.findOne(id, actor);
  }

  // --- lifecycle (CM-04) ---------------------------------------------------

  async activate(id: string, actor: Principal) {
    return this.changeStatus(id, 'active', actor, {
      clear: {
        suspendReason: null,
        deactivatedAt: null,
        deactivateReason: null,
      },
    });
  }

  async suspend(id: string, reason: string, actor: Principal) {
    return this.changeStatus(id, 'suspended', actor, {
      set: { suspendReason: reason },
      reason,
    });
  }

  /** ปิดใช้งาน — เหตุผลบังคับ ข้อมูลไม่หาย ไม่มี DELETE (spec rule #4). */
  async deactivate(id: string, reason: string, actor: Principal) {
    return this.changeStatus(id, 'inactive', actor, {
      set: { deactivateReason: reason, deactivatedAt: new Date() },
      reason,
    });
  }

  private async changeStatus(
    id: string,
    to: CustomerStatus,
    actor: Principal,
    options: {
      set?: Prisma.CustomerUncheckedUpdateInput;
      clear?: Prisma.CustomerUncheckedUpdateInput;
      reason?: string;
    },
  ) {
    const found = await this.requireEditable(id, actor);

    // CM-04 AC: transitions outside the table are impossible through every
    // channel — this is the only status-write path, and it always asserts.
    assertCustomerTransition(found.status, to);

    await this.transactions.execute(async (prisma) => {
      await this.customers.update(
        {
          where: { id },
          data: {
            status: to,
            updatedBy: actor.userId,
            ...options.clear,
            ...options.set,
          },
        },
        { prisma },
      );

      await this.fieldChanges.createMany(
        [
          {
            customerId: id,
            field: 'status',
            before: found.status,
            after: to,
            changedBy: actor.userId,
          },
        ],
        { prisma },
      );

      await this.audit.record(
        {
          eventType: 'crm.customer.status_changed',
          companyId: actor.activeCompanyId,
          ...auditActor(actor),
          resourceType: 'customer',
          resourceId: id,
          before: { status: found.status },
          after: { status: to, reason: options.reason },
        },
        { prisma },
      );

      await this.timeline.publish(
        {
          companyId: actor.activeCompanyId,
          customerId: id,
          refType: 'customer',
          refId: id,
          eventType: 'customer.status_changed',
          summary: options.reason
            ? `เปลี่ยนสถานะเป็น ${STATUS_LABEL[to]} — ${options.reason}`
            : `เปลี่ยนสถานะเป็น ${STATUS_LABEL[to]}`,
          actorId: auditActor(actor).actorId,
          actorName: actor.displayName,
        },
        { prisma },
      );
    });

    this.erpSync.kickCustomer(id);

    return this.findOne(id, actor);
  }

  // --- dedup (CM-03) -------------------------------------------------------

  /**
   * Matches are searched across the whole company on purpose — a duplicate
   * the caller cannot see is still a duplicate, and hiding it is how the same
   * company gets registered twice. What the caller gets back about those rows
   * is therefore limited: no tax ID without `crm.customer.sensitive.read`
   * (CM-08). The nested shape is why this is done here and not by the
   * interceptor, which only reaches one level of arrays.
   */
  async checkDuplicate(dto: CheckDuplicateDto, actor: Principal) {
    const result = await this.dedup.check(
      {
        nameTh: dto.name_th,
        nameEn: dto.name_en,
        taxId: dto.tax_id,
        branchCode: dto.branch_code,
        excludeCustomerId: dto.exclude_customer_id,
      },
      actor.activeCompanyId,
    );
    if (!taxIdHidden(actor)) return result;

    return {
      ...result,
      duplicate: result.duplicate && withoutTaxId(result.duplicate),
      headOffice: result.headOffice && withoutTaxId(result.headOffice),
      similar: result.similar.map(withoutTaxId),
    };
  }

  /**
   * The CM-03 gate before any identity write.
   *
   * Hard duplicate → 409, always. Similar names → 422 warning, unless the
   * caller confirmed past it — which requires `crm.customer.dedup.override`
   * (PO decision #4: a dedicated permission, not part of `manage`) and a
   * reason. The permission is only demanded when there is actually something
   * to override, so sending `confirm_duplicate` on a clean name costs nothing.
   */
  private async guardDuplicates(
    input: {
      nameTh: string;
      nameEn?: string | null;
      taxId?: string | null;
      branchCode?: string | null;
      excludeCustomerId?: string;
    },
    actor: Principal,
    override: { confirm?: boolean; reason?: string },
    prisma: TQueryClient,
  ): Promise<readonly SimilarCustomer[]> {
    const result = await this.dedup.check(input, actor.activeCompanyId, {
      prisma,
    });

    if (result.duplicate) {
      throw new AppError(
        'CRM_CUSTOMER_DUPLICATE',
        'เลขผู้เสียภาษีและรหัสสาขานี้มีลูกค้าอยู่แล้ว — เปิดใช้รายเดิมแทนการสร้างซ้ำ',
        [
          { field: 'tax_id', reason: result.duplicate.customerCode },
          { field: 'existing_customer_id', reason: result.duplicate.id },
        ],
      );
    }

    if (!result.similar.length) return [];

    if (!override.confirm) {
      throw new AppError(
        'CRM_CUSTOMER_SIMILAR',
        'พบลูกค้าชื่อคล้ายกัน — เลือกใช้รายเดิม หรือยืนยันสร้างใหม่พร้อมเหตุผล',
        result.similar.map((s) => ({
          field: 'similar_customer_id',
          reason: `${s.id}|${s.customerCode}|${s.nameTh}`,
        })),
      );
    }

    if (!hasPermission(actor, 'crm.customer.dedup.override')) {
      throw new AppError(
        'FORBIDDEN',
        'การยืนยันสร้างลูกค้าทั้งที่ระบบเตือนชื่อคล้าย ต้องได้รับสิทธิ์เฉพาะ',
      );
    }

    if (!override.reason?.trim()) {
      throw new AppError(
        'VALIDATION_FAILED',
        'ต้องระบุเหตุผลในการยืนยันสร้าง',
        [{ field: 'override_reason', reason: 'required' }],
      );
    }

    return result.similar;
  }

  // --- contacts (CM-05 CRUD; PDPA badge มาชุดงาน C) ------------------------

  async addContact(
    customerId: string,
    dto: CustomerContactDto,
    actor: Principal,
  ) {
    await this.requireEditable(customerId, actor);

    return this.transactions.execute(async (prisma) => {
      if (dto.is_primary) {
        await this.demoteOtherPrimaries('contact', customerId, prisma);
      }

      const row = await this.contacts.create(
        { data: { customerId, ...contactData(dto, actor.userId) } },
        { prisma },
      );

      await this.audit.record(
        {
          eventType: 'crm.customer.contact_added',
          companyId: actor.activeCompanyId,
          ...auditActor(actor),
          resourceType: 'customer',
          resourceId: customerId,
          after: { name: dto.name, role: dto.role },
        },
        { prisma },
      );

      return row;
    });
  }

  async updateContact(
    customerId: string,
    contactId: string,
    dto: CustomerContactDto,
    actor: Principal,
  ) {
    await this.requireEditable(customerId, actor);
    await this.requireChild(
      this.contacts,
      contactId,
      customerId,
      'ไม่พบผู้ติดต่อที่ระบุ',
    );

    return this.transactions.execute(async (prisma) => {
      if (dto.is_primary) {
        await this.demoteOtherPrimaries(
          'contact',
          customerId,
          prisma,
          contactId,
        );
      }

      return this.contacts.update(
        {
          where: { id: contactId },
          data: { ...contactData(dto, undefined, actor.userId) },
        },
        { prisma },
      );
    });
  }

  /** Soft delete — the row stays, like every other retirement here. */
  async removeContact(customerId: string, contactId: string, actor: Principal) {
    await this.requireEditable(customerId, actor);
    await this.requireChild(
      this.contacts,
      contactId,
      customerId,
      'ไม่พบผู้ติดต่อที่ระบุ',
    );

    await this.contacts.update({
      where: { id: contactId },
      data: { active: false, isPrimary: false, updatedBy: actor.userId },
    });
  }

  // --- locations (CM-01, redesign #2 — ที่อยู่/ไซต์ของลูกค้ารายนี้) --------

  async addLocation(
    customerId: string,
    dto: CustomerLocationDto,
    actor: Principal,
  ) {
    await this.requireEditable(customerId, actor);

    return this.transactions.execute(async (prisma) => {
      if (dto.is_primary) {
        await this.demoteOtherPrimaries('location', customerId, prisma);
      }

      return this.locations.create(
        { data: { customerId, ...locationData(dto, actor.userId) } },
        { prisma },
      );
    });
  }

  async updateLocation(
    customerId: string,
    locationId: string,
    dto: CustomerLocationDto,
    actor: Principal,
  ) {
    await this.requireEditable(customerId, actor);
    await this.requireChild(
      this.locations,
      locationId,
      customerId,
      'ไม่พบที่อยู่/ไซต์ที่ระบุ',
    );

    return this.transactions.execute(async (prisma) => {
      if (dto.is_primary) {
        await this.demoteOtherPrimaries(
          'location',
          customerId,
          prisma,
          locationId,
        );
      }

      return this.locations.update(
        {
          where: { id: locationId },
          data: { ...locationData(dto, undefined, actor.userId) },
        },
        { prisma },
      );
    });
  }

  async removeLocation(
    customerId: string,
    locationId: string,
    actor: Principal,
  ) {
    await this.requireEditable(customerId, actor);
    await this.requireChild(
      this.locations,
      locationId,
      customerId,
      'ไม่พบที่อยู่/ไซต์ที่ระบุ',
    );

    await this.locations.update({
      where: { id: locationId },
      data: { active: false, isPrimary: false, updatedBy: actor.userId },
    });
  }

  // --- segments (CM-07) ----------------------------------------------------

  async setSegments(customerId: string, dto: SetSegmentsDto, actor: Principal) {
    await this.requireEditable(customerId, actor);
    const valueIds = await this.assertSegmentValues(
      dto.segment_value_ids,
      actor.activeCompanyId,
    );

    const current = (await this.assignments.findMany({
      where: { customerId },
      select: { valueId: true },
    })) as { valueId: string }[];

    await this.transactions.execute(async (prisma) => {
      // Assignments are current-state configuration on the customer, replaced
      // wholesale; the audit entry keeps before/after so nothing is lost.
      await prisma.customerSegmentAssignment.deleteMany({
        where: { customerId },
      });
      if (valueIds.length) {
        await this.assignments.createMany(
          {
            data: valueIds.map((valueId) => ({
              customerId,
              valueId,
              assignedBy: actor.userId,
            })),
          },
          { prisma },
        );
      }

      await this.audit.record(
        {
          eventType: 'crm.customer.segments_changed',
          companyId: actor.activeCompanyId,
          ...auditActor(actor),
          resourceType: 'customer',
          resourceId: customerId,
          before: { valueIds: current.map((c) => c.valueId) },
          after: { valueIds },
        },
        { prisma },
      );
    });

    return this.findOne(customerId, actor);
  }

  // --- history / external codes / timeline ---------------------------------

  /**
   * CM-01 — the ประวัติการแก้ไข tab.
   *
   * `changedBy` is a plain id column (no FK, like every actor snapshot here),
   * so the display name is resolved at read time — one `IN` query for the
   * whole page, and a departed user's rows still show whatever the directory
   * last knew rather than breaking the join.
   */
  async history(customerId: string, actor: Principal) {
    await this.findOne(customerId, actor);

    const rows = (await this.fieldChanges.findMany({
      where: { customerId },
      orderBy: { changedAt: 'desc' },
      take: 200,
    })) as { changedBy: string | null; field: string }[];

    const actorIds = [
      ...new Set(rows.map((row) => row.changedBy).filter(Boolean)),
    ] as string[];

    const users = actorIds.length
      ? ((await this.members.findMany({
          where: { id: { in: actorIds } },
          select: { id: true, displayName: true },
        })) as { id: string; displayName: string }[])
      : [];

    const nameOf = new Map(users.map((user) => [user.id, user.displayName]));
    const hideTaxId = taxIdHidden(actor);

    return rows.map((row) => {
      const entry: Record<string, unknown> = {
        ...row,
        changedByName: row.changedBy
          ? (nameOf.get(row.changedBy) ?? row.changedBy)
          : null,
      };
      // CM-08 — that the tax ID changed, and when, stays visible; the values
      // do not. Deleted, not nulled, like the interceptor does.
      if (hideTaxId && entry.field === 'taxId') {
        delete entry.before;
        delete entry.after;
      }
      return entry;
    });
  }

  /** CM-02 — SAP BP number + 7 accounting systems. Admin surface. */
  async listExternalCodes(customerId: string, actor: Principal) {
    await this.findOne(customerId, actor);

    return this.externalCodes.findMany({
      where: { customerId },
      orderBy: { system: 'asc' },
    });
  }

  async upsertExternalCode(
    customerId: string,
    dto: UpsertExternalCodeDto,
    actor: Principal,
  ) {
    await this.findOne(customerId, actor);

    return this.transactions.execute(async (prisma) => {
      const row = await this.externalCodes.upsert(
        {
          where: {
            customerId_system: { customerId, system: dto.system },
          },
          create: {
            customerId,
            system: dto.system,
            externalCode: dto.external_code,
            payload: (dto.payload ?? undefined) as Prisma.InputJsonValue,
            createdBy: actor.userId,
          },
          update: {
            externalCode: dto.external_code,
            payload: (dto.payload ?? undefined) as Prisma.InputJsonValue,
            updatedBy: actor.userId,
          },
        },
        { prisma },
      );

      await this.audit.record(
        {
          eventType: 'crm.customer.external_code_set',
          companyId: actor.activeCompanyId,
          ...auditActor(actor),
          resourceType: 'customer',
          resourceId: customerId,
          after: { system: dto.system, externalCode: dto.external_code },
        },
        { prisma },
      );

      return row;
    });
  }

  /**
   * CM-07 — the active dimensions and values, for the form's pickers and the
   * register's filter. Readable by anyone who can read customers; the admin
   * surface (which also shows inactive rows and edits them) stays behind
   * `admin.crm.manage`.
   */
  async segmentOptions(actor: Principal) {
    return this.segmentValues.findMany({
      where: {
        active: true,
        dimension: { companyId: actor.activeCompanyId, active: true },
      },
      select: {
        id: true,
        code: true,
        nameTh: true,
        sortOrder: true,
        dimension: {
          select: { id: true, code: true, nameTh: true, sortOrder: true },
        },
      },
      orderBy: [{ dimension: { sortOrder: 'asc' } }, { sortOrder: 'asc' }],
    });
  }

  /** C360-03 — the feed, filtered to what this viewer may see. */
  async timelineOf(
    customerId: string,
    actor: Principal,
    query: TimelineQueryDto,
  ) {
    await this.findOne(customerId, actor);

    return this.timeline.list(customerId, actor, {
      from: query.from ? new Date(query.from) : undefined,
      to: query.to ? new Date(query.to) : undefined,
      eventType: query.type,
    });
  }

  // --- helpers -------------------------------------------------------------

  /** Visible AND not an alias — every write path starts here. */
  private async requireEditable(id: string, actor: Principal) {
    const found = await this.findOne(id, actor);

    if (found.mergedIntoCustomerId) {
      throw new AppError(
        'CRM_CUSTOMER_STATE_INVALID',
        'ลูกค้ารายนี้ถูกรวมเข้ากับรายอื่นแล้ว — แก้ไขที่รายหลักแทน',
        [{ field: 'merged_into', reason: found.mergedIntoCustomerId }],
      );
    }

    return found;
  }

  private async requireChild(
    repo: CustomerContactRepository | CustomerLocationRepository,
    childId: string,
    customerId: string,
    message: string,
  ) {
    const child = (await repo.findFirst({
      where: { id: childId, customerId, active: true },
      select: { id: true },
    })) as { id: string } | null;

    if (!child) throw new AppError('NOT_FOUND', message);
  }

  /** ผู้ติดต่อหลัก/ที่อยู่หลัก has exactly one holder. */
  private async demoteOtherPrimaries(
    kind: 'contact' | 'location',
    customerId: string,
    prisma: TQueryClient,
    exceptId?: string,
  ) {
    const where = {
      customerId,
      isPrimary: true,
      ...(exceptId ? { id: { not: exceptId } } : {}),
    };

    if (kind === 'contact') {
      await prisma.customerContact.updateMany({
        where,
        data: { isPrimary: false },
      });
    } else {
      await prisma.customerLocation.updateMany({
        where,
        data: { isPrimary: false },
      });
    }
  }

  private assertTaxId(taxId: string | undefined | null): void {
    if (taxId && !isValidThaiTaxId(taxId)) {
      throw new AppError(
        'VALIDATION_FAILED',
        'เลขผู้เสียภาษีไม่ถูกต้อง (checksum ไม่ผ่าน)',
        [{ field: 'tax_id', reason: 'checksum' }],
      );
    }
  }

  /**
   * The account owner must be an active member of the active company; their
   * current group is snapshotted onto the customer (`ownerOrgUnitId`) so team
   * visibility reflects where the book sat when it was assigned.
   */
  private async resolveAccountOwner(
    ownerUserId: string | undefined,
    actor: Principal,
  ): Promise<{ id: string; orgUnitId: string | null }> {
    const id = ownerUserId ?? actor.userId;

    if (id === actor.userId) {
      return { id: actor.userId, orgUnitId: actor.orgUnitId };
    }

    const owner = (await this.members.findFirst({
      where: {
        id,
        status: 'ACTIVE',
        companies: { some: { companyId: actor.activeCompanyId } },
      },
      // the owner's unit in THIS company, not another company's
      select: {
        id: true,
        companies: {
          where: { companyId: actor.activeCompanyId },
          select: { orgUnitId: true },
        },
      },
    })) as { id: string; companies: { orgUnitId: string | null }[] } | null;

    if (!owner) {
      throw new AppError('VALIDATION_FAILED', 'ไม่พบผู้รับผิดชอบบัญชีที่ระบุ', [
        { field: 'account_owner_user_id', reason: id },
      ]);
    }

    return { id: owner.id, orgUnitId: owner.companies[0]?.orgUnitId ?? null };
  }

  /** Values must exist, be active, and belong to this company (SCOPE-03). */
  private async assertSegmentValues(
    valueIds: string[] | undefined,
    companyId: string,
  ): Promise<string[]> {
    const ids = [...new Set(valueIds ?? [])];
    if (!ids.length) return [];

    const rows = (await this.segmentValues.findMany({
      where: {
        id: { in: ids },
        active: true,
        dimension: { companyId, active: true },
      },
      select: { id: true },
    })) as { id: string }[];

    const foundIds = new Set(rows.map((r) => r.id));
    const missing = ids.filter((id) => !foundIds.has(id));

    if (missing.length) {
      throw new AppError('VALIDATION_FAILED', 'กลุ่มลูกค้าที่เลือกไม่ถูกต้อง', [
        ...missing.map((id) => ({ field: 'segment_value_ids', reason: id })),
      ]);
    }

    return ids;
  }
}

const STATUS_LABEL: Record<CustomerStatus, string> = {
  draft: 'ร่าง',
  active: 'ใช้งาน',
  suspended: 'พักใช้งาน',
  inactive: 'ปิดใช้งาน',
};

function locationData(
  dto: CustomerLocationDto,
  createdBy?: string,
  updatedBy?: string,
) {
  return {
    name: dto.name ?? null,
    line1: dto.line1,
    line2: dto.line2 ?? null,
    subDistrict: dto.sub_district ?? null,
    district: dto.district ?? null,
    province: dto.province ?? null,
    postalCode: dto.postal_code ?? null,
    country: dto.country ?? 'TH',
    isBilling: dto.is_billing ?? false,
    isSite: dto.is_site ?? true,
    isPrimary: dto.is_primary ?? false,
    ...(createdBy ? { createdBy } : {}),
    ...(updatedBy ? { updatedBy } : {}),
  };
}

function contactData(
  dto: CustomerContactDto,
  createdBy?: string,
  updatedBy?: string,
) {
  return {
    name: dto.name,
    role: dto.role ?? ('other' as const),
    position: dto.position ?? null,
    phone: dto.phone ?? null,
    email: dto.email ?? null,
    lineId: dto.line_id ?? null,
    note: dto.note ?? null,
    isPrimary: dto.is_primary ?? false,
    ...(createdBy ? { createdBy } : {}),
    ...(updatedBy ? { updatedBy } : {}),
  };
}

function pick(
  source: Record<string, unknown> | object,
  fields: readonly string[],
): Prisma.InputJsonValue {
  const out: Record<string, unknown> = {};
  for (const field of fields) {
    out[field] = (source as Record<string, unknown>)[field] ?? null;
  }
  return out as Prisma.InputJsonValue;
}

/**
 * CM-08 — the rule `SensitiveFieldInterceptor` applies to `customer.taxId`,
 * for the responses whose shape it cannot reach. A field no rule declares is
 * not sensitive, so an environment without the rule masks nothing.
 */
/** ผู้ติดต่อที่ตรงคำค้น — ชื่อ อีเมล LINE id หรือเบอร์ (ทั้งแบบที่พิมพ์มาและแบบตัวเลขล้วน). */
function contactMatch(q: string): Prisma.CustomerContactWhereInput[] {
  const text = { contains: q, mode: 'insensitive' as const };
  const match: Prisma.CustomerContactWhereInput[] = [
    { name: text },
    { email: text },
    { lineId: text },
    { phone: { contains: q } },
  ];
  // `+66 90-191-1919` → `0901911919`, the way phones are typed in on screen.
  // shortcut: a phone stored with dashes won't match the digits-only form; normalise on save if such rows appear.
  const digits = q.replace(/\D/g, '').replace(/^66(?=\d{8,9}$)/, '0');
  if (digits.length >= 6 && digits !== q) {
    match.push({ phone: { contains: digits } });
  }
  return match;
}

function locationMatch(q: string): Prisma.CustomerLocationWhereInput[] {
  const text = { contains: q, mode: 'insensitive' as const };
  return [
    { line1: text },
    { line2: text },
    { subDistrict: text },
    { district: text },
    { province: text },
    { postalCode: { contains: q } },
  ];
}

function taxIdHidden(actor: Principal): boolean {
  return (
    actor.sensitiveFieldsAll.includes(CUSTOMER_TAX_ID) &&
    !actor.sensitiveFieldsVisible.includes(CUSTOMER_TAX_ID)
  );
}

function withoutTaxId<T extends { taxId?: unknown }>(row: T): Omit<T, 'taxId'> {
  const { taxId: _taxId, ...rest } = row;
  return rest;
}
