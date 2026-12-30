import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import {
  AppError,
  customerAccessSubject,
  hasPermission,
  Principal,
  visibleCustomersWhere,
} from '@request-management/share';
import { CustomerRepository } from '../crm/customer.repository';
import { ServiceAssetRepository } from '../support/support.repositories';
import { CallLogReader } from './call-log-reader.service';
import {
  CallLogRepository,
  TicketRepository,
  TicketWorkTypeRepository,
} from './coordination.repositories';
import { ofCustomer } from './filters';
import { TicketAccessService } from './ticket-access.service';
import { CLOSED_STATUSES, TICKET_STATUSES } from './ticket-rules';

const RECENT = 5;
const CALL_LOG_STATUSES = ['new', 'closed', 'cancelled'] as const;

const TICKET = {
  id: true,
  ticketNo: true,
  subject: true,
  status: true,
  assignee: { select: { displayName: true } },
  customer: { select: { id: true, branchName: true, nameTh: true } },
  // การเตือนของระบบไม่ใช่ความคืบหน้า
  events: {
    where: { type: { not: 'reminded' } },
    orderBy: { seq: 'desc' },
    take: 1,
    select: { createdAt: true },
  },
} satisfies Prisma.TicketSelect;

const CALL_LOG = {
  id: true,
  callLogNo: true,
  subject: true,
  status: true,
  contactedAt: true,
  channel: { select: { name: true } },
  customer: { select: { id: true, branchName: true, nameTh: true } },
} satisfies Prisma.CallLogSelect;

interface ServiceRow {
  name: string;
  /** `null` = ผู้ดูไม่มีสิทธิ์ดูทะเบียนอุปกรณ์. */
  inUse: number | null;
  openTickets: number;
  tickets: number;
  lastOpenedAt: Date | null;
}

/** แท็บ "การประสานงาน" ในหน้าลูกค้า. ทุกตัวเลขนับเฉพาะใบที่ผู้ดูเห็นได้. */
@Injectable()
export class CustomerCoordinationService {
  constructor(
    private readonly customers: CustomerRepository,
    private readonly assets: ServiceAssetRepository,
    private readonly tickets: TicketRepository,
    private readonly callLogs: CallLogRepository,
    private readonly workTypes: TicketWorkTypeRepository,
    private readonly callLogReader: CallLogReader,
    private readonly ticketAccess: TicketAccessService,
  ) {}

  async summary(actor: Principal, id: string, withBranches: boolean) {
    const visible = visibleCustomersWhere(customerAccessSubject(actor));
    const found = await this.customers.findFirst({
      where: { id, AND: [visible] },
      select: { id: true },
    });
    if (!found) throw new AppError('NOT_FOUND', 'ไม่พบลูกค้าที่ระบุ');

    const branchIds = hasPermission(actor, 'c360.branches.read')
      ? (
          (await this.customers.findMany({
            where: {
              headOfficeId: id,
              mergedIntoCustomerId: null,
              AND: [visible],
            },
            select: { id: true },
          })) as unknown as { id: string }[]
        ).map((row) => row.id)
      : [];
    const branches = withBranches && branchIds.length > 0;
    const mine = ofCustomer(id, branches);
    const [tickets, callLogs, services] = await Promise.all([
      this.ticketsOf(actor, id, mine),
      this.callLogsOf(actor, id, mine),
      this.servicesOf(actor, [id, ...(branches ? branchIds : [])], mine),
    ]);
    return { branchCount: branchIds.length, tickets, callLogs, services };
  }

