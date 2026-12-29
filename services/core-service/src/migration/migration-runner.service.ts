import { Injectable, Logger } from '@nestjs/common';
import { PrismaTransactionService } from '@request-management/share';
import { handlerFor } from './handlers';
import {
  MigrationJobRepository,
  MigrationJobRowRepository,
} from './migration.repositories';
import type {
  KindHandler,
  MigrationActor,
  MigrationMode,
  RowContext,
  RowData,
  RowOutcome,
} from './migration.types';

interface JobRow {
  id: string;
  companyId: string;
  kind: string;
  mode: string;
  fallbackOwnerUserId: string | null;
}

interface StagedRow {
  id: string;
  rowNo: number;
  data: unknown;
}

const PAGE = 500;
const PROGRESS_EVERY = 100;

/**
 * ตัวประมวลผลงาน migrate — ทำทีละงานในโปรเซสนี้ (งานถัดไปต่อคิว) และทำทีละแถว
 * แถวละ transaction: แถวที่ผิดถูกรายงานแล้วไปต่อ ไม่ลากแถวที่ดีให้ล้มตาม.
 *
 * ไม่มี timer และไม่กวาดหางานเอง: งานเริ่มเมื่อผู้ใช้กดเริ่มเท่านั้น. ถ้าโปรเซสดับระหว่างทำ
 * `MigrationJobsService` จะเห็นว่างานไม่อยู่ในโปรเซสนี้แล้วและเปิดให้เริ่มใหม่ — รันซ้ำได้
 * เพราะทุกตัวรับข้ามแถวที่เคยสร้างไปแล้ว (migration_refs).
 */
@Injectable()
export class MigrationRunnerService {
  private readonly logger = new Logger(MigrationRunnerService.name);
  private chain: Promise<void> = Promise.resolve();
  private readonly active = new Set<string>();
  private readonly cancelRequested = new Set<string>();

  constructor(
    private readonly jobs: MigrationJobRepository,
    private readonly rows: MigrationJobRowRepository,
    private readonly transactions: PrismaTransactionService,
  ) {}

  isActive(jobId: string): boolean {
    return this.active.has(jobId);
  }

  requestCancel(jobId: string): boolean {
    if (!this.active.has(jobId)) return false;
    this.cancelRequested.add(jobId);
    return true;
  }

  /** ต่อคิวแล้วกลับทันที — หน้าจอถามความคืบหน้าเอง. */
  enqueue(jobId: string, actor: MigrationActor): void {
    this.active.add(jobId);
    this.chain = this.chain
      .then(() => this.run(jobId, actor))
      .catch((error: unknown) => {
        this.logger.error(
          `migration job ${jobId} crashed: ${message(error)}`,
          error instanceof Error ? error.stack : undefined,
        );
      })
      .finally(() => {
        this.active.delete(jobId);
        this.cancelRequested.delete(jobId);
      });
  }

  /** รอจนคิวว่าง — ใช้ในเทสต์. */
  idle(): Promise<void> {
    return this.chain;
  }

  private async run(jobId: string, actor: MigrationActor): Promise<void> {
    const job = (await this.jobs.findUnique({
      where: { id: jobId },
      select: {
        id: true,
        companyId: true,
        kind: true,
        mode: true,
        fallbackOwnerUserId: true,
      },
    })) as JobRow | null;
    if (!job) return;
    const handler = handlerFor(job.kind);
    if (!handler) {
      await this.fail(job.id, `ไม่รู้จักชนิดไฟล์ ${job.kind}`);
      return;
    }

    try {
      await this.process(job, handler, actor);
    } catch (error) {
      await this.fail(job.id, message(error));
      throw error;
    }
  }

