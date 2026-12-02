/**
 * OSD's real org chart, people, rights and HR master data, carried from one
 * database into an empty one: `osd-snapshot-export.ts` writes it,
 * `seed-osd.ts` loads it.
 *
 * The file holds employees' names, emails and phone numbers, so it lives
 * outside this repository, beside `source/extracted` (see request-log-source.ts).
 */
import { resolve } from 'node:path';

export const SNAPSHOT_PATH = resolve(
  __dirname,
  '../../../source/osd-snapshot/osd-snapshot.json',
);

export const COMPANY_CODE = 'OSD';

/** Test-only roles: `uat_superadmin` must never reach production (AGENTS.md); `crm-teaster` is a tester's role. */
export const EXCLUDED_ROLE_CODES: readonly string[] = [
  'uat_superadmin',
  'crm-teaster',
];

/**
 * Only company mailboxes are real people. This one rule drops the sim cohort
 * (`@osd.example`), the UAT accounts (`@uat.local`) and personal/vendor test mail.
 */
export function isRealEmployee(email: string | null | undefined): boolean {
  return !!email && /@(osd\.co\.th|mbizconsultant\.com)$/i.test(email);
}

/** sim-osd writes every row it creates under a `sim-` id (sim-osd/ids.ts); config it invented is not OSD's (user, 27 Nov 2026). */
export function isSimRow(row: { id: string }): boolean {
  return row.id.startsWith('sim-');
}

/** A table's rows as Prisma returned them, JSON-serialised (Date → ISO, Decimal → string). */
export type Row = Record<string, unknown>;

export interface OsdSnapshot {
  readonly exportedAt: string;
  /** company-scoped rows carry no `companyId`; the loader writes the target's. */
  readonly orgUnits: Row[];
  readonly users: Row[];
  readonly memberships: Row[];
  readonly rolePermissions: { roleCode: string; permissionCode: string }[];
  readonly userRoles: { userId: string; roleCode: string; grantedAt: string }[];
  readonly systemUserRoles: { userId: string; roleCode: string }[];
  readonly orgUnitScopes: Row[];
  readonly permissionOverrides: Row[];
  readonly hrLevels: Row[];
  readonly hrWorkTypes: Row[];
  readonly hrLeaveTypes: Row[];
  readonly hrLaborRates: (Row & { levelCode: string | null; workTypeCode: string | null })[];
  readonly hrSkills: Row[];
  readonly hrInternalActivities: Row[];
  /** Raw rows with their source ids, for the data-only SQL (`osd:sql`). */
  readonly raw: {
    company: Row;
    roles: Row[]; // OSD's kept roles + the system roles
    rolePermissions: Row[];
    permissions: Row[];
    userRoles: Row[];
    systemUserRoles: Row[];
    orgClosure: Row[];
  };
}
