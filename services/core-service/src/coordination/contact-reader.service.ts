import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import {
  customerAccessSubject,
  hasPermission,
  Principal,
  visibleCustomersWhere,
  type TxOption,
} from '@request-management/share';
import { CompanyMemberRepository } from '../access/company-member.repository';
import { contractVisibleWhere } from '../crm/contract-visibility';
import { CustomerContractRepository } from '../crm/contract.repositories';
import { CustomerRepository } from '../crm/customer.repository';
import { CustomerLocationRepository } from '../crm/customer-child.repositories';
import { ServiceAssetRepository } from '../support/support.repositories';
import {
  addressOf,
  ASSET_SELECT,
  assetView,
  CONTRACT_SELECT,
  type AssetRow,
  type ContractView,
} from './customer-refs';

export const CUSTOMER = {
  select: {
    id: true,
    customerCode: true,
    nameTh: true,
    branchCode: true,
    branchName: true,
    segments: { select: { value: { select: { nameTh: true } } } },
  },
} satisfies { select: Prisma.CustomerSelect };

/** ช่องลูกค้าและผู้ติดต่อ ซึ่ง Call log และ Ticket เก็บเหมือนกัน. */
export interface ContactRow {
  companyId: string;
  customerId: string | null;
  customer: Prisma.CustomerGetPayload<typeof CUSTOMER> | null;
  unlistedCustomerName: string | null;
  locationId: string | null;
  locationText: string | null;
  contactId: string | null;
  contactName: string | null;
  contactPhone: string | null;
  contactEmail: string | null;
  callerName: string | null;
  callerPhone: string | null;
  callerEmail: string | null;
  assetId: string | null;
  contractId: string | null;
  distance: { toString(): string } | null;
}

interface LocationRow {
  id: string;
  name: string | null;
  line1: string;
  line2: string | null;
  subDistrict: string | null;
  district: string | null;
  province: string | null;
  postalCode: string | null;
  isBilling: boolean;
  isSite: boolean;
}

const joined = (...parts: (string | null)[]) =>
  parts.filter(Boolean).join(' ') || null;

/** อ่านลูกค้า ผู้ติดต่อ สถานที่ สัญญา และอุปกรณ์ของใบหนึ่ง ตามสิทธิ์ของผู้ดู. */
@Injectable()
export class ContactReader {
  constructor(
    private readonly people: CompanyMemberRepository,
    private readonly customers: CustomerRepository,
    private readonly locations: CustomerLocationRepository,
    private readonly contracts: CustomerContractRepository,
    private readonly assets: ServiceAssetRepository,
  ) {}

  /** ชื่อลูกค้าที่รายการกำลังกรองอยู่ `null` = ผู้ดูไม่เห็นลูกค้ารายนี้. */
  async customerName(
    actor: Principal,
    id: string | undefined,
  ): Promise<string | null> {
    if (!id || !hasPermission(actor, 'crm.customer.read')) return null;
    const row = (await this.customers.findFirst({
      where: { id, AND: [visibleCustomersWhere(customerAccessSubject(actor))] },
      select: { nameTh: true },
    })) as { nameTh: string } | null;
    return row?.nameTh ?? null;
  }

  /** ค่าที่คนอ่าน ใช้เทียบก่อนและหลังแก้. */
  async facts(row: ContactRow, option?: TxOption) {
    const [location, asset] = await Promise.all([
      this.locationOf(row, option),
      row.assetId
        ? (this.assets.findFirst(
            {
              where: { id: row.assetId, companyId: row.companyId },
              select: { name: true },
            },
            option,
          ) as Promise<{ name: string } | null>)
        : null,
    ]);
    return {
      customer: row.customer?.nameTh ?? row.unlistedCustomerName,
      contact: joined(row.contactName, row.contactPhone, row.contactEmail),
      caller: joined(row.callerName, row.callerPhone, row.callerEmail),
      location: location ? addressOf(location) : row.locationText,
      distance: row.distance?.toString() ?? null,
      asset: asset?.name ?? row.assetId,
      contract: row.contractId,
    };
  }

