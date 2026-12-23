import { AppError } from '@request-management/share';

/** One stage of a company's opportunity pipeline — `code` is what `opportunities.stage` keeps. */
export interface OpportunityStageOption {
  code: string;
  label: string;
  /** antd Tag colour name (`blue`, `gold`, `default`, …). */
  color: string;
  active: boolean;
}

/** The two closed stages. Every other code is an open stage. */
export const CLOSED_OPPORTUNITY_STAGES = ['won', 'lost'] as const;

/** Prisma filter for "still open" — use this instead of listing open codes. */
export const OPEN_OPPORTUNITY_STAGE_FILTER = {
  notIn: [...CLOSED_OPPORTUNITY_STAGES] as string[],
};

/**
 * Codes the code itself writes: the sales automation moves a deal to
 * `proposing` / `negotiating`, legacy rows sit at `qualifying`, and `won` /
 * `lost` are where a sale order and a loss end. They can be renamed and
 * reordered, never removed or switched off.
 */
export const SYSTEM_OPPORTUNITY_STAGES = [
  'qualifying',
  'proposing',
  'negotiating',
  'won',
  'lost',
] as const;

/** The list a company starts with (23 ธ.ค. 2569, sales team's list). */
export const DEFAULT_OPPORTUNITY_STAGES: readonly OpportunityStageOption[] = [
  { code: 'new', label: 'New', color: 'default', active: true },
  { code: 'qualifying', label: 'Qualify', color: 'cyan', active: true },
  {
    code: 'assign_presales',
    label: 'Assign to Presales',
    color: 'purple',
    active: true,
  },
  {
    code: 'value_proposition',
    label: 'Value proposition',
    color: 'geekblue',
    active: true,
  },
  { code: 'proposing', label: 'Convert to Quote', color: 'blue', active: true },
  { code: 'negotiating', label: 'Negotiation', color: 'gold', active: true },
  { code: 'won', label: 'Closed win', color: 'green', active: true },
  { code: 'lost', label: 'Closed lost', color: 'red', active: true },
];

const CODE_PATTERN = /^[a-z][a-z0-9_]{0,39}$/;

export function isOpenOpportunityStage(code: string): boolean {
  return !(CLOSED_OPPORTUNITY_STAGES as readonly string[]).includes(code);
}

function isSystem(code: string): boolean {
  return (SYSTEM_OPPORTUNITY_STAGES as readonly string[]).includes(code);
}

/**
 * What is saved, as it applies — nothing saved (or an empty list) = the
 * defaults. A system stage missing from a saved list is put back at the end,
 * so the code never writes a stage the screens cannot name.
 */
export function opportunityStagesOf(saved: unknown): OpportunityStageOption[] {
  if (!Array.isArray(saved) || saved.length === 0) {
    return DEFAULT_OPPORTUNITY_STAGES.map((row) => ({ ...row }));
  }

  const rows = saved
    .filter(
      (
        row,
      ): row is {
        code: string;
        label: string;
        color?: unknown;
        active?: unknown;
      } =>
        typeof row === 'object' &&
        row !== null &&
        typeof (row as { code?: unknown }).code === 'string' &&
        typeof (row as { label?: unknown }).label === 'string',
    )
    .map((row) => ({
      code: row.code,
      label: row.label,
      color: typeof row.color === 'string' && row.color ? row.color : 'default',
      active: isSystem(row.code) || row.active !== false,
    }));

  for (const code of SYSTEM_OPPORTUNITY_STAGES) {
    if (rows.some((row) => row.code === code)) continue;
    const fallback = DEFAULT_OPPORTUNITY_STAGES.find(
      (row) => row.code === code,
    );
    if (fallback) rows.push({ ...fallback });
  }

  return rows;
}

/** Where a new opportunity starts: the first open stage that is switched on. */
export function startingOpportunityStage(
  stages: readonly OpportunityStageOption[],
): string {
  return (
    stages.find((row) => row.active && isOpenOpportunityStage(row.code))
      ?.code ?? 'qualifying'
  );
}

/**
 * True when `from` is an open stage listed before `to` — the sales automation
 * only ever moves a deal forward. A code the list does not know never moves.
 */
export function isEarlierOpportunityStage(
  stages: readonly OpportunityStageOption[],
  from: string,
  to: string,
): boolean {
  if (!isOpenOpportunityStage(from)) return false;
  const fromIndex = stages.findIndex((row) => row.code === from);
  const toIndex = stages.findIndex((row) => row.code === to);

  return fromIndex >= 0 && toIndex >= 0 && fromIndex < toIndex;
}

/**
 * The whole list as the admin screen sends it (it replaces the saved one):
 * codes lowercased, each once, in the order given, system stages all present.
 */
export function cleanOpportunityStages(
  input: readonly {
    code: string;
    label: string;
    color?: string;
    active?: boolean;
  }[],
): OpportunityStageOption[] {
  const seen = new Set<string>();

  const rows = input.map((row, index) => {
    const code = row.code.trim().toLowerCase();
    const label = row.label.trim();

    if (!CODE_PATTERN.test(code)) {
      throw new AppError(
        'VALIDATION_FAILED',
        'รหัสสถานะต้องเป็น a–z, 0–9 หรือ _ ขึ้นต้นด้วยตัวอักษร เช่น value_proposition',
        [{ field: `opportunity_stages.${index}.code`, reason: row.code }],
      );
    }
    if (!label) {
      throw new AppError('VALIDATION_FAILED', 'ต้องระบุชื่อสถานะ', [
        { field: `opportunity_stages.${index}.label`, reason: 'required' },
      ]);
    }
    if (seen.has(code)) {
      throw new AppError('VALIDATION_FAILED', 'รหัสสถานะซ้ำกัน', [
        { field: `opportunity_stages.${index}.code`, reason: code },
      ]);
    }
    seen.add(code);

    return {
      code,
      label,
      color: row.color?.trim() || 'default',
      // a system stage cannot be switched off — the code still writes it
      active: isSystem(code) || row.active !== false,
    };
  });

  const missing = SYSTEM_OPPORTUNITY_STAGES.find((code) => !seen.has(code));
  if (missing) {
    throw new AppError(
      'VALIDATION_FAILED',
      'สถานะระบบลบไม่ได้ — เปลี่ยนชื่อหรือสลับลำดับได้',
      [{ field: 'opportunity_stages', reason: missing }],
    );
  }

  return rows;
}