  private async process(
    job: JobRow,
    handler: KindHandler,
    actor: MigrationActor,
  ): Promise<void> {
    const mode = job.mode as MigrationMode;
    const startedAt = new Date();
    await this.jobs.update({
      where: { id: job.id },
      data: {
        status: 'running',
        startedAt,
        finishedAt: null,
        error: null,
        processedRows: 0,
        createCount: 0,
        skipCount: 0,
        errorCount: 0,
        warningCount: 0,
      },
    });
    await this.rows.updateMany({
      where: { jobId: job.id },
      data: { action: null, reasons: [], warnings: [], recordId: null },
    });

    const companyCode = await this.transactions.execute(async (db) => {
      const company = await db.company.findUnique({
        where: { id: job.companyId },
        select: { code: true },
      });
      return company?.code ?? '';
    });

    // รอบสำรวจ: คีย์ของทุกแถว และแถวไหนต้องรอรอบสอง
    const fileKeys = new Set<string>();
    const second = new Set<string>();
    await this.eachPage(job.id, (page) => {
      for (const row of page) {
        const data = asData(row.data);
        const key = handler.keyOf(data);
        if (key) fileKeys.add(key);
        if (handler.passOf?.(data) === 1) second.add(row.id);
      }
      return Promise.resolve(true);
    });

    const ctx: RowContext = {
      jobId: job.id,
      mode,
      companyId: job.companyId,
      companyCode,
      actor,
      fallbackOwnerUserId: job.fallbackOwnerUserId,
      now: startedAt,
      fileKeys,
      seen: new Map(),
      state: new Map(),
    };
    const counts = { processed: 0, create: 0, skip: 0, error: 0, warning: 0 };
    let cancelled = false;

    // แถวที่ขอทำใหม่ (รอแถวอื่นในไฟล์) — วนจนไม่มีแถวใดคืบหน้า รอบสุดท้ายบันทึกผลตามจริง
    let deferred: StagedRow[] = [];
    const handle = async (row: StagedRow, last = false): Promise<boolean> => {
      const outcome = await this.one(handler, row, ctx);
      if (outcome.retry && !last) {
        deferred.push(row);
        return true;
      }
      await this.rows.update({
        where: { id: row.id },
        data: {
          action: outcome.action,
          reasons: [...(outcome.reasons ?? [])],
          warnings: [...(outcome.warnings ?? [])],
          recordId: outcome.recordId ?? null,
        },
      });
      counts.processed += 1;
      if (outcome.action === 'create') counts.create += 1;
      else if (outcome.action === 'skip_duplicate') counts.skip += 1;
      else counts.error += 1;
      if (outcome.warnings?.length) counts.warning += 1;

      if (counts.processed % PROGRESS_EVERY === 0) {
        await this.progress(job.id, counts);
        if (this.cancelRequested.has(job.id)) {
          cancelled = true;
          return false;
        }
      }
      return true;
    };

    for (const pass of [0, 1] as const) {
      if (cancelled || (pass === 1 && !second.size)) break;
      await this.eachPage(job.id, async (page) => {
        for (const row of page) {
          if (second.has(row.id) !== (pass === 1)) continue;
          if (!(await handle(row))) return false;
        }
        return true;
      });
    }

    while (deferred.length && !cancelled) {
      const round = deferred;
      deferred = [];
      for (const row of round) {
        if (!(await handle(row))) break;
      }
      if (deferred.length < round.length) continue;
      const stuck = deferred;
      deferred = [];
      for (const row of stuck) {
        if (!(await handle(row, true))) break;
      }
    }

    if (!cancelled && handler.finish) {
      const notes = await this.transactions.execute((db) =>
        handler.finish!(ctx, db),
      );
      for (const note of notes) {
        const row = (await this.rows.findUnique({
          where: { jobId_rowNo: { jobId: job.id, rowNo: note.rowNo } },
          select: { id: true, warnings: true },
        })) as { id: string; warnings: string[] } | null;
        if (!row) continue;
        if (!row.warnings.length) counts.warning += 1;
        await this.rows.update({
          where: { id: row.id },
          data: { warnings: [...row.warnings, note.warning] },
        });
      }
    }

    const finishedAt = new Date();
    const committed = mode === 'commit' && !cancelled;
    await this.transactions.execute(async (db) => {
      await db.migrationJob.update({
        where: { id: job.id },
        data: {
          status: cancelled ? 'cancelled' : committed ? 'committed' : 'checked',
          finishedAt,
          processedRows: counts.processed,
          createCount: counts.create,
          skipCount: counts.skip,
          errorCount: counts.error,
          warningCount: counts.warning,
          ...(committed
            ? { committedAt: finishedAt, committedBy: actor.userId }
            : {}),
        },
      });
      // commit ที่ถูกยกเลิกกลางทางก็เขียนไปแล้วบางส่วน — บันทึกทั้งสองกรณี
      if (mode === 'commit') {
        await db.auditLog.create({
          data: {
            eventType: cancelled
              ? 'migration.job.cancelled'
              : 'migration.job.committed',
            companyId: job.companyId,
            actorId: actor.userId,
            actorUsername: actor.username,
            resourceType: 'migration_job',
            resourceId: job.id,
            after: { kind: job.kind, ...counts },
          },
        });
      }
    });
  }

