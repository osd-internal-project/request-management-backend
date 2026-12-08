/**
 * Load OSD's real org chart, people, rights and HR master data from the file
 * `osd-snapshot-export.ts` wrote, and create the local `admin`.
 *
 *   DATABASE_URL=<empty target> OSD_SEED_ALLOW=1 yarn osd:seed
 *
 * Empty databases only: run after `migrate deploy` + `yarn prisma:seed`, and it
 * refuses if OSD already has org units or members. One transaction — any
 * failure leaves the target as it was.
 *
 * `admin` gets keycloakId `pending:admin`; the first login as `admin` re-keys
 * it onto the real subject (UsersRepository.upsertFromClaims matches username).
 */
import { readFileSync } from 'node:fs';
import { Prisma, PrismaClient } from '@prisma/client';
import { COMPANY_CODE, SNAPSHOT_PATH, type OsdSnapshot, type Row } from './osd-snapshot';
import { ensureSystemAdminRole, SYSTEM_ADMIN_ROLE_CODE } from './system-role';

const prisma = new PrismaClient();

const ADMIN = {
  username: 'admin',
  email: 'admin@osd.local',
  keycloakId: 'pending:admin',
  displayName: 'ผู้ดูแลระบบ',
  roleCode: 'admin',
};

type Tx = Prisma.TransactionClient;

function describeTarget(): string {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL is not set.');
  return url.slice(url.lastIndexOf('@') + 1).split('?')[0]; // host:port/db — no credentials
}

function readSnapshot(): OsdSnapshot {
  // JSON.parse is untyped; the file is the one osd-snapshot-export.ts wrote from this type.
  return JSON.parse(readFileSync(SNAPSHOT_PATH, 'utf-8')) as OsdSnapshot;
}

/** Parents before children, so every `parentId` already exists when its row is inserted. */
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

async function assertEmptyTarget(tx: Tx, snapshot: OsdSnapshot): Promise<{ companyId: string; roleId: Map<string, string> }> {
  const company = await tx.company.findUnique({ where: { code: COMPANY_CODE } });
  if (!company) throw new Error(`No ${COMPANY_CODE} company — run \`yarn prisma:seed\` first.`);

  const [units, members] = await Promise.all([
    tx.orgUnit.count({ where: { companyId: company.id } }),
    tx.userCompany.count({ where: { companyId: company.id } }),
  ]);
  if (units || members) {
    throw new Error(
      `${COMPANY_CODE} is not empty (org units ${units}, members ${members}) — this seed is for an empty database only.`,
    );
  }

  const codes = [...new Set([...snapshot.rolePermissions, ...snapshot.userRoles].map((r) => r.roleCode))];
  const roles = await tx.role.findMany({ where: { companyId: company.id, code: { in: codes } } });
  const missing = codes.filter((code) => !roles.some((r) => r.code === code));
  if (missing.length) {
    throw new Error(`Roles missing in ${COMPANY_CODE}: ${missing.join(', ')} — run \`yarn prisma:seed\` first.`);
  }
  return { companyId: company.id, roleId: new Map(roles.map((r) => [r.code, r.id])) };
}

/** Same closure rebuild as seed.ts `seedOrgTree` and OrgService after an edit. */
async function rebuildClosure(tx: Tx, companyId: string): Promise<number> {
  const nodes = await tx.orgUnit.findMany({ where: { companyId }, select: { id: true, parentId: true } });
  await tx.orgClosure.deleteMany({ where: { ancestor: { companyId } } });

  const parentOf = new Map(nodes.map((n) => [n.id, n.parentId]));
  const rows: { ancestorId: string; descendantId: string; depth: number }[] = [];
  for (const node of nodes) {
    let depth = 0;
    let current: string | null = node.id;
    while (current) {
      rows.push({ ancestorId: current, descendantId: node.id, depth });
      current = parentOf.get(current) ?? null;
      depth += 1;
    }
  }
  await tx.orgClosure.createMany({ data: rows });
  return rows.length;
}

