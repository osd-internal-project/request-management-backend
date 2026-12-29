import { isDeepStrictEqual } from 'node:util';
import type { RequestStatus } from '@prisma/client';

/**
 * Statuses where the requester edits a request that has already been sent
 * (user decision 14 ธ.ค. 2569). `draft` and `returned` were always editable.
 * `pending_approval` is editable too (29 ธ.ค. 2569) but is not listed: it depends on
 * whose data the round judges (`judgedDataOf`), and the approver is asked again.
 */
export const REQUESTER_LIVE_EDIT: readonly RequestStatus[] = [
  'submitted',
  'in_progress',
  'on_hold',
];

/**
 * Statuses where whoever carries the work edits the receiver form and the work files.
 * `completed` waits for the requester to close it (types with no ladder), so the
 * team may still correct its result until then — and the requester is told.
 */
export const RECEIVER_LIVE_EDIT: readonly RequestStatus[] = [
  'in_progress',
  'on_hold',
  'completed',
];

/**
 * Why a field cannot change once the request is sent. `computed` is shown, not
 * enforced: the server recomputes it on every save.
 */
export type LockReason = 'bound' | 'approval_condition' | 'computed';

/** Whose data an edit touched: the request's (form, files) or the work's (Phase 3). */
export type EditSide = 'requester' | 'receiver';

/** One form answer that changed. A sensitive field records its name only. */
export interface FieldChange {
  readonly field: string;
  readonly title: string;
  readonly before?: unknown;
  readonly after?: unknown;
  readonly sensitive?: true;
}

type JsonObject = Record<string, unknown>;

const isObject = (value: unknown): value is JsonObject =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

function propertiesOf(schema: unknown): JsonObject {
  return isObject(schema) && isObject(schema.properties)
    ? schema.properties
    : {};
}

function hasBind(property: unknown): boolean {
  if (!isObject(property)) return false;
  if (typeof property['x-bind'] === 'string') return true;
  return Object.values(propertiesOf(property.items)).some(
    (cell) => isObject(cell) && typeof cell['x-bind'] === 'string',
  );
}

/**
 * The form fields nobody may change after submit, each with its reason.
 * `moduleFields` are the keys another module reads (tagged or by legacy name);
 * `conditionFields` are those an approval ladder or a flow exit tests.
 * `lockTagged` false: `moduleFields` already says which tagged fields were read.
 */
export function lockedFieldsOf(
  schema: unknown,
  moduleFields: readonly string[],
  conditionFields: readonly string[],
  { lockTagged = true }: { readonly lockTagged?: boolean } = {},
): Record<string, LockReason> {
  const locked: Record<string, LockReason> = {};
  for (const [key, property] of Object.entries(propertiesOf(schema))) {
    if ((lockTagged && hasBind(property)) || moduleFields.includes(key)) {
      locked[key] = 'bound';
    } else if (conditionFields.includes(key)) {
      locked[key] = 'approval_condition';
    } else if (isObject(property) && property['x-computed'] !== undefined) {
      locked[key] = 'computed';
    }
  }
  return locked;
}

/** Top-level answers that differ between two versions of a form. */
export function formChanges(
  schema: unknown,
  before: unknown,
  after: unknown,
): FieldChange[] {
  const properties = propertiesOf(schema);
  const old = isObject(before) ? before : {};
  const next = isObject(after) ? after : {};

  return [...new Set([...Object.keys(old), ...Object.keys(next)])]
    .filter((field) => !isDeepStrictEqual(old[field], next[field]))
    .map((field) => {
      const property = properties[field];
      const title =
        isObject(property) && typeof property.title === 'string'
          ? property.title
          : field;
      return isObject(property) && property['x-sensitive'] === true
        ? { field, title, sensitive: true as const }
        : { field, title, before: old[field], after: next[field] };
    });
}
