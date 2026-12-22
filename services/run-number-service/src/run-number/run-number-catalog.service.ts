import { Injectable } from '@nestjs/common';
import {
  FILE_DOC_TYPE,
  RUN_NUMBER_AREAS,
  RUN_NUMBER_DEFAULT_USED,
  RUN_NUMBER_GROUPS,
  fallbackFormatOf,
  periodKeyOf,
  type Principal,
  type RunNumberDocType,
  type RunNumberEntry,
  type RunNumberFormat,
} from '@request-management/share';
import {
  AuditLogRepository,
  RunNumberCounterRepository,
  RunNumberSettingRepository,
} from './run-number.repository';
import type { RunNumberSettingRow } from './run-number-settings.service';

const OUTAGE_WINDOW_MS = 7 * 24 * 3600_000;
const OUTAGE_LIST_LIMIT = 20;

interface CounterRow {
  readonly docType: string;
  readonly scopeKey: string;
  readonly periodKey: string;
}

/** รูปแบบที่ใช้ออกเลขอยู่จริงตอนนี้ และมาจากไหน. */
export interface CatalogFormat extends RunNumberFormat {
  /** `setting` = มีคนตั้งไว้ · `default` = ค่าเริ่มต้นในโค้ด. */
  readonly source: 'setting' | 'default';
}

export interface CatalogRow {
  readonly docType: RunNumberDocType;
  readonly scopeKey: string;
  /** แถวใน `run_number_settings` — `null` คือบันทึกครั้งแรกต้องสร้างแถว. */
  readonly settingId: string | null;
  /** `null` = ยังไม่ตั้ง (เกิดกับไฟล์เท่านั้น). */
  readonly format: CatalogFormat | null;
  /** รอบปัจจุบันออกเลขไปแล้ว — เลขเริ่มต้นจึงไม่มีผลกับรอบนี้. */
  readonly issuedThisPeriod: boolean;
}

export interface CatalogEntry extends CatalogRow {
  readonly label: string;
  /** รูปแบบที่ตั้งเฉพาะประเภทคำขอไว้ก่อนหน้า. */
  readonly overrides: readonly CatalogRow[];
}

export interface CatalogGroup {
  readonly code: string;
  readonly label: string;
  readonly entries: readonly CatalogEntry[];
}

export interface CatalogArea {
  readonly code: string;
  readonly label: string;
  readonly groups: readonly CatalogGroup[];
}

export interface RunNumberCatalog {
  readonly areas: readonly CatalogArea[];
  /** เลข default ที่ออกตอนระบบเลขรันล่มใน 7 วันล่าสุด ใหม่สุดก่อน. */
  readonly outage: {
    readonly count: number;
    readonly latest: readonly { number: string; at: Date }[];
  };
  /** แถวที่บันทึกไว้แต่ไม่มีจุดไหนใช้ เช่นขอบเขตของชนิดที่ไม่มีประเภทย่อย. */
  readonly unused: readonly RunNumberSettingRow[];
}

/** หน้าตั้งค่าแสดงทุกกลุ่มเสมอ ไม่ใช่เฉพาะแถวที่เคยมีคนตั้ง. */
@Injectable()
export class RunNumberCatalogService {
  constructor(
    private readonly settings: RunNumberSettingRepository,
    private readonly counters: RunNumberCounterRepository,
    private readonly auditLogs: AuditLogRepository,
  ) {}

  async catalog(actor: Principal, now = new Date()): Promise<RunNumberCatalog> {
    const companyId = actor.activeCompanyId;
    const rows = (await this.settings.findMany({
      where: { companyId },
      orderBy: [{ docType: 'asc' }, { scopeKey: 'asc' }],
    })) as RunNumberSettingRow[];
    const counters = (await this.counters.findMany({
      where: { companyId },
      select: { docType: true, scopeKey: true, periodKey: true },
    })) as CounterRow[];
    const used = new Set<string>();

    const rowOf = (docType: RunNumberDocType, scopeKey: string): CatalogRow => {
      const setting = rows.find(
        (row) => row.docType === docType && row.scopeKey === scopeKey,
      );
      if (setting) used.add(setting.id);
      const format = formatOf(docType, setting);

      return {
        docType,
        scopeKey,
        settingId: setting?.id ?? null,
        format,
        issuedThisPeriod:
          format !== null &&
          counters.some(
            (counter) =>
              counter.docType === docType &&
              // แถว `*` ของเลขเอกสารครอบทุกประเภท ตัวนับจึงอยู่ใต้รหัสประเภท
              (counter.scopeKey === scopeKey || scopeKey === '*') &&
              counter.periodKey === periodKeyOf(format.resetPeriod, now),
          ),
      };
    };

    const entryOf = (entry: RunNumberEntry): CatalogEntry => ({
      ...rowOf(entry.docType, entry.scopeKey),
      label: entry.label,
      overrides: entry.perRequestType
        ? rows
            .filter(
              (row) =>
                row.docType === entry.docType &&
                row.scopeKey !== entry.scopeKey,
            )
            .map((row) => rowOf(entry.docType, row.scopeKey))
        : [],
    });

    const areas = Object.entries(RUN_NUMBER_AREAS).map(([code, label]) => ({
      code,
      label,
      groups: RUN_NUMBER_GROUPS.filter((group) => group.area === code).map(
        (group) => ({
          code: group.code,
          label: group.label,
          entries: group.entries.map(entryOf),
        }),
      ),
    }));

    return {
      areas,
      outage: await this.outage(companyId, now),
      unused: rows.filter((row) => !used.has(row.id)),
    };
  }

  private async outage(
    companyId: string,
    now: Date,
  ): Promise<RunNumberCatalog['outage']> {
    const where = {
      companyId,
      eventType: RUN_NUMBER_DEFAULT_USED,
      createdAt: { gte: new Date(now.getTime() - OUTAGE_WINDOW_MS) },
    };
    const [count, latest] = await Promise.all([
      this.auditLogs.count({ where }),
      this.auditLogs.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        take: OUTAGE_LIST_LIMIT,
        select: { resourceId: true, createdAt: true },
      }) as Promise<{ resourceId: string | null; createdAt: Date }[]>,
    ]);

    return {
      count,
      latest: latest.map((row) => ({
        number: row.resourceId ?? '',
        at: row.createdAt,
      })),
    };
  }
}

/** แถวที่ปิดไว้ถูกข้ามตอนออกเลข (`RunNumberService.resolve`) ที่นี่จึงข้ามด้วย. */
function formatOf(
  docType: RunNumberDocType,
  setting: RunNumberSettingRow | undefined,
): CatalogFormat | null {
  if (setting?.active) {
    return {
      pattern: setting.pattern,
      seqPadding: setting.seqPadding,
      startNumber: setting.startNumber,
      resetPeriod: setting.resetPeriod,
      source: 'setting',
    };
  }
  if (docType === FILE_DOC_TYPE) return null;

  const fallback = fallbackFormatOf(docType);
  return fallback ? { ...fallback, source: 'default' } : null;
}
