import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { AppError, PrismaTransactionService } from '@request-management/share';
import type { Principal } from '@request-management/share';
import { HANDLERS, handlerFor } from './handlers';
import type {
  AppendMigrationRowsDto,
  CreateMigrationJobDto,
  MigrationRowsQueryDto,
  StartMigrationJobDto,
} from './migration.dto';
import {
  MigrationJobRepository,
  MigrationJobRowRepository,
} from './migration.repositories';
import { MigrationRunnerService } from './migration-runner.service';

/** เพดานแถวต่อไฟล์ — ไฟล์ใหญ่สุดของ Service-D (บรรทัดใบเสนอราคา) มีราว 6 หมื่นแถว. */
export const MAX_ROWS_PER_JOB = 200_000;
/** งานที่ขึ้นว่ากำลังทำ แต่ไม่อยู่ในโปรเซสนี้และไม่ขยับนานเท่านี้ ถือว่าค้าง. */
const STALLED_AFTER_MS = 60_000;

interface JobRecord {
  id: string;
  companyId: string;
  kind: string;
  fileName: string;
  status: string;
  mode: string;
  fallbackOwnerUserId: string | null;
  totalRows: number;
  processedRows: number;
  createCount: number;
  skipCount: number;
  errorCount: number;
  warningCount: number;
  error: string | null;
  createdAt: Date;
  createdBy: string;
  startedAt: Date | null;
  finishedAt: Date | null;
  committedAt: Date | null;
  committedBy: string | null;
  updatedAt: Date;
}

/**
 * หน้า migrate ข้อมูลเดิม (14 ธ.ค. 2569) — งาน import หนึ่งงานต่อหนึ่งไฟล์:
 * สร้างงาน → ส่งแถวเป็นชุด → ตรวจ (dry_run) → เขียนจริง (commit) จากแถวชุดเดิม.
 * กติกาของแต่ละชนิดไฟล์อยู่ใน `handlers/`; docs/features/data-migration.md
 */
@Injectable()
export class MigrationJobsService {
  constructor(
    private readonly jobs: MigrationJobRepository,
    private readonly rows: MigrationJobRowRepository,
    private readonly runner: MigrationRunnerService,
    private readonly transactions: PrismaTransactionService,
  ) {}

  /** ชนิดไฟล์และคอลัมน์ — หน้าจอสร้างแม่แบบจากคำตอบนี้ จึงมีที่เดียวที่กำหนดคอลัมน์. */
  kinds() {
    return HANDLERS.map((handler, index) => ({
      kind: handler.kind,
      order: index + 1,
      after: handler.after,
      columns: handler.columns.map((column) => ({
        key: column.key,
        required: Boolean(column.required),
        type: column.type ?? 'text',
        values: column.values ?? [],
        example: column.example ?? '',
      })),
    }));
  }

  async list(actor: Principal) {
    const found = (await this.jobs.findMany({
      where: { companyId: actor.activeCompanyId },
      orderBy: { createdAt: 'desc' },
      take: 100,
    })) as JobRecord[];
    return Promise.all(found.map((job) => this.present(job)));
  }

  async get(actor: Principal, id: string) {
    return this.present(await this.require(actor, id));
  }

  async create(actor: Principal, dto: CreateMigrationJobDto) {
    if (!handlerFor(dto.kind)) {
      throw new AppError('VALIDATION_FAILED', 'ไม่รู้จักชนิดไฟล์นี้', [
        { field: 'kind', reason: 'unknown' },
      ]);
    }
    const fallbackOwnerUserId = await this.fallbackOwner(
      actor.activeCompanyId,
      dto.fallback_owner,
    );
    const job = await this.jobs.create({
      data: {
        companyId: actor.activeCompanyId,
        kind: dto.kind,
        fileName: dto.file_name.trim(),
        fallbackOwnerUserId,
        createdBy: actor.userId,
      },
    });
    return this.present(job);
  }

  async appendRows(actor: Principal, id: string, dto: AppendMigrationRowsDto) {
    const job = await this.require(actor, id);
    if (job.status !== 'uploading') {
      throw new AppError(
        'CONFLICT',
        'งานนี้เริ่มตรวจแล้ว เพิ่มแถวไม่ได้ — สร้างงานใหม่จากไฟล์ที่แก้แล้ว',
      );
    }
    if (job.totalRows + dto.rows.length > MAX_ROWS_PER_JOB) {
      throw new AppError(
        'VALIDATION_FAILED',
        `ไฟล์หนึ่งรับได้ไม่เกิน ${MAX_ROWS_PER_JOB.toLocaleString('en-US')} แถว — แบ่งไฟล์แล้วนำเข้าทีละส่วน`,
      );
    }
    const added = await this.transactions.execute(async (db) => {
      const result = await db.migrationJobRow.createMany({
        data: dto.rows.map((row) => ({
          jobId: job.id,
          rowNo: row.row_no,
          data: row.data,
        })),
        // ส่งชุดเดิมซ้ำ (เครือข่ายสะดุดแล้วลองใหม่) ต้องไม่ได้แถวซ้ำ
        skipDuplicates: true,
      });
      await db.migrationJob.update({
        where: { id: job.id },
        data: { totalRows: { increment: result.count } },
      });
      return result.count;
    });
    return { added, totalRows: job.totalRows + added };
  }

