import { AppError } from '@request-management/share';

/** One choice of a Lead's "แหล่งที่มา" — `code` is what `leads.sourceCode` keeps. */
export interface LeadSourceOption {
  code: string;
  label: string;
  active: boolean;
}

/**
 * The list a company starts with (17 ธ.ค. 2569, user's list). `event` keeps
 * its code: the sales dashboards and campaign events count Leads by it.
 */
export const DEFAULT_LEAD_SOURCES: readonly LeadSourceOption[] = [
  { code: 'website', label: 'Website', active: true },
  { code: 'facebook', label: 'Facebook', active: true },
  { code: 'google-ads', label: 'Google Ads', active: true },
  { code: 'line-oa', label: 'Line OA', active: true },
  { code: 'call-center', label: 'Call Center', active: true },
  { code: 'referral', label: 'Referral', active: true },
  { code: 'direct-sales', label: 'Direct Sales', active: true },
  { code: 'partner-end-user', label: 'Partner (end user)', active: true },
  { code: 'partner-reseller', label: 'Partner (reseller)', active: true },
  { code: 'import-excel', label: 'Import Excel', active: true },
  { code: 'event', label: 'Event', active: true },
];

/** Same shape as an API key's channel code, plus `_` (`target_account`, `web_form`). */
const CODE_PATTERN = /^[a-z0-9][a-z0-9_-]{0,63}$/;

/** What is saved, as it applies — nothing saved (or an empty list) = the defaults. */
export function leadSourcesOf(saved: unknown): LeadSourceOption[] {
  if (!Array.isArray(saved) || saved.length === 0) {
    return DEFAULT_LEAD_SOURCES.map((row) => ({ ...row }));
  }

  return saved
    .filter(
      (row): row is { code: string; label: string; active?: unknown } =>
        typeof row === 'object' &&
        row !== null &&
        typeof (row as { code?: unknown }).code === 'string' &&
        typeof (row as { label?: unknown }).label === 'string',
    )
    .map((row) => ({
      code: row.code,
      label: row.label,
      active: row.active !== false,
    }));
}

/**
 * The whole list as the admin screen sends it (it replaces the saved one):
 * codes lowercased, each once, in the order given.
 */
export function cleanLeadSources(
  input: readonly { code: string; label: string; active?: boolean }[],
): LeadSourceOption[] {
  const seen = new Set<string>();

  return input.map((row, index) => {
    const code = row.code.trim().toLowerCase();
    const label = row.label.trim();

    if (!CODE_PATTERN.test(code)) {
      throw new AppError(
        'VALIDATION_FAILED',
        'รหัสแหล่งที่มาต้องเป็นตัวพิมพ์เล็ก ตัวเลข ขีด หรือขีดล่าง เช่น line-oa',
        [{ field: `lead_sources.${index}.code`, reason: row.code }],
      );
    }
    if (!label) {
      throw new AppError('VALIDATION_FAILED', 'ต้องระบุชื่อแหล่งที่มา', [
        { field: `lead_sources.${index}.label`, reason: 'required' },
      ]);
    }
    if (seen.has(code)) {
      throw new AppError('VALIDATION_FAILED', 'รหัสแหล่งที่มาซ้ำกัน', [
        { field: `lead_sources.${index}.code`, reason: code },
      ]);
    }
    seen.add(code);

    return { code, label, active: row.active !== false };
  });
}
