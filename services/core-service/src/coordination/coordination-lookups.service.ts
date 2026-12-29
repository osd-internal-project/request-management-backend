import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import {
  AppError,
  customerAccessSubject,
  hasPermission,
  Principal,
  visibleCustomersWhere,
} from '@request-management/share';
import { contractVisibleWhere } from '../crm/contract-visibility';
import { CustomerContractRepository } from '../crm/contract.repositories';
import { CustomerRepository } from '../crm/customer.repository';
import { ServiceAssetRepository } from '../support/support.repositories';
import { CallLogReader } from './call-log-reader.service';
import { PRODUCT_LEVEL } from './coordination-options';
import {
  CallLogRepository,
  CoordinationOptionRepository,
  TicketWorkTypeRepository,
} from './coordination.repositories';
import {
  addressOf,
  ASSET_SELECT,
  assetView,
  CONTRACT_SELECT,
  type AssetRow,
  type ContractView,
} from './customer-refs';

const RECENT_CALL_LOGS = 5;
/** ลูกค้ารายใหญ่มีอุปกรณ์เป็นพัน รายการเลือกยาวกว่านี้ใช้งานไม่ได้. */
const MAX_CHOICES = 200;

const CUSTOMER = {
  id: true,
  customerCode: true,
  nameTh: true,
  taxId: true,
  branchCode: true,
  branchName: true,
  accountOwner: { select: { displayName: true } },
  segments: { select: { value: { select: { nameTh: true } } } },
  contacts: {
    where: { active: true },
    orderBy: [{ isPrimary: 'desc' }, { createdAt: 'asc' }],
    select: { id: true, name: true, phone: true, email: true },
  },
  locations: {
    where: { active: true },
    orderBy: [{ isPrimary: 'desc' }, { createdAt: 'asc' }],
    select: {
      id: true,
      name: true,
      line1: true,
      line2: true,
      subDistrict: true,
      district: true,
      province: true,
      postalCode: true,
      isBilling: true,
      isSite: true,
    },
  },
} satisfies Prisma.CustomerSelect;
type CustomerRow = Prisma.CustomerGetPayload<{ select: typeof CUSTOMER }>;

/** สิ่งที่ฟอร์ม Call log และ Ticket ต้องใช้: ตัวเลือก และข้อมูลของลูกค้าที่เลือก. */
@Injectable()
export class CoordinationLookupsService {
  constructor(
    private readonly options: CoordinationOptionRepository,
    private readonly workTypes: TicketWorkTypeRepository,
    private readonly customers: CustomerRepository,
    private readonly contracts: CustomerContractRepository,
    private readonly assets: ServiceAssetRepository,
    private readonly callLogs: CallLogRepository,
    private readonly reader: CallLogReader,
  ) {}

  /** เฉพาะที่เปิดใช้ ใบเดิมที่ใช้ค่าที่ปิดแล้วมีชื่อมากับใบ. */
  async formOptions(actor: Principal) {
    const companyId = actor.activeCompanyId;
    const orderBy = [
      { sortOrder: 'asc' as const },
      { createdAt: 'asc' as const },
    ];
    const [options, workTypes] = await Promise.all([
      this.options.findMany({
        where: {
          companyId,
          active: true,
          kind: { in: ['call_log_type', 'channel'] },
        },
        orderBy,
        select: { id: true, kind: true, name: true, requiresResult: true },
      }) as Promise<
        { id: string; kind: string; name: string; requiresResult: boolean }[]
      >,
      this.workTypes.findMany({
        where: { companyId },
        orderBy,
        select: {
          id: true,
          name: true,
          level: true,
          parentId: true,
          active: true,
        },
      }) as Promise<
        {
          id: string;
          name: string;
          level: number;
          parentId: string | null;
          active: boolean;
        }[]
      >,
    ]);
    const byId = new Map(workTypes.map((row) => [row.id, row]));
    const pathOf = (id: string | null): string[] => {
      const row = id ? byId.get(id) : undefined;
      return row ? [...pathOf(row.parentId), row.name] : [];
    };
    return {
      types: options
        .filter((row) => row.kind === 'call_log_type')
        .map(({ id, name, requiresResult }) => ({ id, name, requiresResult })),
      channels: options
        .filter((row) => row.kind === 'channel')
        .map(({ id, name }) => ({ id, name })),
      workTypes: workTypes
        .filter((row) => row.level === PRODUCT_LEVEL && row.active)
        .map(({ id, name, parentId }) => ({
          id,
          name,
          path: [...new Set(pathOf(parentId))].join(' / '),
        })),
    };
  }

