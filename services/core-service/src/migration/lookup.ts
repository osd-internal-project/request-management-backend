import type { TQueryClient } from '@request-management/share';
import type { MigrationEntity, RowContext } from './migration.types';

/**
 * การหาเรคคอร์ดจากรหัสระบบเดิม ใช้ร่วมกันทุกตัวรับ. ผลที่ "พบ" ถูกจำไว้ตลอดรอบของงาน;
 * ผลที่ "ไม่พบ" ไม่จำ เพราะแถวถัดไปในไฟล์เดียวกันอาจสร้างมันขึ้นมา.
 */

function cache<T>(ctx: RowContext, name: string): Map<string, T> {
  let map = ctx.state.get(name) as Map<string, T> | undefined;
  if (!map) {
    map = new Map<string, T>();
    ctx.state.set(name, map);
  }
  return map;
}

export async function findRef(
  ctx: RowContext,
  db: TQueryClient,
  entity: MigrationEntity,
  legacyRef: string,
): Promise<string | null> {
  const known = cache<string>(ctx, `ref:${entity}`);
  const hit = known.get(legacyRef);
  if (hit) return hit;
  const row = await db.migrationRef.findFirst({
    where: { companyId: ctx.companyId, entity, legacyRef },
    select: { recordId: true },
  });
  if (row) known.set(legacyRef, row.recordId);
  return row?.recordId ?? null;
}

/** เขียนคู่รหัสเดิม → เรคคอร์ด (เฉพาะ commit). ซ้ำ = ปล่อยของเดิมไว้. */
export async function saveRef(
  ctx: RowContext,
  db: TQueryClient,
  entity: MigrationEntity,
  legacyRef: string,
  recordId: string,
): Promise<void> {
  await db.migrationRef.upsert({
    where: {
      companyId_entity_legacyRef: {
        companyId: ctx.companyId,
        entity,
        legacyRef,
      },
    },
    create: {
      companyId: ctx.companyId,
      entity,
      legacyRef,
      recordId,
      jobId: ctx.jobId,
    },
    update: {},
  });
  cache<string>(ctx, `ref:${entity}`).set(legacyRef, recordId);
}

export interface CustomerHit {
  readonly id: string;
  readonly nameTh: string;
  readonly taxId: string | null;
}

/** ลูกค้าจากรหัสเดิม: migration_refs → รหัสภายนอก `legacy` → รหัสลูกค้าของระบบนี้. */
export async function findCustomer(
  ctx: RowContext,
  db: TQueryClient,
  legacyCode: string,
): Promise<CustomerHit | null> {
  const known = cache<CustomerHit>(ctx, 'customer');
  const hit = known.get(legacyCode);
  if (hit) return hit;

  const select = { id: true, nameTh: true, taxId: true } as const;
  let found: CustomerHit | null = null;
  const refId = await findRef(ctx, db, 'customer', legacyCode);
  if (refId) {
    found = await db.customer.findFirst({
      where: { id: refId, companyId: ctx.companyId },
      select,
    });
  }
  if (!found) {
    found = await db.customer.findFirst({
      where: {
        companyId: ctx.companyId,
        OR: [
          { customerCode: legacyCode },
          {
            externalCodes: {
              some: { system: 'legacy', externalCode: legacyCode },
            },
          },
        ],
      },
      select,
    });
  }
  if (found) known.set(legacyCode, found);
  return found;
}

/** ผู้ใช้ในบริษัทจาก username, อีเมล หรือชื่อที่แสดง (ตรงตัว ไม่สนตัวพิมพ์). */
export async function findUser(
  ctx: RowContext,
  db: TQueryClient,
  value: string | null,
): Promise<string | null> {
  const wanted = (value ?? '').trim();
  if (!wanted) return null;
  const known = cache<string | null>(ctx, 'user');
  const key = wanted.toLowerCase();
  if (known.has(key)) return known.get(key) ?? null;

  const rows = await db.user.findMany({
    where: {
      companies: { some: { companyId: ctx.companyId } },
      OR: [
        { username: { equals: wanted, mode: 'insensitive' } },
        { email: { equals: wanted, mode: 'insensitive' } },
        { displayName: { equals: wanted, mode: 'insensitive' } },
      ],
    },
    select: { id: true },
    take: 2,
  });
  // ชื่อที่ตรงกับสองคน = ไม่รู้ว่าใคร
  const id = rows.length === 1 ? rows[0].id : null;
  known.set(key, id);
  return id;
}

export interface OwnerResult {
  readonly userId: string | null;
  /** ระบุชื่อมาแต่จับคู่ไม่ได้ จึงใช้ผู้รับแทน (หรือไม่มีใครเลย). */
  readonly substituted: boolean;
}

/** เจ้าของจากไฟล์ → ผู้รับแทนของงาน. `substituted` ให้ตัวรับเตือนในรายงาน. */
export async function resolveOwner(
  ctx: RowContext,
  db: TQueryClient,
  value: string | null,
): Promise<OwnerResult> {
  const named = await findUser(ctx, db, value);
  if (named) return { userId: named, substituted: false };
  return {
    userId: ctx.fallbackOwnerUserId,
    substituted: Boolean((value ?? '').trim()),
  };
}

/** audit ต่อเรคคอร์ด เขียนใน transaction เดียวกับการสร้าง. */
export async function auditCreated(
  ctx: RowContext,
  db: TQueryClient,
  entity: MigrationEntity,
  recordId: string,
  legacyRef: string,
): Promise<void> {
  await db.auditLog.create({
    data: {
      eventType: `migration.${entity}.imported`,
      companyId: ctx.companyId,
      actorId: ctx.actor.userId,
      actorUsername: ctx.actor.username,
      resourceType: entity,
      resourceId: recordId,
      after: { jobId: ctx.jobId, legacyRef },
    },
  });
}