  /** `null` = ผู้ดูไม่มีสิทธิ์เข้าเมนู Ticket. */
  private async ticketsOf(
    actor: Principal,
    id: string,
    mine: Prisma.TicketWhereInput,
  ) {
    if (!hasPermission(actor, 'ticket.read')) return null;
    const where = await this.ticketsSeen(actor, mine);
    const [counts, rows] = await Promise.all([
      this.countEach(TICKET_STATUSES, (status) =>
        this.tickets.count({ where: { ...where, status } }),
      ),
      this.tickets.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        take: RECENT,
        select: TICKET,
      }) as unknown as Promise<
        Prisma.TicketGetPayload<{ select: typeof TICKET }>[]
      >,
    ]);
    return {
      ...counts,
      recent: rows.map(({ assignee, customer, events, ...ticket }) => ({
        ...ticket,
        assigneeName: assignee?.displayName ?? null,
        branchName: branchOf(customer, id),
        updatedAt: events[0]?.createdAt ?? null,
      })),
    };
  }

  /** `null` = ผู้ดูไม่มีสิทธิ์เข้าเมนู Call log. */
  private async callLogsOf(
    actor: Principal,
    id: string,
    mine: Prisma.CallLogWhereInput,
  ) {
    if (!hasPermission(actor, 'calllog.read')) return null;
    const where = {
      companyId: actor.activeCompanyId,
      AND: [this.callLogReader.visibleWhere(actor), mine],
    } as Prisma.CallLogWhereInput;
    const [counts, rows] = await Promise.all([
      this.countEach(CALL_LOG_STATUSES, (status) =>
        this.callLogs.count({ where: { ...where, status } }),
      ),
      this.callLogs.findMany({
        where,
        orderBy: [{ contactedAt: 'desc' }, { id: 'asc' }],
        take: RECENT,
        select: CALL_LOG,
      }) as unknown as Promise<
        Prisma.CallLogGetPayload<{ select: typeof CALL_LOG }>[]
      >,
    ]);
    return {
      ...counts,
      recent: rows.map(({ channel, customer, ...log }) => ({
        ...log,
        channelName: channel?.name ?? null,
        branchName: branchOf(customer, id),
      })),
    };
  }

  /**
   * จำนวนที่ใช้อยู่นับจากทะเบียนอุปกรณ์ จับคู่กับสินค้า/บริการด้วยรหัส SAP.
   * ของที่จับคู่ไม่ได้แสดงด้วยชื่อในทะเบียน ลูกค้าจึงไม่ดูเหมือนไม่ได้ใช้อะไร.
   */
  private async servicesOf(
    actor: Principal,
    customerIds: readonly string[],
    mine: Prisma.TicketWhereInput,
  ): Promise<ServiceRow[]> {
    const companyId = actor.activeCompanyId;
    const seesAssets = hasPermission(actor, 'service.asset.read');
    const [assets, tickets, workTypes] = await Promise.all([
      (seesAssets
        ? this.assets.findMany({
            where: {
              companyId,
              customerId: { in: [...customerIds] },
              status: 'active',
            },
            orderBy: { name: 'asc' },
            select: { name: true, productCode: true },
          })
        : Promise.resolve([])) as unknown as Promise<
        { name: string; productCode: string | null }[]
      >,
      (hasPermission(actor, 'ticket.read')
        ? this.tickets.findMany({
            where: await this.ticketsSeen(actor, mine),
            select: { workTypeId: true, status: true, createdAt: true },
          })
        : Promise.resolve([])) as unknown as Promise<
        { workTypeId: string; status: string; createdAt: Date }[]
      >,
      this.workTypes.findMany({
        where: { companyId },
        orderBy: { sortOrder: 'asc' },
        select: { id: true, name: true, productCode: true },
      }) as unknown as Promise<
        { id: string; name: string; productCode: string | null }[]
      >,
    ]);

    const rows = new Map<string, ServiceRow>();
    const rowOf = (key: string, name: string) => {
      const row = rows.get(key) ?? {
        name,
        inUse: seesAssets ? 0 : null,
        openTickets: 0,
        tickets: 0,
        lastOpenedAt: null,
      };
      rows.set(key, row);
      return row;
    };
    const typeById = new Map(workTypes.map((type) => [type.id, type]));
    const typeByCode = new Map(
      workTypes
        .filter((type) => type.productCode)
        .reverse()
        .map((type) => [type.productCode, type]),
    );
    for (const { name, productCode } of assets) {
      const type = productCode ? typeByCode.get(productCode) : undefined;
      const row = type
        ? rowOf(type.id, type.name)
        : rowOf(`asset:${productCode ?? name}`, name);
      row.inUse = (row.inUse ?? 0) + 1;
    }
    for (const { workTypeId, status, createdAt } of tickets) {
      const row = rowOf(workTypeId, typeById.get(workTypeId)?.name ?? '');
      row.tickets += 1;
      if (!(CLOSED_STATUSES as readonly string[]).includes(status))
        row.openTickets += 1;
      if (!row.lastOpenedAt || createdAt > row.lastOpenedAt)
        row.lastOpenedAt = createdAt;
    }
    return [...rows.values()].sort(
      (a, b) =>
        (b.inUse ?? 0) - (a.inUse ?? 0) ||
        b.openTickets - a.openTickets ||
        a.name.localeCompare(b.name, 'th'),
    );
  }

  private async ticketsSeen(actor: Principal, mine: Prisma.TicketWhereInput) {
    return {
      companyId: actor.activeCompanyId,
      AND: [await this.ticketAccess.visibleWhere(actor), mine],
    } as Prisma.TicketWhereInput;
  }

  private async countEach<Status extends string>(
    statuses: readonly Status[],
    count: (status: Status) => Promise<number>,
  ) {
    const numbers = await Promise.all(statuses.map(count));
    return {
      total: numbers.reduce((sum, each) => sum + each, 0),
      counts: Object.fromEntries(
        statuses.map((status, index) => [status, numbers[index]]),
      ) as Record<Status, number>,
    };
  }
}

/** `null` = ใบของรายที่เปิดดูอยู่เอง. */
const branchOf = (
  customer: { id: string; branchName: string | null; nameTh: string } | null,
  headId: string,
) =>
  customer && customer.id !== headId
    ? (customer.branchName ?? customer.nameTh)
    : null;
