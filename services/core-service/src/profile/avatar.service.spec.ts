import { Readable } from 'node:stream';
import { AppError } from '@request-management/share';
import type { ObjectStorage, Principal } from '@request-management/share';
import { MAX_AVATAR_BYTES } from './avatar-rules';
import { AvatarService } from './avatar.service';

const ME = 'user-me';
const OSD = 'company-osd';
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46]);

function actor(overrides: Partial<Principal> = {}): Principal {
  return {
    userId: ME,
    username: 'somchai.j',
    activeCompanyId: OSD,
    isServiceAccount: false,
    // Only the fields this path reads.
    ...overrides,
  } as unknown as Principal;
}

interface Row {
  userId: string;
  storageKey: string;
  mimeType: string;
  sizeBytes: number;
  updatedAt: Date;
}

/** The service over an in-memory row and object store, reporting what it wrote. */
function build(options: { row?: Row; failWrite?: boolean } = {}) {
  let row: Row | null = options.row ?? null;
  const objects = new Map<string, Buffer>();
  if (row) objects.set(row.storageKey, JPEG);

  const storage: ObjectStorage = {
    put: jest.fn((key: string, body: Buffer) => {
      objects.set(key, body);
      return Promise.resolve();
    }),
    get: jest.fn((key: string) => {
      const body = objects.get(key);
      return body
        ? Promise.resolve(Readable.from(body))
        : Promise.reject(new AppError('NOT_FOUND', 'ไม่พบไฟล์ที่ระบุ'));
    }),
    remove: jest.fn((key: string) => {
      objects.delete(key);
      return Promise.resolve();
    }),
  };
  const upsert = jest.fn(
    (args: { where: { userId: string }; create: Omit<Row, 'updatedAt'> }) => {
      if (options.failWrite) return Promise.reject(new Error('db down'));
      row = { ...args.create, updatedAt: new Date('2026-12-16T05:00:00.000Z') };
      return Promise.resolve(row);
    },
  );
  const remove = jest.fn(() => {
    row = null;
    return Promise.resolve({});
  });
  const audit = jest.fn((_entry: Record<string, unknown>) => Promise.resolve());

  const service = new AvatarService(
    {
      findUnique: jest.fn(() => Promise.resolve(row)),
      upsert,
      delete: remove,
    } as never,
    storage,
    { record: audit } as never,
    { execute: (work: (client: unknown) => unknown) => work({}) } as never,
  );
  return { service, storage, objects, upsert, remove, audit, row: () => row };
}

const file = (buffer: Buffer, size = buffer.length) => ({ buffer, size });

describe('โปรไฟล์ของฉัน — รูปโปรไฟล์', () => {
  it('stores the picture under the caller and answers its version', async () => {
    const ctx = build();
    const result = await ctx.service.save(actor(), file(JPEG));

    expect(result).toEqual({ updated_at: '2026-12-16T05:00:00.000Z' });
    expect(ctx.upsert.mock.calls[0][0].where).toEqual({ userId: ME });
    const key = ctx.row()?.storageKey ?? '';
    expect(key).toMatch(new RegExp(`^avatars/${ME}/[0-9a-f-]{36}\\.jpg$`));
    expect(ctx.objects.has(key)).toBe(true);
    expect(ctx.audit.mock.calls[0][0]).toMatchObject({
      eventType: 'profile.avatar.updated',
      companyId: OSD,
      actorId: ME,
      resourceType: 'user',
      resourceId: ME,
    });
  });

  it('a new picture replaces the old object, which leaves storage', async () => {
    const old = 'avatars/user-me/old.jpg';
    const ctx = build({
      row: { userId: ME, storageKey: old, mimeType: 'image/jpeg', sizeBytes: 8, updatedAt: new Date() },
    });
    await ctx.service.save(actor(), file(JPEG));

    expect(ctx.objects.has(old)).toBe(false);
    expect(ctx.objects.size).toBe(1);
    expect(ctx.row()?.storageKey).not.toBe(old);
  });

  it('refuses bytes that are not an image and writes nothing', async () => {
    const ctx = build();
    await expect(
      ctx.service.save(actor(), file(Buffer.from('<svg onload=alert(1)>'))),
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    expect(ctx.storage.put).not.toHaveBeenCalled();
    expect(ctx.upsert).not.toHaveBeenCalled();
    expect(ctx.audit).not.toHaveBeenCalled();
  });

  it('refuses a missing file and a picture over the limit', async () => {
    const ctx = build();
    await expect(ctx.service.save(actor(), undefined)).rejects.toMatchObject({
      code: 'VALIDATION_FAILED',
    });
    await expect(
      ctx.service.save(actor(), file(JPEG, MAX_AVATAR_BYTES + 1)),
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    expect(ctx.storage.put).not.toHaveBeenCalled();
  });

  it('leaves no orphan in storage when the row cannot be written', async () => {
    const ctx = build({ failWrite: true });
    await expect(ctx.service.save(actor(), file(JPEG))).rejects.toThrow('db down');
    expect(ctx.objects.size).toBe(0);
  });

  it('a person with no company yet can still set a picture (audit carries no company)', async () => {
    const ctx = build();
    await ctx.service.save(actor({ activeCompanyId: '' }), file(JPEG));
    expect(ctx.audit.mock.calls[0][0]).toMatchObject({ companyId: null });
  });

  it('opens the stored picture, and answers NOT_FOUND when there is none', async () => {
    const key = 'avatars/user-me/a.jpg';
    const withPicture = build({
      row: { userId: ME, storageKey: key, mimeType: 'image/jpeg', sizeBytes: 8, updatedAt: new Date() },
    });
    const opened = await withPicture.service.open(actor());
    expect(opened.mimeType).toBe('image/jpeg');
    expect(withPicture.storage.get).toHaveBeenCalledWith(key);

    await expect(build().service.open(actor())).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
  });

  it('removing deletes the row and the object, and audits it', async () => {
    const key = 'avatars/user-me/a.jpg';
    const ctx = build({
      row: { userId: ME, storageKey: key, mimeType: 'image/jpeg', sizeBytes: 8, updatedAt: new Date() },
    });
    await ctx.service.remove(actor());

    expect(ctx.row()).toBeNull();
    expect(ctx.objects.has(key)).toBe(false);
    expect(ctx.audit.mock.calls[0][0]).toMatchObject({
      eventType: 'profile.avatar.removed',
      resourceId: ME,
    });
    expect(await ctx.service.status(actor())).toEqual({ updated_at: null });
  });

  it('removing when there is no picture writes nothing', async () => {
    const ctx = build();
    await ctx.service.remove(actor());
    expect(ctx.remove).not.toHaveBeenCalled();
    expect(ctx.audit).not.toHaveBeenCalled();
    expect(ctx.storage.remove).not.toHaveBeenCalled();
  });
});