async function seedPeopleAndRights(tx: Tx, s: OsdSnapshot, companyId: string, roleId: Map<string, string>): Promise<Record<string, number>> {
  // Snapshot rows are these tables' own columns (osd-snapshot-export.ts); only companyId is re-pointed.
  const units = parentsFirst(s.orgUnits).map((u) => ({ ...u, companyId, managerUserId: null }));
  for (const unit of units) {
    await tx.orgUnit.create({ data: unit as Prisma.OrgUnitUncheckedCreateInput });
  }

  await tx.user.createMany({
    data: s.users.map((u) => ({ ...u, primaryCompanyId: companyId })) as Prisma.UserCreateManyInput[],
  });

  let managers = 0;
  for (const unit of s.orgUnits) {
    if (typeof unit.managerUserId !== 'string' || typeof unit.id !== 'string') continue;
    await tx.orgUnit.update({ where: { id: unit.id }, data: { managerUserId: unit.managerUserId } });
    managers += 1;
  }

  const closure = await rebuildClosure(tx, companyId);

  await tx.userCompany.createMany({
    data: s.memberships.map((m) => ({ ...m, companyId })) as Prisma.UserCompanyCreateManyInput[],
  });

  // The permission catalog is code; a code dropped since the export cannot be granted.
  const known = new Set((await tx.permission.findMany({ select: { code: true } })).map((p) => p.code));
  const grants = s.rolePermissions.filter((p) => known.has(p.permissionCode));
  const skipped = s.rolePermissions.filter((p) => !known.has(p.permissionCode));
  if (skipped.length) {
    console.warn(`  skipped ${skipped.length} unknown permission(s): ${skipped.map((p) => `${p.roleCode}:${p.permissionCode}`).join(', ')}`);
  }
  const seededRoleIds = [...new Set(s.rolePermissions.map((p) => p.roleCode))].map((code) => roleId.get(code) ?? '');
  await tx.rolePermission.deleteMany({ where: { roleId: { in: seededRoleIds } } });
  await tx.rolePermission.createMany({
    data: grants.map((p) => ({ roleId: roleId.get(p.roleCode) ?? '', permissionCode: p.permissionCode })),
  });

  await tx.userRole.createMany({
    data: s.userRoles.map((r) => ({
      userId: r.userId,
      roleId: roleId.get(r.roleCode) ?? '',
      companyId,
      source: 'MANUAL' as const,
      grantedAt: r.grantedAt,
    })),
  });

  const systemRoleId = await ensureSystemAdminRole(tx);
  const systemGrants = s.systemUserRoles.filter((r) => r.roleCode === SYSTEM_ADMIN_ROLE_CODE);
  await tx.systemUserRole.createMany({ data: systemGrants.map((r) => ({ userId: r.userId, roleId: systemRoleId })) });

  await tx.orgUnitScope.createMany({
    data: s.orgUnitScopes.map((r) => ({ ...r, companyId })) as Prisma.OrgUnitScopeCreateManyInput[],
  });
  await tx.userPermissionOverride.createMany({
    data: s.permissionOverrides.map((r) => ({ ...r, companyId })) as Prisma.UserPermissionOverrideCreateManyInput[],
  });

  return {
    org_units: units.length,
    managers,
    org_closure: closure,
    users: s.users.length,
    user_companies: s.memberships.length,
    role_permissions: grants.length,
    user_roles: s.userRoles.length,
    system_user_roles: systemGrants.length,
    org_unit_scopes: s.orgUnitScopes.length,
    user_permission_overrides: s.permissionOverrides.length,
  };
}

