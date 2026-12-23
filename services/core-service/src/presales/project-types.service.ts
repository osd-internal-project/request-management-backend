import { Injectable, OnModuleInit } from '@nestjs/common';
import {
  AppError,
  AuditWriter,
  PrismaTransactionService,
  auditActor,
} from '@request-management/share';
import type { Principal, TxOption } from '@request-management/share';
import type { PresalesProjectType } from '@prisma/client';
import { FormOptionSources } from '../requests/form-option-sources';
import {
  PROJECT_TYPE_SOURCE,
  projectTypeCodeOf,
} from './presales-request-rules';
import type {
  CreateProjectTypeDto,
  ListProjectTypesQueryDto,
  UpdateProjectTypeDto,
} from './project-types.dto';
import { PresalesProjectTypeRepository } from './solution.repositories';

/**
 * CD-297 ประเภทโครงการ: the list a Pre-Sales request picks from. Rows are
 * closed, never deleted — submitted requests still name them.
 */
@Injectable()
export class ProjectTypesService implements OnModuleInit {
  constructor(
    private readonly projectTypes: PresalesProjectTypeRepository,
    private readonly optionSources: FormOptionSources,
    private readonly audit: AuditWriter,
    private readonly transactions: PrismaTransactionService,
  ) {}

  onModuleInit(): void {
    this.optionSources.register({
      name: PROJECT_TYPE_SOURCE,
      label: 'รายการประเภทโครงการ',
      unknownValues: (companyId, values) =>
        this.unknownCodes(companyId, values),
    });
  }

  list(actor: Principal, query: ListProjectTypesQueryDto) {
    return this.projectTypes.findMany({
      where: {
        companyId: actor.activeCompanyId,
        ...(query.include_inactive ? {} : { active: true }),
      },
      orderBy: [{ sortOrder: 'asc' }, { code: 'asc' }],
      take: 500,
    });
  }

  async create(actor: Principal, dto: CreateProjectTypeDto) {
    const companyId = actor.activeCompanyId;
    const code = dto.code.trim();
    const taken = await this.projectTypes.findFirst({
      where: { companyId, code },
    });
    if (taken) {
      throw new AppError('CONFLICT', `มีประเภทโครงการรหัส ${code} อยู่แล้ว`, [
        { field: 'code', reason: code },
      ]);
    }
    return this.transactions.execute(async (prisma) => {
      const row = await this.projectTypes.create(
        {
          data: {
            companyId,
            code,
            name: dto.name.trim(),
            sortOrder: dto.sort_order ?? 0,
            createdBy: actor.userId,
          },
        },
        { prisma },
      );
      await this.record(actor, 'presales_project_type.created', row, null, {
        prisma,
      });
      return row;
    });
  }

  async update(actor: Principal, id: string, dto: UpdateProjectTypeDto) {
    const before = await this.projectTypes.findFirst({
      where: { id, companyId: actor.activeCompanyId },
    });
    // SCOPE-03: another company's row answers 404.
    if (!before) throw new AppError('NOT_FOUND', 'ไม่พบประเภทโครงการที่ระบุ');
    return this.transactions.execute(async (prisma) => {
      const row = await this.projectTypes.update(
        {
          where: { id },
          data: {
            ...(dto.name !== undefined ? { name: dto.name.trim() } : {}),
            ...(dto.sort_order !== undefined
              ? { sortOrder: dto.sort_order }
              : {}),
            ...(dto.active !== undefined ? { active: dto.active } : {}),
            updatedBy: actor.userId,
          },
        },
        { prisma },
      );
      await this.record(actor, 'presales_project_type.updated', row, before, {
        prisma,
      });
      return row;
    });
  }

  /** `"NETWORK"` or `"NETWORK - Network"` → whatever is not an active code of this company. */
  async unknownCodes(
    companyId: string,
    values: readonly string[],
  ): Promise<string[]> {
    const found = await this.projectTypes.findMany({
      where: {
        companyId,
        active: true,
        code: { in: values.map(projectTypeCodeOf) },
      },
      select: { code: true },
    });
    const known = new Set(found.map((row) => row.code));
    return values.filter((value) => !known.has(projectTypeCodeOf(value)));
  }

  private record(
    actor: Principal,
    eventType: string,
    row: PresalesProjectType,
    before: PresalesProjectType | null,
    option: TxOption,
  ) {
    const view = (r: PresalesProjectType) => ({
      code: r.code,
      name: r.name,
      sortOrder: r.sortOrder,
      active: r.active,
    });
    return this.audit.record(
      {
        eventType,
        companyId: actor.activeCompanyId,
        ...auditActor(actor),
        resourceType: 'presales_project_type',
        resourceId: row.id,
        ...(before ? { before: view(before) } : {}),
        after: view(row),
      },
      option,
    );
  }
}
