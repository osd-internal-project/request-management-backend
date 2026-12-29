import type { Prisma } from '@prisma/client';
import type { TQueryClient } from '@request-management/share';

/** ชนิดไฟล์ของหน้า migrate — ลำดับในรายการคือลำดับที่ควร import. */
export const MIGRATION_KINDS = [
  'customers',
  'customer_contacts',
  'customer_locations',
  'contracts',
  'opportunities',
  'quotations',
  'quotation_lines',
  'sale_orders',
  'sale_order_lines',
  'projects',
  'assets',
  'leads',
  'activities',
] as const;
export type MigrationKind = (typeof MIGRATION_KINDS)[number];

/** สิ่งที่ `migration_refs.entity` เก็บ. */
export type MigrationEntity =
  | 'customer'
  | 'customer_contact'
  | 'customer_location'
  | 'contract'
  | 'opportunity'
  | 'quotation'
  | 'sale_order'
  | 'project'
  | 'asset'
  | 'lead'
  | 'activity';

export type MigrationMode = 'dry_run' | 'commit';
export type RowAction = 'create' | 'skip_duplicate' | 'error';

/** ทุกค่าในแถวมาจากเซลล์ของไฟล์ — เป็นข้อความเสมอ ตัวรับแปลงเอง. */
export type RowData = Readonly<Record<string, string | undefined>>;

export interface ColumnSpec {
  readonly key: string;
  readonly required?: boolean;
  /** text | date | datetime | number | boolean | enum — บอกหน้าจอว่าจะจัดรูปเซลล์อย่างไร. */
  readonly type?: 'text' | 'date' | 'datetime' | 'number' | 'boolean' | 'enum';
  readonly values?: readonly string[];
  /** ตัวอย่างในแถวแรกของแม่แบบ. */
  readonly example?: string;
}

export interface RowOutcome {
  readonly action: RowAction;
  /** `field: code` — หน้าจอแปลเป็นข้อความ. */
  readonly reasons?: readonly string[];
  readonly warnings?: readonly string[];
  readonly recordId?: string | null;
  /**
   * แถวนี้ยังทำไม่ได้เพราะรอแถวอื่นในไฟล์เดียวกัน (เช่น สาขาของสาขา) — ตัวประมวลผล
   * จะทำซ้ำหลังแถวที่เหลือ และบันทึกผลนี้ก็ต่อเมื่อไม่มีแถวใดคืบหน้าอีกแล้ว.
   * ตัวรับต้องคืนค่านี้ก่อนจดอะไรลง `ctx.seen`.
   */
  readonly retry?: boolean;
}

export interface MigrationActor {
  readonly userId: string;
  readonly username: string;
  readonly displayName: string;
}

/** สิ่งที่ตัวรับใช้ร่วมกันตลอดหนึ่งรอบของงาน. cache อยู่ที่นี่ ไม่ข้ามงาน. */
export interface RowContext {
  readonly jobId: string;
  readonly mode: MigrationMode;
  readonly companyId: string;
  readonly companyCode: string;
  readonly actor: MigrationActor;
  readonly fallbackOwnerUserId: string | null;
  readonly now: Date;
  /** คีย์ของทุกแถวในไฟล์ (ก่อนประมวลผล) — ใช้ตรวจการอ้างถึงแถวอื่นในไฟล์เดียวกันตอน dry run. */
  readonly fileKeys: ReadonlySet<string>;
  /** คีย์ → เลขแถวแรกที่ใช้คีย์นั้นในรอบนี้. */
  readonly seen: Map<string, number>;
  /** ที่เก็บของตัวรับเอง (cache, ยอดสะสม). */
  readonly state: Map<string, unknown>;
}

export interface FinishNote {
  readonly rowNo: number;
  readonly warning: string;
}

export interface KindHandler {
  readonly kind: MigrationKind;
  readonly columns: readonly ColumnSpec[];
  /** ชนิดที่ควร import ก่อน — หน้าจอใช้เตือน ไม่บังคับ. */
  readonly after: readonly MigrationKind[];
  /** คีย์ของแถว (รหัสเดิม) — ว่าง = แถวไม่มีคีย์ (จะถูกรายงานโดย `process`). */
  keyOf(row: RowData): string;
  /** 0 = รอบแรก, 1 = รอบสอง (แถวที่อ้างแถวอื่นในไฟล์เดียวกัน). */
  passOf?(row: RowData): 0 | 1;
  process(
    row: RowData,
    rowNo: number,
    ctx: RowContext,
    db: TQueryClient,
  ): Promise<RowOutcome>;
  /** หลังครบทุกแถว — คำเตือนระดับเอกสาร (เช่น ยอดหัวไม่เท่าผลรวมบรรทัด). */
  finish?(ctx: RowContext, db: TQueryClient): Promise<readonly FinishNote[]>;
}

export type Json = Prisma.InputJsonValue;
