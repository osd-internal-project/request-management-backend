import type { Prisma } from '@prisma/client';

/**
 * คนที่ใช้งานอยู่ในบริษัทและมีสิทธิ์นี้ ตามบทบาทและสิทธิ์เฉพาะบุคคล
 * — คำตอบเดียวกับที่คนนั้นได้ตอนล็อกอิน.
 */
export function holdersOf(
  companyId: string,
  permissionCode: string,
  at: Date = new Date(),
): Prisma.UserWhereInput {
  const own = (
    effect: 'GRANT' | 'REVOKE',
  ): Prisma.UserPermissionOverrideWhereInput => ({
    companyId,
    permissionCode,
    effect,
    revokedAt: null,
    OR: [{ expiresAt: null }, { expiresAt: { gt: at } }],
  });
  return {
    status: 'ACTIVE',
    companies: { some: { companyId } },
    permissionOverrides: { none: own('REVOKE') },
    OR: [
      { permissionOverrides: { some: own('GRANT') } },
      {
        roles: {
          some: {
            companyId,
            role: {
              active: true,
              permissions: { some: { permissionCode } },
            },
          },
        },
      },
    ],
  };
}
