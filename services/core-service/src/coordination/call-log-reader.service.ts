import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import {
  AppError,
  callLogAccessSubject,
  hasPermission,
  Principal,
  visibleCallLogsWhere,
  type TxOption,
} from '@request-management/share';
import { CompanyMemberRepository } from '../access/company-member.repository';
import { contractVisibleWhere } from '../crm/contract-visibility';
import { CustomerContractRepository } from '../crm/contract.repositories';
import { CustomerLocationRepository } from '../crm/customer-child.repositories';
import { FileRegistry } from '../files/file-registry.service';
import { ServiceAssetRepository } from '../support/support.repositories';
import type { CallLogFacts } from './call-log-changes';
import type { CallLogStatus } from './call-logs.dto';
import { CallLogRepository } from './coordination.repositories';
import {
  addressOf,
  ASSET_SELECT,
  assetView,
  CONTRACT_SELECT,
  type AssetRow,
  type ContractView,
} from './customer-refs';

const CUSTOMER = {
  select: {
    id: true,
    customerCode: true,
    nameTh: true,
    branchCode: true,
    branchName: true,
    segments: { select: { value: { select: { nameTh: true } } } },
  },
} as const;
const NAME = { select: { id: true, name: true } } as const;

const DETAIL = {
  type: { select: { id: true, name: true, requiresResult: true } },
  channel: NAME,
  workType: NAME,
  customer: CUSTOMER,
} satisfies Prisma.CallLogInclude;

export type CallLogRow = Prisma.CallLogGetPayload<{ include: typeof DETAIL }>;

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

/** อ่าน Call log หนึ่งใบ — ทุกเส้นทางผ่าน `require` จึงเห็นเฉพาะใบที่มีสิทธิ์. */
@Injectable()
export class CallLogReader {
  constructor(
    private readonly callLogs: CallLogRepository,
    private readonly people: CompanyMemberRepository,
    private readonly locations: CustomerLocationRepository,
    private readonly contracts: CustomerContractRepository,
    private readonly assets: ServiceAssetRepository,
    private readonly files: FileRegistry,
  ) {}

  visibleWhere(actor: Principal): Prisma.CallLogWhereInput {
    return visibleCallLogsWhere(callLogAccessSubject(actor));
  }

  /** ไม่มีหรือไม่มีสิทธิ์เห็นตอบ 404 เหมือนกัน (SCOPE-03). */
  async require(
    actor: Principal,
    id: string,
    option?: TxOption,
  ): Promise<CallLogRow> {
    const row = (await this.callLogs.findFirst(
      { where: { id, AND: [this.visibleWhere(actor)] }, include: DETAIL },
      option,
    )) as CallLogRow | null;
    if (!row) throw new AppError('NOT_FOUND', 'ไม่พบ Call log ที่ระบุ');
    return row;
  }

  /** ใบที่คนนี้ทำต่อได้: ผู้บันทึกเท่านั้น คนอื่นที่เห็นใบอ่านและใส่ความเห็นได้. */
  async requireOwn(
    actor: Principal,
    id: string,
    option?: TxOption,
  ): Promise<CallLogRow> {
    const row = await this.require(actor, id, option);
    if (row.ownerUserId !== actor.userId)
      throw new AppError('FORBIDDEN', 'ทำได้เฉพาะผู้บันทึก Call log นี้');
    return row;
  }

