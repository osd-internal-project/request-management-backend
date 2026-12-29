import type { RequestSeverity, SlaCoverage, SlaStart } from '@prisma/client';
import { readSeverityTargets, type SeverityTargets } from './severity';

/**
 * The type's SLA as it stood at the first submit, kept on `SlaClock.terms`
 * (S3, 28 ธ.ค. 2569): an admin editing the type does not touch running work.
 *
 * Only the type's own levels. A contract's or an entitlement's (CD-151, CD-240)
 * are read live, and so are the working hours, the holidays, the warning lead
 * time and the escalation tiers.
 */
export interface ClockTerms {
  /** The flat budget in working hours; null = the type had no SLA. */
  readonly hours: number | null;
  readonly coverage: SlaCoverage;
  readonly startsAt: SlaStart;
  /** A case type's targets per severity; null for any other type. */
  readonly targets: SeverityTargets | null;
  /** When the clock was first set — a fixed deadline's share used counts from here. */
  readonly since: string;
}

const COVERAGES: readonly unknown[] = [
  'H24X7',
  'H8X7',
  'H8X5',
] satisfies SlaCoverage[];

/** The stored JSON, or null for a clock from before 28 ธ.ค. 2569. */
export function readTerms(value: unknown): ClockTerms | null {
  if (!value || typeof value !== 'object') return null;
  const row = value as Record<string, unknown>;
  if (!COVERAGES.includes(row.coverage)) return null;
  return {
    hours: typeof row.hours === 'number' ? row.hours : null,
    coverage: row.coverage as SlaCoverage,
    startsAt: row.startsAt === 'SUBMIT' ? 'SUBMIT' : 'RECEIVE',
    targets: readSeverityTargets(row.targets),
    since: String(row.since),
  };
}

/** What a request is given to be answered and finished in. */
export interface ClockBudget {
  readonly hours: number | null;
  readonly responseHours: number | null;
  /** From a severity (a case, a contract, an entitlement): วันที่ต้องการ does not apply. */
  readonly bySeverity: boolean;
}

export function severityBudget(
  targets: SeverityTargets,
  severity: RequestSeverity,
): ClockBudget {
  return {
    hours: targets[severity].resolutionHours,
    responseHours: targets[severity].responseHours,
    bySeverity: true,
  };
}