  async view(actor: Principal, row: ContactRow) {
    const [location, contract, asset] = await Promise.all([
      this.locationOf(row),
      this.contractOf(actor, row),
      this.assetOf(actor, row),
    ]);
    return {
      customer: row.customer && {
        id: row.customer.id,
        code: row.customer.customerCode,
        name: row.customer.nameTh,
        branchCode: row.customer.branchCode,
        branchName: row.customer.branchName,
        groups: row.customer.segments.map(({ value }) => value.nameTh),
      },
      unlistedCustomerName: row.unlistedCustomerName,
      contactId: row.contactId,
      contact: {
        name: row.contactName,
        phone: row.contactPhone,
        email: row.contactEmail,
      },
      /** `null` = คนเดียวกับผู้ติดต่อ. */
      caller:
        row.callerName || row.callerPhone || row.callerEmail
          ? {
              name: row.callerName,
              phone: row.callerPhone,
              email: row.callerEmail,
            }
          : null,
      locationId: row.locationId,
      location: location
        ? {
            text: addressOf(location),
            isBilling: location.isBilling,
            isSite: location.isSite,
          }
        : row.locationText
          ? { text: row.locationText, isBilling: false, isSite: false }
          : null,
      distance: row.distance === null ? null : Number(row.distance),
      /** มี id แต่ `contract`/`asset` เป็น null = ผู้ดูไม่มีสิทธิ์เห็น. */
      contractId: row.contractId,
      contract,
      assetId: row.assetId,
      asset,
    };
  }

  /** ชื่อ เบอร์ และอีเมลของพนักงาน. ไม่กรองบริษัทปัจจุบัน คนที่ย้ายออกแล้วยังมีชื่อในประวัติ. */
  async peopleOf(ids: readonly (string | null)[]) {
    const wanted = [...new Set(ids.filter((id): id is string => id !== null))];
    const rows = wanted.length
      ? ((await this.people.findMany({
          where: { id: { in: wanted } },
          select: { id: true, displayName: true, phone: true, email: true },
        })) as {
          id: string;
          displayName: string;
          phone: string | null;
          email: string | null;
        }[])
      : [];
    return new Map(rows.map((person) => [person.id, person]));
  }

  /** ที่อยู่ของหลายใบ สำหรับรายการและไฟล์ส่งออก. */
  async addressesOf(
    rows: readonly Pick<
      ContactRow,
      'locationId' | 'customerId' | 'locationText'
    >[],
  ) {
    const ids = [...new Set(rows.map((row) => row.locationId))].filter(
      (id): id is string => id !== null,
    );
    const found = ids.length
      ? ((await this.locations.findMany({
          where: { id: { in: ids } },
        })) as unknown as (LocationRow & { customerId: string })[])
      : [];
    const byId = new Map(found.map((location) => [location.id, location]));
    return (row: (typeof rows)[number]): string | null => {
      const location = row.locationId ? byId.get(row.locationId) : undefined;
      return location && location.customerId === row.customerId
        ? addressOf(location)
        : row.locationText;
    };
  }

  private async locationOf(row: ContactRow, option?: TxOption) {
    if (!row.locationId || !row.customerId) return null;
    return (await this.locations.findFirst(
      { where: { id: row.locationId, customerId: row.customerId } },
      option,
    )) as LocationRow | null;
  }

  private async contractOf(actor: Principal, row: ContactRow) {
    if (!row.contractId) return null;
    return (await this.contracts.findFirst({
      where: { id: row.contractId, AND: [contractVisibleWhere(actor)] },
      select: CONTRACT_SELECT,
    })) as ContractView | null;
  }

  private async assetOf(actor: Principal, row: ContactRow) {
    if (!row.assetId || !hasPermission(actor, 'service.asset.read'))
      return null;
    const asset = (await this.assets.findFirst({
      where: { id: row.assetId, companyId: row.companyId },
      select: ASSET_SELECT,
    })) as AssetRow | null;
    return asset && assetView(asset);
  }
}
