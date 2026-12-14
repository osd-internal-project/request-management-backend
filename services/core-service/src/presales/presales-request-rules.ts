import { readBound } from '../requests/form-binding';

/** The `x-options-source` name the request form uses to pick a project type. */
export const PROJECT_TYPE_SOURCE = 'presales_project_types';

/** The `x-bind` target: a field tagged `presales.title` feeds the Pre-Sales index. */
export const PRESALES_BIND_TARGET = 'presales';

/** Without these the Inbox cannot list, sort or route a request. */
export const REQUIRED_PRESALES_BINDINGS = [
  'title',
  'project_type',
  'priority',
  'required_date',
] as const;

/** Where each fact sits in a form that carries no `x-bind` tag. */
const FALLBACK_KEYS = {
  title: 'title',
  project_type: 'project_type',
  priority: 'priority',
  customer_budget: 'customer_budget',
  expected_close_date: 'expected_close_date',
  required_date: 'required_date',
} as const;

export const PRESALES_PRIORITIES = ['LOW', 'MEDIUM', 'HIGH', 'URGENT'] as const;
export type PresalesPriority = (typeof PRESALES_PRIORITIES)[number];

/** A form choice is its own label, so the form's words map to the code here. */
export const PRIORITY_LABELS: Readonly<Record<PresalesPriority, string>> = {
  LOW: 'ต่ำ',
  MEDIUM: 'ปานกลาง',
  HIGH: 'สูง',
  URGENT: 'เร่งด่วน',
};

export interface PresalesFacts {
  readonly title: string;
  readonly projectTypeCode: string | null;
  readonly projectTypeName: string | null;
  readonly priority: PresalesPriority | null;
  /** Two decimals, as text — exact for a Decimal column. */
  readonly customerBudget: string | null;
  readonly expectedCloseDate: Date | null;
  readonly requiredDate: Date | null;
}

/** `"NETWORK"` or `"NETWORK - Network"` → the code, as the form stores a pick. */
export function projectTypeCodeOf(value: string): string {
  return value.split(' - ')[0].trim();
}

/** What Pre-Sales filters and sorts on, read from a request's form. */
export function presalesFactsOf(
  schema: unknown,
  formData: unknown,
): PresalesFacts {
  const bound = readBound(
    schema,
    formData,
    PRESALES_BIND_TARGET,
    FALLBACK_KEYS,
  );
  const projectType = textOf(bound.project_type);
  const [, ...nameParts] = projectType.split(' - ');
  return {
    title: textOf(bound.title),
    projectTypeCode: projectType ? projectTypeCodeOf(projectType) : null,
    projectTypeName: nameParts.join(' - ').trim() || null,
    priority: priorityOf(bound.priority),
    customerBudget: budgetOf(bound.customer_budget),
    expectedCloseDate: dateOf(bound.expected_close_date),
    requiredDate: dateOf(bound.required_date),
  };
}

function textOf(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function priorityOf(value: unknown): PresalesPriority | null {
  const text = textOf(value);
  const byLabel = PRESALES_PRIORITIES.find(
    (code) => PRIORITY_LABELS[code] === text,
  );
  if (byLabel) return byLabel;
  return (
    PRESALES_PRIORITIES.find((code) => code === text.toUpperCase()) ?? null
  );
}

function budgetOf(value: unknown): string | null {
  const amount =
    typeof value === 'number'
      ? value
      : typeof value === 'string' && value.trim()
        ? Number(value.replace(/,/g, ''))
        : NaN;
  return Number.isFinite(amount) && amount >= 0 ? amount.toFixed(2) : null;
}

/** `YYYY-MM-DD` only — the shape `submit-rules.ts` accepts for a date field. */
function dateOf(value: unknown): Date | null {
  const text = textOf(value);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return null;
  const date = new Date(`${text}T00:00:00.000Z`);
  return Number.isNaN(date.getTime()) ||
    date.toISOString().slice(0, 10) !== text
    ? null
    : date;
}
