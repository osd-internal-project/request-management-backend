/**
 * Export OSD's real org chart, people, rights and HR master data to a JSON file
 * that `seed-osd.ts` loads into an empty database.
 *
 *   DATABASE_URL=<source> yarn osd:snapshot
 *
 * Read-only: everything runs in one `READ ONLY` transaction, so the source
 * database cannot be written even by mistake. Test accounts are dropped here
 * (`isRealEmployee`), and every pointer at one becomes null.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { PrismaClient } from '@prisma/client';
import {
  COMPANY_CODE,
  EXCLUDED_ROLE_CODES,
  SNAPSHOT_PATH,
  isRealEmployee,
  isSimRow,
  type OsdSnapshot,
  type Row,
} from './osd-snapshot';

const prisma = new PrismaClient();

/** Audit-ish text columns the sim filled with its own actor; a dangling `sim-*` name would print as nobody. */
const ACTOR_COLUMNS = ['createdBy', 'updatedBy', 'suspendedBy', 'revokedBy'];

function scrubActors<T extends Row>(row: T): T {
  const copy: Row = { ...row };
  for (const key of ACTOR_COLUMNS) {
    const value = copy[key];
    if (typeof value === 'string' && value.startsWith('sim-')) copy[key] = null;
  }
  return copy as T; // same keys as the input, only values nulled
}

function withoutCompany<T extends { companyId?: unknown }>(row: T): Omit<T, 'companyId'> {
  const { companyId: _dropped, ...rest } = row;
  return rest;
}

function describeTarget(): string {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL is not set.');
  const at = url.slice(url.lastIndexOf('@') + 1).split('?')[0];
  return at; // host:port/db — no credentials
}

