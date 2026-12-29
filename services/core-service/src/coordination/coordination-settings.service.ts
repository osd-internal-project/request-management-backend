import { randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import {
  AppError,
  AuditWriter,
  auditActor,
  Principal,
  PrismaTransactionService,
  type TxOption,
} from '@request-management/share';
import { ProductRepository } from '../crm/product.repositories';
import {
  PRODUCT_LEVEL,
  REQUIRED_KINDS,
  type OptionKind,
} from './coordination-options';
import type {
  CreateJobTypeDto,
  CreateOptionDto,
  CreateSymptomDto,
  CreateWorkTypeDto,
  UpdateJobTypeDto,
  UpdateOptionDto,
  UpdateSymptomDto,
  UpdateWorkTypeDto,
} from './coordination-settings.dto';
import {
  CoordinationOptionRepository,
  TicketJobTypeRepository,
  TicketSymptomRepository,
  TicketWorkTypeRepository,
} from './coordination.repositories';
import { groupSymptoms } from './symptom-groups';

const IN_ORDER = [{ sortOrder: 'asc' as const }, { createdAt: 'asc' as const }];

/** รหัสของค่าที่เพิ่มจากหน้าจอ — ค่าตั้งต้นใช้รหัสจาก Excel (`TKT-…`) จึงไม่ชนกัน. */
const newCode = () => `ADD-${randomUUID()}`;

const duplicateName = () =>
  new AppError('CONFLICT', 'มีชื่อนี้อยู่แล้ว', [
    { field: 'name', reason: 'duplicate_name' },
  ]);

/**
 * หน้าตั้งค่าการประสานงาน (ยกเว้นทีม). เพิ่ม แก้ และปิดใช้ได้ ไม่มีการลบ
 * เพราะใบเดิมอ้างด้วย id จึงแสดงชื่อปัจจุบันเสมอ. เวลาที่แก้มีผลกับใบที่เปิดหลังจากนี้.
 */
@Injectable()
export class CoordinationSettingsService {
  constructor(
    private readonly options: CoordinationOptionRepository,
    private readonly jobTypes: TicketJobTypeRepository,
    private readonly workTypes: TicketWorkTypeRepository,
    private readonly symptoms: TicketSymptomRepository,
    private readonly products: ProductRepository,
    private readonly audit: AuditWriter,
    private readonly transactions: PrismaTransactionService,
  ) {}

  // --- ตัวเลือก 7 ชุด --------------------------------------------------------

  listOptions(actor: Principal, kind: OptionKind) {
    return this.options.findMany({
      where: { companyId: actor.activeCompanyId, kind },
      orderBy: IN_ORDER,
    });
  }

  createOption(actor: Principal, dto: CreateOptionDto) {
    const companyId = actor.activeCompanyId;
    const { kind } = dto;
    const forStatus = this.statusFor(kind, dto.for_status);
    const set = { companyId, kind, forStatus };

    return this.transactions.execute(async (prisma) => {
      const option = { prisma };
      if (
        await this.options.count({ where: { ...set, name: dto.name } }, option)
      )
        throw duplicateName();

      const row = await this.options.create(
        {
          data: {
            ...set,
            code: newCode(),
            name: dto.name,
            description: dto.description?.trim() || null,
            sortOrder: await this.nextOrder(
              this.options,
              { companyId, kind },
              option,
            ),
            createdBy: actor.userId,
          },
        },
        option,
      );
      await this.record(actor, 'option', 'created', row.id, null, row, option);
      return row;
    });
  }

  updateOption(actor: Principal, id: string, dto: UpdateOptionDto) {
    const companyId = actor.activeCompanyId;
    return this.transactions.execute(async (prisma) => {
      const option = { prisma };
      const before = await this.options.findFirst(
        { where: { id, companyId } },
        option,
      );
      if (!before) throw new AppError('NOT_FOUND', 'ไม่พบตัวเลือกที่ระบุ');

      const kind = before.kind as OptionKind;
      const name = dto.name ?? before.name;
      const forStatus = this.statusFor(
        kind,
        dto.for_status ?? before.forStatus,
      );
      const taken = await this.options.count(
        { where: { companyId, kind, forStatus, name, id: { not: id } } },
        option,
      );
      if (taken) throw duplicateName();
      if (
        dto.active === false &&
        before.active &&
        REQUIRED_KINDS.includes(kind)
      )
        await this.keepOneActive(this.options, { companyId, kind }, id, option);

      const row = await this.options.update(
        {
          where: { id },
          data: {
            name,
            forStatus,
            ...(dto.description !== undefined
              ? { description: dto.description.trim() || null }
              : {}),
            ...(dto.active !== undefined ? { active: dto.active } : {}),
            updatedBy: actor.userId,
          },
        },
        option,
      );
      await this.record(actor, 'option', 'updated', id, before, row, option);
      return row;
    });
  }

  // --- Job Type และเวลา ------------------------------------------------------

  listJobTypes(actor: Principal) {
    return this.jobTypes.findMany({
      where: { companyId: actor.activeCompanyId },
      orderBy: IN_ORDER,
    });
  }

  createJobType(actor: Principal, dto: CreateJobTypeDto) {
    const companyId = actor.activeCompanyId;
    return this.transactions.execute(async (prisma) => {
      const option = { prisma };
      await this.assertPriorities(companyId, dto.priority_ids, option);
      if (
        await this.jobTypes.count(
          { where: { companyId, name: dto.name } },
          option,
        )
      )
        throw duplicateName();

      const row = await this.jobTypes.create(
        {
          data: {
            companyId,
            code: newCode(),
            name: dto.name,
            requestTypes: dto.request_types,
            priorityIds: dto.priority_ids,
            hours: dto.hours ?? null,
            coverage: dto.coverage,
            sortOrder: await this.nextOrder(
              this.jobTypes,
              { companyId },
              option,
            ),
            createdBy: actor.userId,
          },
        },
        option,
      );
      await this.record(
        actor,
        'job_type',
        'created',
        row.id,
        null,
        row,
        option,
      );
      return row;
    });
  }

  updateJobType(actor: Principal, id: string, dto: UpdateJobTypeDto) {
    const companyId = actor.activeCompanyId;
    return this.transactions.execute(async (prisma) => {
      const option = { prisma };
      const before = await this.jobTypes.findFirst(
        { where: { id, companyId } },
        option,
      );
      if (!before) throw new AppError('NOT_FOUND', 'ไม่พบ Job Type ที่ระบุ');

      if (dto.name !== undefined) {
        const taken = await this.jobTypes.count(
          { where: { companyId, name: dto.name, id: { not: id } } },
          option,
        );
        if (taken) throw duplicateName();
      }
      if (dto.active === false && before.active)
        await this.keepOneActive(this.jobTypes, { companyId }, id, option);

      const row = await this.jobTypes.update(
        {
          where: { id },
          data: {
            ...(dto.name !== undefined ? { name: dto.name } : {}),
            ...(dto.hours !== undefined ? { hours: dto.hours } : {}),
            ...(dto.coverage !== undefined ? { coverage: dto.coverage } : {}),
            ...(dto.active !== undefined ? { active: dto.active } : {}),
            updatedBy: actor.userId,
          },
        },
        option,
      );
      await this.record(actor, 'job_type', 'updated', id, before, row, option);
      return row;
    });
  }

  // --- สินค้า/บริการ ---------------------------------------------------------

  /** ทุกชั้นในคำตอบเดียว: หน้าจอใช้ชั้น 1–2 เป็นตัวเลือกหมวด และชั้น 3 เป็นแถว. */
  listWorkTypes(actor: Principal) {
    return this.workTypes.findMany({
      where: { companyId: actor.activeCompanyId },
      orderBy: IN_ORDER,
    });
  }

  createWorkType(actor: Principal, dto: CreateWorkTypeDto) {
    const companyId = actor.activeCompanyId;
    return this.transactions.execute(async (prisma) => {
      const option = { prisma };
      await this.assertCategory(companyId, dto.parent_id, option);
      const productCode = await this.sapCode(
        companyId,
        dto.product_code,
        option,
      );
      const set = { companyId, level: PRODUCT_LEVEL };
      if (
        await this.workTypes.count(
          { where: { ...set, name: dto.name } },
          option,
        )
      )
        throw duplicateName();

      const row = await this.workTypes.create(
        {
          data: {
            ...set,
            parentId: dto.parent_id,
            code: newCode(),
            name: dto.name,
            productCode,
            sortOrder: await this.nextOrder(
              this.workTypes,
              { companyId },
              option,
            ),
            createdBy: actor.userId,
          },
        },
        option,
      );
      await this.record(
        actor,
        'work_type',
        'created',
        row.id,
        null,
        row,
        option,
      );
      return row;
    });
  }

  updateWorkType(actor: Principal, id: string, dto: UpdateWorkTypeDto) {
    const companyId = actor.activeCompanyId;
    return this.transactions.execute(async (prisma) => {
      const option = { prisma };
      const before = await this.workTypes.findFirst(
        { where: { id, companyId, level: PRODUCT_LEVEL } },
        option,
      );
      if (!before) throw new AppError('NOT_FOUND', 'ไม่พบสินค้า/บริการที่ระบุ');

      if (dto.parent_id !== undefined)
        await this.assertCategory(companyId, dto.parent_id, option);
      if (dto.name !== undefined) {
        const taken = await this.workTypes.count(
          {
            where: {
              companyId,
              level: PRODUCT_LEVEL,
              name: dto.name,
              id: { not: id },
            },
          },
          option,
        );
        if (taken) throw duplicateName();
      }

      const row = await this.workTypes.update(
        {
          where: { id },
          data: {
            ...(dto.name !== undefined ? { name: dto.name } : {}),
            ...(dto.parent_id !== undefined ? { parentId: dto.parent_id } : {}),
            ...(dto.product_code !== undefined
              ? {
                  productCode: await this.sapCode(
                    companyId,
                    dto.product_code,
                    option,
                  ),
                }
              : {}),
            ...(dto.active !== undefined ? { active: dto.active } : {}),
            updatedBy: actor.userId,
          },
        },
        option,
      );
      await this.record(actor, 'work_type', 'updated', id, before, row, option);
      return row;
    });
  }

  // --- อาการ/งานย่อย ---------------------------------------------------------

  async listSymptoms(actor: Principal) {
    return groupSymptoms(
      await this.symptoms.findMany({
        where: { companyId: actor.activeCompanyId },
        orderBy: IN_ORDER,
      }),
    );
  }

  createSymptom(actor: Principal, dto: CreateSymptomDto) {
    const companyId = actor.activeCompanyId;
    return this.transactions.execute(async (prisma) => {
      const option = { prisma };
      await this.assertPriorities(
        companyId,
        dto.levels.map((level) => level.priority_id),
        option,
      );
      const products = await this.workTypes.count(
        {
          where: {
            companyId,
            id: { in: dto.work_type_ids },
            level: PRODUCT_LEVEL,
          },
        },
        option,
      );
      if (products !== dto.work_type_ids.length) {
        throw new AppError('VALIDATION_FAILED', 'เลือกสินค้า/บริการจากรายการ', [
          { field: 'work_type_ids', reason: 'unknown' },
        ]);
      }
      await this.assertSymptomNameFree(
        companyId,
        dto.name,
        dto.work_type_ids,
        [],
        option,
      );

      const sortOrder = await this.nextOrder(
        this.symptoms,
        { companyId },
        option,
      );
      const data = dto.work_type_ids.flatMap((workTypeId) =>
        dto.levels.map((level) => ({
          id: randomUUID(),
          companyId,
          workTypeId,
          requestType: dto.request_type,
          name: dto.name,
          priorityId: level.priority_id,
          hours: level.hours,
          coverage: level.coverage,
          sortOrder,
          createdBy: actor.userId,
        })),
      );
      await this.symptoms.createMany({ data }, option);
      const ids = data.map((row) => row.id);
      await this.record(
        actor,
        'symptom',
        'created',
        ids[0],
        null,
        {
          name: dto.name,
          requestType: dto.request_type,
          ids,
          levels: dto.levels,
        },
        option,
      );
      return this.symptomGroupOf(companyId, ids, option);
    });
  }

  /** แก้ทั้งกลุ่มพร้อมกัน: สินค้าในกลุ่มใช้ชื่อและเวลาเดียวกันเสมอ. */
  updateSymptom(actor: Principal, dto: UpdateSymptomDto) {
    const companyId = actor.activeCompanyId;
    const { ids } = dto;
    return this.transactions.execute(async (prisma) => {
      const option = { prisma };
      const [before, ...others] = await this.symptomGroupOf(
        companyId,
        ids,
        option,
      );
      if (!before || others.length || before.ids.length !== ids.length) {
        throw new AppError(
          'CONFLICT',
          'รายการนี้ถูกแก้ไปแล้ว โหลดหน้าใหม่แล้วลองอีกครั้ง',
          [{ field: 'ids', reason: 'stale' }],
        );
      }

      const known = new Set(before.levels.map((level) => level.priorityId));
      if (dto.levels?.some((level) => !known.has(level.priority_id))) {
        throw new AppError(
          'UNPROCESSABLE',
          'เพิ่มระดับ Priority ให้อาการเดิมไม่ได้',
          [{ field: 'levels', reason: 'unknown_priority' }],
        );
      }
      if (dto.name !== undefined)
        await this.assertSymptomNameFree(
          companyId,
          dto.name,
          before.workTypeIds,
          ids,
          option,
        );

      const mine = { companyId, id: { in: ids } };
      for (const level of dto.levels ?? []) {
        await this.symptoms.updateMany(
          {
            where: { ...mine, priorityId: level.priority_id },
            data: { hours: level.hours, coverage: level.coverage },
          },
          option,
        );
      }
      await this.symptoms.updateMany(
        {
          where: mine,
          data: {
            ...(dto.name !== undefined ? { name: dto.name } : {}),
            ...(dto.active !== undefined ? { active: dto.active } : {}),
            updatedBy: actor.userId,
          },
        },
        option,
      );
      const after = await this.symptomGroupOf(companyId, ids, option);
      await this.record(
        actor,
        'symptom',
        'updated',
        ids[0],
        before,
        after[0],
        option,
      );
      return after;
    });
  }

  // --- ใช้ร่วมกัน -------------------------------------------------------------

  private async symptomGroupOf(
    companyId: string,
    ids: readonly string[],
    option: TxOption,
  ) {
    return groupSymptoms(
      await this.symptoms.findMany(
        { where: { companyId, id: { in: [...ids] } }, orderBy: IN_ORDER },
        option,
      ),
    );
  }

  /** สถานะย่อยต้องบอกว่าใช้กับสถานะไหน ชุดอื่นไม่มีช่องนี้. */
  private statusFor(
    kind: OptionKind,
    forStatus?: string | null,
  ): string | null {
    if (kind !== 'sub_status') return null;
    if (forStatus) return forStatus;
    throw new AppError('VALIDATION_FAILED', 'เลือกสถานะที่ใช้', [
      { field: 'for_status', reason: 'required' },
    ]);
  }

  private async keepOneActive(
    table: { count(args: object, option: TxOption): Promise<number> },
    set: { companyId: string; kind?: string },
    id: string,
    option: TxOption,
  ): Promise<void> {
    const others = await table.count(
      { where: { ...set, active: true, id: { not: id } } },
      option,
    );
    if (others) return;
    throw new AppError(
      'CONFLICT',
      'ปิดใช้ไม่ได้ เพราะเป็นค่าสุดท้ายที่เปิดใช้อยู่ในรายการที่ฟอร์มบังคับกรอก',
      [{ field: 'active', reason: 'last_active_option' }],
    );
  }

  private async nextOrder(
    table: {
      findFirst(
        args: object,
        option: TxOption,
      ): Promise<{ sortOrder: number } | null>;
    },
    where: { companyId: string; kind?: string },
    option: TxOption,
  ): Promise<number> {
    const last = await table.findFirst(
      { where, orderBy: { sortOrder: 'desc' } },
      option,
    );
    return (last?.sortOrder ?? 0) + 1;
  }

  private async assertPriorities(
    companyId: string,
    ids: readonly string[],
    option: TxOption,
  ): Promise<void> {
    const found = await this.options.count(
      { where: { companyId, kind: 'priority', id: { in: [...ids] } } },
      option,
    );
    if (found === ids.length) return;
    throw new AppError('VALIDATION_FAILED', 'เลือก Priority จากรายการ', [
      { field: 'priority_ids', reason: 'unknown' },
    ]);
  }

  private async assertCategory(
    companyId: string,
    id: string,
    option: TxOption,
  ): Promise<void> {
    const found = await this.workTypes.count(
      { where: { companyId, id, level: { lt: PRODUCT_LEVEL } } },
      option,
    );
    if (found) return;
    throw new AppError('VALIDATION_FAILED', 'เลือกหมวดจากรายการ', [
      { field: 'parent_id', reason: 'unknown' },
    ]);
  }

  /** รหัสที่ไม่มีใน SAP ทำให้นับจำนวนที่ลูกค้าใช้อยู่ไม่ได้โดยไม่มีใครรู้ จึงปฏิเสธตรงนี้. */
  private async sapCode(
    companyId: string,
    code: string | null | undefined,
    option: TxOption,
  ): Promise<string | null> {
    if (!code) return null;
    if (await this.products.count({ where: { companyId, code } }, option))
      return code;
    throw new AppError('VALIDATION_FAILED', `ไม่พบรหัสสินค้า ${code} ใน SAP`, [
      { field: 'product_code', reason: 'unknown' },
    ]);
  }

  private async assertSymptomNameFree(
    companyId: string,
    name: string,
    workTypeIds: readonly string[],
    ownIds: readonly string[],
    option: TxOption,
  ): Promise<void> {
    const taken = await this.symptoms.count(
      {
        where: {
          companyId,
          name,
          workTypeId: { in: [...workTypeIds] },
          id: { notIn: [...ownIds] },
        },
      },
      option,
    );
    if (taken) throw duplicateName();
  }

  private record(
    actor: Principal,
    resource: 'option' | 'job_type' | 'work_type' | 'symptom',
    action: 'created' | 'updated',
    id: string,
    before: object | null,
    after: object,
    option: TxOption,
  ): Promise<void> {
    const json = (value: object) =>
      JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;
    return this.audit.record(
      {
        eventType: `coordination.${resource}.${action}`,
        companyId: actor.activeCompanyId,
        ...auditActor(actor),
        resourceType: `coordination_${resource}`,
        resourceId: id,
        ...(before ? { before: json(before) } : {}),
        after: json(after),
      },
      option,
    );
  }
}