/** prisma:seed already wrote default leave types / skills / activities; the snapshot's values win. */
async function seedHrMaster(tx: Tx, s: OsdSnapshot, companyId: string): Promise<Record<string, number>> {
  for (const t of s.hrLeaveTypes) {
    const data = { name: String(t.name), annualDays: String(t.annualDays), sortOrder: Number(t.sortOrder), active: Boolean(t.active) };
    await tx.hrLeaveType.upsert({
      where: { companyId_code: { companyId, code: String(t.code) } },
      update: data,
      create: { ...data, companyId, code: String(t.code) },
    });
  }
  for (const k of s.hrSkills) {
    const data = {
      name: String(k.name),
      category: String(k.category),
      sortOrder: Number(k.sortOrder),
      active: Boolean(k.active),
      companyId: k.companyId ? companyId : null,
    };
    await tx.hrSkill.upsert({ where: { code: String(k.code) }, update: data, create: { ...data, code: String(k.code) } });
  }
  for (const a of s.hrInternalActivities) {
    const data = { name: String(a.name), sortOrder: Number(a.sortOrder), active: Boolean(a.active) };
    await tx.hrInternalActivity.upsert({ where: { code: String(a.code) }, update: data, create: { ...data, code: String(a.code) } });
  }
  return {
    hr_leave_types: s.hrLeaveTypes.length,
    hr_skills: s.hrSkills.length,
    hr_internal_activities: s.hrInternalActivities.length,
  };
}

/** Mirrors grant-admin.ts, except the profile is made ahead of the first login. */
async function seedAdmin(tx: Tx, companyId: string, roleId: Map<string, string>): Promise<void> {
  const root = await tx.orgUnit.findFirst({ where: { companyId, kind: 'COMPANY', parentId: null } });
  const adminRoleId = roleId.get(ADMIN.roleCode) ?? (await tx.role.findUniqueOrThrow({
    where: { companyId_code: { companyId, code: ADMIN.roleCode } },
  })).id;

  const user = await tx.user.create({
    data: {
      keycloakId: ADMIN.keycloakId,
      username: ADMIN.username,
      email: ADMIN.email,
      displayName: ADMIN.displayName,
      primaryCompanyId: companyId,
      orgUnitId: root?.id ?? null,
    },
  });
  await tx.userCompany.create({ data: { userId: user.id, companyId, isPrimary: true, orgUnitId: root?.id ?? null } });
  await tx.userRole.create({ data: { userId: user.id, roleId: adminRoleId, companyId, source: 'MANUAL' } });
  await tx.systemUserRole.create({ data: { userId: user.id, roleId: await ensureSystemAdminRole(tx) } });

  // The first admin grant is itself auditable (ROLE-05), as in grant-admin.ts.
  await tx.auditLog.create({
    data: {
      eventType: 'role.granted',
      companyId,
      actorUsername: 'osd:seed (cli)',
      resourceType: 'user',
      resourceId: user.id,
      after: {
        username: ADMIN.username,
        role: ADMIN.roleCode,
        companies: [COMPANY_CODE],
        systemRole: SYSTEM_ADMIN_ROLE_CODE,
      } as Prisma.InputJsonValue,
    },
  });
}

async function main(): Promise<void> {
  if (process.env.OSD_SEED_ALLOW !== '1') {
    throw new Error('Refusing to run without OSD_SEED_ALLOW=1 — this writes real employees into the target.');
  }
  console.log(`Target: ${describeTarget()}`);
  const snapshot = readSnapshot();
  console.log(`Snapshot: ${SNAPSHOT_PATH} (exported ${snapshot.exportedAt})`);

  const counts = await prisma.$transaction(
    async (tx) => {
      const { companyId, roleId } = await assertEmptyTarget(tx, snapshot);
      const people = await seedPeopleAndRights(tx, snapshot, companyId, roleId);
      const hr = await seedHrMaster(tx, snapshot, companyId);
      await seedAdmin(tx, companyId, roleId);
      return { ...people, ...hr, admin: 1 };
    },
    { timeout: 120_000 },
  );

  for (const [table, n] of Object.entries(counts)) console.log(`  ${table}: ${n}`);
  console.log('Done.');
}

main()
  .catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  })
  .finally(() => void prisma.$disconnect());