async function exportSnapshot(): Promise<OsdSnapshot> {
  return prisma.$transaction(
    async (tx) => {
      await tx.$executeRaw`SET TRANSACTION READ ONLY`;

      const company = await tx.company.findUnique({ where: { code: COMPANY_CODE } });
      if (!company) throw new Error(`Company ${COMPANY_CODE} not found in the source.`);
      const companyId = company.id;

      const memberships = await tx.userCompany.findMany({ where: { companyId } });
      const users = (
        await tx.user.findMany({ where: { id: { in: memberships.map((m) => m.userId) } } })
      ).filter((u) => isRealEmployee(u.email));
      const real = new Set(users.map((u) => u.id));
      const realOrNull = (id: string | null): string | null => (id && real.has(id) ? id : null);
      const unitOf = new Map(memberships.map((m) => [m.userId, m.orgUnitId]));

      const orgUnits = await tx.orgUnit.findMany({ where: { companyId } });
      const roles = await tx.role.findMany({
        where: { companyId, code: { notIn: [...EXCLUDED_ROLE_CODES] } },
      });
      const roleCode = new Map(roles.map((r) => [r.id, r.code]));
      const rolePermissions = await tx.rolePermission.findMany({
        where: { roleId: { in: roles.map((r) => r.id) } },
      });
      const userRoles = await tx.userRole.findMany({
        where: { companyId, roleId: { in: roles.map((r) => r.id) }, userId: { in: [...real] } },
      });
      const systemRoles = await tx.role.findMany({ where: { companyId: null } });
      const systemRoleCode = new Map(systemRoles.map((r) => [r.id, r.code]));
      const systemUserRoles = await tx.systemUserRole.findMany({
        where: { userId: { in: [...real] }, roleId: { in: systemRoles.map((r) => r.id) } },
      });
      const scopes = (await tx.orgUnitScope.findMany({ where: { companyId } })).filter(
        (s) =>
          (!s.viewerUserId || real.has(s.viewerUserId)) &&
          (!s.targetUserId || real.has(s.targetUserId)),
      );
      const overrides = await tx.userPermissionOverride.findMany({
        where: { companyId, userId: { in: [...real] } },
      });

      const notSim = <T extends { id: string }>(rows: T[]): T[] => rows.filter((r) => !isSimRow(r));
      const hrLevels = notSim(await tx.hrLevel.findMany({ where: { companyId } }));
      const hrWorkTypes = notSim(await tx.hrWorkType.findMany({ where: { companyId } }));
      const levelCode = new Map(hrLevels.map((l) => [l.id, l.code]));
      const workTypeCode = new Map(hrWorkTypes.map((w) => [w.id, w.code]));
      const hrLaborRates = notSim(
        await tx.hrLaborRate.findMany({ where: { companyId, deletedAt: null } }),
      );

      return {
        exportedAt: new Date().toISOString(),
        orgUnits: orgUnits.map((u) =>
          scrubActors({ ...withoutCompany(u), managerUserId: realOrNull(u.managerUserId) }),
        ),
        users: users.map((u) =>
          scrubActors({
            ...u,
            supervisorUserId: realOrNull(u.supervisorUserId),
            orgUnitId: unitOf.get(u.id) ?? null,
            // Other companies are not in the target; the loader points these at its OSD.
            primaryCompanyId: null,
            lastCompanyId: null,
          }),
        ),
        memberships: memberships.filter((m) => real.has(m.userId)).map((m) => withoutCompany(m)),
        rolePermissions: rolePermissions.map((p) => ({
          roleCode: roleCode.get(p.roleId) ?? '',
          permissionCode: p.permissionCode,
        })),
        userRoles: userRoles.map((r) => ({
          userId: r.userId,
          roleCode: roleCode.get(r.roleId) ?? '',
          grantedAt: r.grantedAt.toISOString(),
        })),
        systemUserRoles: systemUserRoles.map((r) => ({
          userId: r.userId,
          roleCode: systemRoleCode.get(r.roleId) ?? '',
        })),
        orgUnitScopes: scopes.map((s) => scrubActors(withoutCompany(s))),
        permissionOverrides: overrides.map((o) =>
          scrubActors({ ...withoutCompany(o), grantedByUserId: realOrNull(o.grantedByUserId) }),
        ),
        hrLevels: hrLevels.map((l) => withoutCompany(l)),
        hrWorkTypes: hrWorkTypes.map((w) => withoutCompany(w)),
        hrLeaveTypes: notSim(await tx.hrLeaveType.findMany({ where: { companyId } })).map((t) =>
          withoutCompany(t),
        ),
        hrLaborRates: hrLaborRates.map((r) => ({
          ...scrubActors(withoutCompany(r)),
          levelCode: r.levelId ? (levelCode.get(r.levelId) ?? null) : null,
          workTypeCode: r.workTypeId ? (workTypeCode.get(r.workTypeId) ?? null) : null,
        })),
        hrSkills: notSim(
          await tx.hrSkill.findMany({ where: { OR: [{ companyId: null }, { companyId }] } }),
        ),
        hrInternalActivities: notSim(await tx.hrInternalActivity.findMany()),
        raw: await (async () => {
          const allRoles = [...roles, ...systemRoles];
          const rolePerms = await tx.rolePermission.findMany({
            where: { roleId: { in: allRoles.map((r) => r.id) } },
          });
          const codes = [...new Set([...rolePerms.map((p) => p.permissionCode), ...overrides.map((o) => o.permissionCode)])];
          return {
            company,
            roles: allRoles,
            rolePermissions: rolePerms,
            permissions: await tx.permission.findMany({ where: { code: { in: codes } } }),
            userRoles: userRoles.map((r) => ({ ...r, grantedByUserId: realOrNull(r.grantedByUserId) })),
            systemUserRoles: systemUserRoles.map((r) => ({ ...r, grantedByUserId: realOrNull(r.grantedByUserId) })),
            orgClosure: await tx.orgClosure.findMany({
              where: { ancestorId: { in: orgUnits.map((u) => u.id) } },
            }),
          };
        })(),
      };
    },
    { timeout: 60_000 },
  );
}

async function main(): Promise<void> {
  console.log(`Source (read-only): ${describeTarget()}`);
  const snapshot = await exportSnapshot();

  mkdirSync(dirname(SNAPSHOT_PATH), { recursive: true });
  writeFileSync(SNAPSHOT_PATH, JSON.stringify(snapshot, null, 2));

  console.log(`Wrote ${SNAPSHOT_PATH}`);
  for (const [key, value] of Object.entries(snapshot)) {
    if (Array.isArray(value)) console.log(`  ${key}: ${value.length}`);
  }
}

main()
  .catch((error: unknown) => {
    console.error(error);
    process.exit(1);
  })
  .finally(() => void prisma.$disconnect());