  async start(actor: Principal, id: string, dto: StartMigrationJobDto) {
    const job = await this.settle(await this.require(actor, id));
    if (!job.totalRows) {
      throw new AppError('CONFLICT', 'งานนี้ยังไม่มีแถว — อัปโหลดไฟล์ก่อน');
    }
    if (job.status === 'queued' || job.status === 'running') {
      throw new AppError('CONFLICT', 'งานนี้กำลังทำอยู่');
    }
    if (job.status === 'committed') {
      throw new AppError('CONFLICT', 'งานนี้นำเข้าเสร็จแล้ว');
    }
    if (dto.mode === 'commit') {
      // เขียนจริงได้เมื่อตรวจจบแล้ว หรือเป็นการทำต่อจาก commit ที่หยุดกลางทาง
      const resumable =
        job.mode === 'commit' &&
        (job.status === 'failed' || job.status === 'cancelled');
      if (job.status !== 'checked' && !resumable) {
        throw new AppError(
          'CONFLICT',
          'ต้องตรวจไฟล์ (dry run) ให้จบก่อนนำเข้าจริง',
        );
      }
      if (job.status === 'checked' && !job.createCount) {
        throw new AppError(
          'CONFLICT',
          'ไม่มีแถวที่จะนำเข้า — ดูรายงานแล้วแก้ไฟล์',
        );
      }
    }
    const queued = await this.jobs.update({
      where: { id: job.id },
      data: { status: 'queued', mode: dto.mode, error: null },
    });
    this.runner.enqueue(job.id, {
      userId: actor.userId,
      username: actor.username,
      displayName: actor.displayName,
    });
    return this.present(queued);
  }

  async cancel(actor: Principal, id: string) {
    const job = await this.settle(await this.require(actor, id));
    if (job.status === 'queued' || job.status === 'running') {
      // ตัวประมวลผลหยุดเองที่จุดตรวจถัดไป แล้วเขียนสถานะ cancelled
      this.runner.requestCancel(job.id);
      return this.present(job);
    }
    if (job.status === 'committed') {
      throw new AppError('CONFLICT', 'งานนี้นำเข้าเสร็จแล้ว ยกเลิกไม่ได้');
    }
    const cancelled = await this.jobs.update({
      where: { id: job.id },
      data: { status: 'cancelled', finishedAt: new Date() },
    });
    return this.present(cancelled);
  }

  async rowsOf(actor: Principal, id: string, query: MigrationRowsQueryDto) {
    const job = await this.require(actor, id);
    const page = query.page ?? 1;
    const pageSize = query.page_size ?? 50;
    const where: Prisma.MigrationJobRowWhereInput = {
      jobId: job.id,
      ...(query.filter === 'warning'
        ? { NOT: { warnings: { isEmpty: true } } }
        : query.filter
          ? { action: query.filter }
          : {}),
    };
    const [total, items] = await Promise.all([
      this.rows.count({ where }),
      this.rows.findMany({
        where,
        orderBy: { rowNo: 'asc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
        select: {
          rowNo: true,
          data: true,
          action: true,
          reasons: true,
          warnings: true,
          recordId: true,
        },
      }),
    ]);
    return { page, pageSize, total, items };
  }

  // --- helpers -----------------------------------------------------------------

  private async require(actor: Principal, id: string): Promise<JobRecord> {
    const job = await this.jobs.findFirst({
      where: { id, companyId: actor.activeCompanyId },
    });
    if (!job) throw new AppError('NOT_FOUND', 'ไม่พบงานนำเข้าที่ระบุ');
    return job;
  }

  /** งานที่โปรเซสดับระหว่างทำ: เขียนสถานะ failed เพื่อให้เริ่มใหม่ได้. */
  private async settle(job: JobRecord): Promise<JobRecord> {
    if (!this.stalled(job)) return job;
    return await this.jobs.update({
      where: { id: job.id },
      data: {
        status: 'failed',
        finishedAt: new Date(),
        error:
          'งานหยุดกลางทาง (ระบบเริ่มใหม่ระหว่างทำ) — กดเริ่มอีกครั้งเพื่อทำต่อ',
      },
    });
  }

  private stalled(job: JobRecord): boolean {
    return (
      (job.status === 'queued' || job.status === 'running') &&
      !this.runner.isActive(job.id) &&
      Date.now() - job.updatedAt.getTime() > STALLED_AFTER_MS
    );
  }

  private async fallbackOwner(
    companyId: string,
    value: string | undefined,
  ): Promise<string | null> {
    const wanted = (value ?? '').trim();
    if (!wanted) return null;
    const user = await this.transactions.execute((db) =>
      db.user.findFirst({
        where: {
          companies: { some: { companyId } },
          OR: [
            { username: { equals: wanted, mode: 'insensitive' } },
            { email: { equals: wanted, mode: 'insensitive' } },
          ],
        },
        select: { id: true },
      }),
    );
    if (!user) {
      throw new AppError(
        'VALIDATION_FAILED',
        'ไม่พบผู้รับแทนในบริษัทนี้ (ระบุ username หรืออีเมล)',
        [{ field: 'fallback_owner', reason: 'not_found' }],
      );
    }
    return user.id;
  }

  private async present(job: JobRecord) {
    const settled = await this.settle(job);
    return {
      id: settled.id,
      kind: settled.kind,
      fileName: settled.fileName,
      status: settled.status,
      mode: settled.mode,
      hasFallbackOwner: Boolean(settled.fallbackOwnerUserId),
      totalRows: settled.totalRows,
      processedRows: settled.processedRows,
      summary: {
        create: settled.createCount,
        skip: settled.skipCount,
        error: settled.errorCount,
        warning: settled.warningCount,
      },
      error: settled.error,
      createdAt: settled.createdAt,
      startedAt: settled.startedAt,
      finishedAt: settled.finishedAt,
      committedAt: settled.committedAt,
    };
  }
}
