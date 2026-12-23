/**
 * Turn the OSD snapshot into data-only SQL: plain INSERTs with the source's
 * own ids, one file per table in foreign-key order, plus `osd-data.sql` (all
 * of them in one file). How and when to load them is in ../README.md.
 *
 *   yarn osd:snapshot && yarn osd:sql
 *
 * Writes `source/osd-snapshot/sql/` beside the snapshot, outside the repo: the
 * files carry employees' names, emails and phone numbers. Reads no database.
 */
import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { SNAPSHOT_PATH, type OsdSnapshot, type Row } from './osd-snapshot';

const OUT_DIR = join(dirname(SNAPSHOT_PATH), 'sql');

const quote = (s: string): string => `'${s.replace(/'/g, "''")}'`;

/** One JSON value as a SQL literal; untyped literals take the target column's type on INSERT. */
export function lit(value: unknown): string {
  if (value === null || value === undefined) return 'NULL';
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  if (typeof value === 'number') return String(value);
  if (Array.isArray(value)) {
    return quote(`{${value.map((e) => `"${String(e).replace(/["\\]/g, '\\$&')}"`).join(',')}}`);
  }
  if (typeof value === 'object') return quote(JSON.stringify(value));
  return quote(String(value));
}

/** `INSERT … VALUES` with every column the rows carry; `raw` replaces a column with a SQL expression. */
export function insert(table: string, rows: Row[], raw: Record<string, string> = {}, tail = ''): string {
  if (!rows.length) return `-- ${table}: no rows\n`;
  const columns = [...new Set([...Object.keys(rows[0]), ...Object.keys(raw)])];
  const values = rows.map(
    (row) => `  (${columns.map((c) => (c in raw ? raw[c] : lit(row[c]))).join(', ')})`,
  );
  return `INSERT INTO "${table}" (${columns.map((c) => `"${c}"`).join(', ')}) VALUES\n${values.join(',\n')}${tail ? `\n${tail}` : ''};\n`;
}

function parentsFirst(units: Row[]): Row[] {
  const placed = new Set<unknown>();
  const ordered: Row[] = [];
  let pending = units;
  while (pending.length) {
    const ready = pending.filter((u) => !u.parentId || placed.has(u.parentId));
    if (!ready.length) throw new Error('org_units: a parentId points outside the snapshot.');
    for (const unit of ready) placed.add(unit.id);
    ordered.push(...ready);
    pending = pending.filter((u) => !ready.includes(u));
  }
  return ordered;
}

/** The local admin as rows; ids are fixed when the files are generated. */
function adminRows(companyId: string, rootUnitId: string | null, adminRoleId: string, systemRoleId: string, now: string) {
  const userId = randomUUID();
  return {
    user: { id: userId, keycloakId: 'pending:admin', username: 'admin', email: 'admin@osd.local', displayName: 'ผู้ดูแลระบบ', status: 'ACTIVE', primaryCompanyId: companyId, orgUnitId: rootUnitId, createdAt: now, updatedAt: now },
    membership: { id: randomUUID(), userId, companyId, isPrimary: true, orgUnitId: rootUnitId, createdAt: now },
    userRole: { id: randomUUID(), userId, roleId: adminRoleId, companyId, source: 'MANUAL', grantedAt: now },
    systemUserRole: { id: randomUUID(), userId, roleId: systemRoleId, grantedAt: now },
    audit: { id: randomUUID(), eventType: 'role.granted', companyId, actorUsername: 'osd-data (sql)', resourceType: 'user', resourceId: userId, after: { username: 'admin', role: 'admin', companies: ['OSD'], systemRole: 'system_admin' }, createdAt: now },
  };
}