  /**
   * ลูกค้าที่เลือกในฟอร์ม. ผู้ติดต่อและที่อยู่ตามสิทธิ์แท็บของหน้าลูกค้า สัญญาและอุปกรณ์
   * ตามสิทธิ์ของโมดูลนั้น ไม่มีสิทธิ์ได้รายการว่าง ฟอร์มพิมพ์เองได้.
   */
  async customer(actor: Principal, id: string) {
    const row = (await this.customers.findFirst({
      where: {
        id,
        AND: [visibleCustomersWhere(customerAccessSubject(actor))],
      },
      select: CUSTOMER,
    })) as CustomerRow | null;
    if (!row) throw new AppError('NOT_FOUND', 'ไม่พบลูกค้าที่ระบุ');

    const [contracts, assets, recentCallLogs] = await Promise.all([
      this.contractsOf(actor, id),
      this.assetsOf(actor, id),
      this.recentCallLogsOf(actor, id),
    ]);

    return {
      id: row.id,
      code: row.customerCode,
      name: row.nameTh,
      taxId: row.taxId,
      branchCode: row.branchCode,
      branchName: row.branchName,
      groups: row.segments.map(({ value }) => value.nameTh),
      saleName: row.accountOwner?.displayName ?? null,
      contacts: hasPermission(actor, 'c360.contacts.read') ? row.contacts : [],
      locations: hasPermission(actor, 'c360.locations.read')
        ? row.locations.map((location) => ({
            id: location.id,
            text: addressOf(location),
            isBilling: location.isBilling,
            isSite: location.isSite,
          }))
        : [],
      contracts,
      assets,
      recentCallLogs,
    };
  }

  private async contractsOf(actor: Principal, customerId: string) {
    if (!hasPermission(actor, 'c360.contracts.read')) return [];
    return (await this.contracts.findMany({
      where: { customerId, AND: [contractVisibleWhere(actor)] },
      orderBy: { endOn: 'desc' },
      take: MAX_CHOICES,
      select: CONTRACT_SELECT,
    })) as ContractView[];
  }

  private async assetsOf(actor: Principal, customerId: string) {
    if (!hasPermission(actor, 'service.asset.read')) return [];
    const rows = (await this.assets.findMany({
      where: { companyId: actor.activeCompanyId, customerId, status: 'active' },
      orderBy: { name: 'asc' },
      take: MAX_CHOICES,
      select: ASSET_SELECT,
    })) as unknown as AssetRow[];
    return rows.map((row) => assetView(row));
  }

  private async recentCallLogsOf(actor: Principal, customerId: string) {
    if (!hasPermission(actor, 'calllog.read')) return [];
    const rows = (await this.callLogs.findMany({
      where: {
        companyId: actor.activeCompanyId,
        customerId,
        AND: [this.reader.visibleWhere(actor)],
      },
      orderBy: { contactedAt: 'desc' },
      take: RECENT_CALL_LOGS,
      select: {
        id: true,
        subject: true,
        contactedAt: true,
        type: { select: { name: true } },
      },
    })) as unknown as {
      id: string;
      subject: string;
      contactedAt: Date;
      type: { name: string };
    }[];
    return rows.map(({ type, ...log }) => ({ ...log, typeName: type.name }));
  }
}
