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
import {
  CustomerContactRepository,
  CustomerLocationRepository,
} from '../crm/customer-child.repositories';
import { CustomerRepository } from '../crm/customer.repository';
import { ServiceAssetRepository } from '../support/support.repositories';
import type { CallLogDetailsDto } from './call-logs.dto';
import type { ContactDetailsDto } from './contact-details.dto';
import { PRODUCT_LEVEL, type OptionKind } from './coordination-options';
import {
  CoordinationOptionRepository,
  TicketWorkTypeRepository,
} from './coordination.repositories';

/** ช่องที่อ้างของอื่น ตามที่เก็บอยู่ก่อนแก้. */
export interface StoredRefs {
  channelId: string | null;
  customerId: string | null;
  locationId: string | null;
  contactId: string | null;
  assetId: string | null;
  contractId: string | null;
  saleUserId: string | null;
}

type StoredCallLogRefs = StoredRefs & {
  typeId: string;
  workTypeId: string | null;
};

const refused = (field: string, message: string) =>
  new AppError('VALIDATION_FAILED', message, [{ field, reason: 'unknown' }]);

/**
 * ตรวจทุก id ที่ฟอร์มส่งมา: อยู่ในบริษัทนี้ เป็นของลูกค้ารายนี้ และผู้บันทึกมีสิทธิ์เห็น.
 * ค่าที่ไม่ได้เปลี่ยนไม่ตรวจซ้ำ ใบเก่าจึงแก้หัวเรื่องได้แม้ตัวเลือกเดิมถูกปิดใช้
 * หรือผู้บันทึกไม่มีสิทธิ์เห็นสัญญานั้นแล้ว.
 */
@Injectable()
export class CoordinationRefsService {
  constructor(
    private readonly options: CoordinationOptionRepository,
    private readonly workTypes: TicketWorkTypeRepository,
    private readonly customers: CustomerRepository,
    private readonly contacts: CustomerContactRepository,
    private readonly locations: CustomerLocationRepository,
    private readonly contracts: CustomerContractRepository,
    private readonly assets: ServiceAssetRepository,
  ) {}

  async callLog(
    actor: Principal,
    dto: CallLogDetailsDto,
    before: StoredCallLogRefs | null,
  ) {
    const companyId = actor.activeCompanyId;
    const typeId = dto.type_id;
    if (before?.typeId !== typeId)
      await this.requireOption(companyId, 'call_log_type', typeId, 'type_id');
    const workTypeId = dto.work_type_id ?? null;
    if (workTypeId && before?.workTypeId !== workTypeId)
      await this.requireWorkType(companyId, workTypeId);
    return {
      ...(await this.contact(actor, dto, before)),
      typeId,
      workTypeId,
      contactedAt: dto.contacted_at,
    } satisfies Prisma.CallLogUncheckedUpdateInput;
  }

  /** ช่องที่ Call log และ Ticket มีเหมือนกัน. */
  async contact(
    actor: Principal,
    dto: ContactDetailsDto,
    before: StoredRefs | null,
  ) {
    const companyId = actor.activeCompanyId;
    const customerId = dto.customer_id ?? null;
    const sameCustomer = before !== null && before.customerId === customerId;
    /** ค่าเดิมของลูกค้ารายเดิม. */
    const kept = (key: keyof StoredRefs, value: string | null) =>
      sameCustomer && before[key] === value;

    const channelId = dto.channel_id ?? null;
    if (channelId && before?.channelId !== channelId)
      await this.requireOption(companyId, 'channel', channelId, 'channel_id');

    const saleUserId = sameCustomer
      ? before.saleUserId
      : customerId
        ? (await this.requireCustomer(actor, customerId)).accountOwnerUserId
        : null;

    const locationId = dto.location_id ?? null;
    const contactId = dto.contact_id ?? null;
    const assetId = dto.asset_id ?? null;
    const contractId = dto.contract_id ?? null;
    if (!customerId && (locationId || contactId || assetId || contractId))
      throw refused('customer_id', 'เลือกลูกค้าก่อน');

    const mine = { customerId: customerId ?? '' };
    if (locationId && !kept('locationId', locationId)) {
      const where = { id: locationId, ...mine, active: true };
      if (!(await this.locations.count({ where })))
        throw refused('location_id', 'เลือกสถานที่ของลูกค้ารายนี้');
    }
    if (contactId && !kept('contactId', contactId)) {
      const where = { id: contactId, ...mine, active: true };
      if (!(await this.contacts.count({ where })))
        throw refused('contact_id', 'เลือกผู้ติดต่อของลูกค้ารายนี้');
    }
    if (assetId && !kept('assetId', assetId)) {
      const where = { id: assetId, companyId, ...mine };
      if (
        !hasPermission(actor, 'service.asset.read') ||
        !(await this.assets.count({ where }))
      )
        throw refused('asset_id', 'เลือกอุปกรณ์ของลูกค้ารายนี้');
    }
    if (contractId && !kept('contractId', contractId)) {
      const where = {
        id: contractId,
        ...mine,
        AND: [contractVisibleWhere(actor)],
      };
      if (!(await this.contracts.count({ where })))
        throw refused('contract_id', 'เลือกสัญญาของลูกค้ารายนี้');
    }

    return {
      channelId,
      subject: dto.subject,
      detail: dto.detail ?? null,
      customerId,
      unlistedCustomerName: customerId
        ? null
        : (dto.unlisted_customer_name ?? null),
      locationId,
      locationText: customerId ? null : (dto.location_text ?? null),
      contactId,
      contactName: dto.contact_name ?? null,
      contactPhone: dto.contact_phone ?? null,
      contactEmail: dto.contact_email ?? null,
      callerName: dto.caller_name ?? null,
      callerPhone: dto.caller_phone ?? null,
      callerEmail: dto.caller_email ?? null,
      assetId,
      contractId,
      saleUserId,
      distance: dto.distance ?? null,
      appointmentAt: dto.appointment_at ?? null,
    };
  }

  /** ประเภท Cancel Mail ปิดได้โดยไม่ต้องลงผล. */
  async requiresResult(companyId: string, typeId: string): Promise<boolean> {
    return Boolean(
      await this.options.count({
        where: { id: typeId, companyId, requiresResult: true },
      }),
    );
  }

  /** `extra` จำกัดเพิ่ม เช่น สถานะย่อยของสถานะเดียว. */
  async requireOption(
    companyId: string,
    kind: OptionKind,
    id: string,
    field: string,
    extra: Prisma.CoordinationOptionWhereInput = {},
  ): Promise<{ id: string; name: string }> {
    const found = (await this.options.findFirst({
      where: { ...extra, id, companyId, kind, active: true },
      select: { id: true, name: true },
    })) as { id: string; name: string } | null;
    if (!found) throw refused(field, 'เลือกจากรายการ');
    return found;
  }

  async requireWorkType(companyId: string, id: string): Promise<void> {
    const found = await this.workTypes.count({
      where: { id, companyId, level: PRODUCT_LEVEL, active: true },
    });
    if (!found) throw refused('work_type_id', 'เลือกสินค้า/บริการจากรายการ');
  }

  private async requireCustomer(actor: Principal, id: string) {
    const found = hasPermission(actor, 'crm.customer.read')
      ? ((await this.customers.findFirst({
          where: {
            id,
            mergedIntoCustomerId: null,
            AND: [visibleCustomersWhere(customerAccessSubject(actor))],
          },
          select: { accountOwnerUserId: true },
        })) as { accountOwnerUserId: string | null } | null)
      : null;
    if (!found) throw refused('customer_id', 'เลือกลูกค้าจากรายการ');
    return found;
  }
}