function files(s: OsdSnapshot): [string, string][] {
  const { raw } = s;
  const companyId = String(raw.company.id);
  const root = s.orgUnits.find((u) => u.kind === 'COMPANY' && !u.parentId);
  const roleId = (code: string, company: string | null): string => {
    const role = raw.roles.find((r) => r.code === code && r.companyId === company);
    if (!role) throw new Error(`role ${code} is not in the snapshot`);
    return String(role.id);
  };
  const admin = adminRows(companyId, root ? String(root.id) : null, roleId('admin', companyId), roleId('system_admin', null), s.exportedAt);
  const withCompany = (rows: Row[]): Row[] => rows.map((r) => ({ ...r, companyId }));
  const managers = s.orgUnits.filter((u) => u.managerUserId);

  return [
    ['01-companies.sql', insert('companies', [raw.company])],
    ['02-permissions.sql', `-- migrations already insert some of these codes\n` + insert('permissions', raw.permissions, {}, 'ON CONFLICT (code) DO NOTHING')],
    ['03-org-units.sql', `-- heads are filled by 05, after the people exist\n` + insert('org_units', withCompany(parentsFirst(s.orgUnits)).map((u) => ({ ...u, managerUserId: null })))],
    ['04-users.sql', insert('users', [...s.users.map((u) => ({ ...u, primaryCompanyId: companyId })), admin.user])],
    ['05-org-unit-managers.sql', managers.length
      ? managers.map((u) => `UPDATE "org_units" SET "managerUserId" = ${lit(u.managerUserId)} WHERE "id" = ${lit(u.id)};`).join('\n') + '\n'
      : '-- no heads\n'],
    ['06-org-closure.sql', insert('org_closure', raw.orgClosure)],
    ['07-user-companies.sql', insert('user_companies', [...withCompany(s.memberships), admin.membership])],
    ['08-roles.sql', insert('roles', raw.roles)],
    // `receiver` without `request.sensitive.read`: no OSD type has an `x-sensitive` field, and the pair
    // blocks an admin from holding receiver (separation-of-duties) — what 22b removed on prod, 14 Dec 2026.
    ['09-role-permissions.sql', insert('role_permissions', raw.rolePermissions.filter(
      (p) => !(String(p.roleId) === roleId('receiver', companyId) && p.permissionCode === 'request.sensitive.read'),
    ))],
    ['10-user-roles.sql', insert('user_roles', [...raw.userRoles, admin.userRole])],
    ['11-system-user-roles.sql', insert('system_user_roles', [...raw.systemUserRoles, admin.systemUserRole])],
    ['12-org-unit-scopes.sql', insert('org_unit_scopes', withCompany(s.orgUnitScopes))],
    ['13-user-permission-overrides.sql', insert('user_permission_overrides', withCompany(s.permissionOverrides))],
    ['14-hr.sql',
      insert('hr_leave_types', withCompany(s.hrLeaveTypes)) +
      insert('hr_skills', s.hrSkills.map((k) => ({ ...k, companyId: k.companyId ? companyId : null }))) +
      insert('hr_internal_activities', s.hrInternalActivities)],
    ['15-audit-admin.sql', insert('audit_logs', [admin.audit])],
  ];
}

function main(): void {
  // JSON.parse is untyped; the file is the one osd-snapshot-export.ts wrote from this type.
  const snapshot = JSON.parse(readFileSync(SNAPSHOT_PATH, 'utf-8')) as OsdSnapshot;
  const out = files(snapshot);

  rmSync(OUT_DIR, { recursive: true, force: true });
  mkdirSync(OUT_DIR, { recursive: true });
  const header = `-- OSD data, exported ${snapshot.exportedAt} (yarn osd:sql). Load order: ../README.md\n`;
  for (const [name, sql] of out) writeFileSync(join(OUT_DIR, name), header + sql);
  writeFileSync(join(OUT_DIR, 'osd-data.sql'), header + out.map(([name, sql]) => `-- ${name}\n${sql}`).join('\n'));

  console.log(`Wrote ${out.length} files + osd-data.sql to ${OUT_DIR}`);
}

if (require.main === module) main();