  /** ค่าที่คนอ่านของทุกช่อง ใช้เทียบก่อนและหลังแก้. */
  async facts(row: CallLogRow, option?: TxOption): Promise<CallLogFacts> {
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
      channel: row.channel?.name ?? null,
      contacted_at: row.contactedAt.toISOString(),
      appointment_at: row.appointmentAt?.toISOString() ?? null,
      subject: row.subject,
      type: row.type.name,
      work_type: row.workType?.name ?? null,
      result: row.result,
      detail: row.detail,
    };
  }

  async detail(actor: Principal, id: string) {
    const row = await this.require(actor, id);
    const { events, comments, attachments } = (await this.callLogs.findFirst({
      where: { id, companyId: actor.activeCompanyId },
      select: {
        events: { orderBy: { seq: 'asc' } },
        comments: { orderBy: { createdAt: 'asc' } },
        attachments: {
          where: { removedAt: null },
          orderBy: { uploadedAt: 'asc' },
        },
      },
    })) as unknown as Prisma.CallLogGetPayload<{
      select: { events: true; comments: true; attachments: true };
    }>;

    const [people, location, contract, asset, files] = await Promise.all([
      this.peopleOf([
        row.ownerUserId,
        row.saleUserId,
        ...events.map((event) => event.actorId),
        ...comments.map((comment) => comment.authorId),
      ]),
      this.locationOf(row),
      this.contractOf(actor, row),
      this.assetOf(actor, row),
      this.files.numbered(row.companyId, attachments),
    ]);
    const nameOf = (userId: string | null) =>
      (userId && people.get(userId)?.displayName) || null;
    const owns = row.ownerUserId === actor.userId;
    const manages = owns && hasPermission(actor, 'calllog.manage');
    const status = row.status as CallLogStatus;

    return {
      id: row.id,
      callLogNo: row.callLogNo,
      status,
      subject: row.subject,
      detail: row.detail,
      type: row.type,
      channel: row.channel,
      workType: row.workType,
      contactedAt: row.contactedAt,
      appointmentAt: row.appointmentAt,
      followUpAt: row.followUpAt,
      closedAt: row.closedAt,
      result: row.result,
      cancelReason: row.cancelReason,
      owner: (row.ownerUserId && people.get(row.ownerUserId)) || null,
      customer: row.customer && {
        id: row.customer.id,
        code: row.customer.customerCode,
        name: row.customer.nameTh,
        branchCode: row.customer.branchCode,
        branchName: row.customer.branchName,
        groups: row.customer.segments.map(({ value }) => value.nameTh),
      },
      unlistedCustomerName: row.unlistedCustomerName,
      saleName: nameOf(row.saleUserId),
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
      files: files.map((file) => ({
        id: file.id,
        fileName: file.fileName,
        fileNo: file.fileNo,
        sizeBytes: file.sizeBytes,
        uploadedAt: file.uploadedAt,
        canRemove:
          manages && status === 'new' && file.uploadedById === actor.userId,
      })),
      comments: comments.map((comment) => ({
        id: comment.id,
        author: nameOf(comment.authorId),
        body: comment.body,
        createdAt: comment.createdAt,
      })),
      events: events.map((event) => ({
        id: event.id,
        type: event.type,
        actor: nameOf(event.actorId) ?? event.actorLabel,
        data: event.data,
        createdAt: event.createdAt,
      })),
      canManage: manages && status !== 'cancelled',
      canComment: status !== 'cancelled',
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

  private async locationOf(row: CallLogRow, option?: TxOption) {
    if (!row.locationId || !row.customerId) return null;
    return (await this.locations.findFirst(
      { where: { id: row.locationId, customerId: row.customerId } },
      option,
    )) as LocationRow | null;
  }

  private async contractOf(actor: Principal, row: CallLogRow) {
    if (!row.contractId) return null;
    return (await this.contracts.findFirst({
      where: { id: row.contractId, AND: [contractVisibleWhere(actor)] },
      select: CONTRACT_SELECT,
    })) as ContractView | null;
  }

  private async assetOf(actor: Principal, row: CallLogRow) {
    if (!row.assetId || !hasPermission(actor, 'service.asset.read'))
      return null;
    const asset = (await this.assets.findFirst({
      where: { id: row.assetId, companyId: row.companyId },
      select: ASSET_SELECT,
    })) as AssetRow | null;
    return asset && assetView(asset);
  }
}