  /** หนึ่งแถว หนึ่ง transaction. error ที่ไม่คาดไว้กลายเป็นผลของแถว ไม่ใช่ของงาน. */
  private async one(
    handler: KindHandler,
    row: StagedRow,
    ctx: RowContext,
  ): Promise<RowOutcome> {
    try {
      return await this.transactions.execute((db) =>
        handler.process(asData(row.data), row.rowNo, ctx, db),
      );
    } catch (error) {
      // transaction ถูกย้อน: สิ่งที่ตัวรับจำไว้ระหว่างแถวนี้อาจชี้ไปยังเรคคอร์ดที่ไม่มีแล้ว
      for (const key of [...ctx.state.keys()]) {
        if (
          key.startsWith('ref:') ||
          key === 'customer' ||
          key.startsWith('warranty:')
        )
          ctx.state.delete(key);
      }
      this.logger.warn(
        `migration job ${ctx.jobId} row ${row.rowNo}: ${message(error)}`,
      );
      return {
        action: 'error',
        reasons: [`unexpected: ${message(error).slice(0, 300)}`],
      };
    }
  }

  /** ไล่แถวตามเลขแถวทีละหน้า; `visit` คืน false = หยุด. */
  private async eachPage(
    jobId: string,
    visit: (page: StagedRow[]) => Promise<boolean>,
  ): Promise<void> {
    let after = 0;
    for (;;) {
      const page = (await this.rows.findMany({
        where: { jobId, rowNo: { gt: after } },
        orderBy: { rowNo: 'asc' },
        take: PAGE,
        select: { id: true, rowNo: true, data: true },
      })) as StagedRow[];
      if (!page.length) return;
      if (!(await visit(page))) return;
      after = page[page.length - 1].rowNo;
    }
  }

  private async progress(
    jobId: string,
    counts: {
      processed: number;
      create: number;
      skip: number;
      error: number;
      warning: number;
    },
  ): Promise<void> {
    await this.jobs.update({
      where: { id: jobId },
      data: {
        processedRows: counts.processed,
        createCount: counts.create,
        skipCount: counts.skip,
        errorCount: counts.error,
        warningCount: counts.warning,
      },
    });
  }

  private async fail(jobId: string, reason: string): Promise<void> {
    await this.jobs.update({
      where: { id: jobId },
      data: {
        status: 'failed',
        finishedAt: new Date(),
        error: reason.slice(0, 1000),
      },
    });
  }
}

function asData(value: unknown): RowData {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    return {};
  }
  const out: Record<string, string> = {};
  for (const [key, cell] of Object.entries(value as Record<string, unknown>)) {
    if (cell === null || cell === undefined) continue;
    out[key] = typeof cell === 'string' ? cell : JSON.stringify(cell);
  }
  return out;
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
