import type { PrismaService } from '@request-management/share';
import type { User } from '@prisma/client';
import { UsersRepository, type KeycloakUserClaims } from './users.repository';

const claims: KeycloakUserClaims = {
  keycloakId: 'kc-1',
  username: 'taksapongk',
  email: 'taksapongk@osd.co.th',
  displayName: 'Taksapong Kasnopas',
};

// Only the methods upsertFromClaims calls are stubbed; Prisma itself is never reached.
function repositoryWith(existing: Partial<User> | null) {
  const repo = new UsersRepository({} as PrismaService);
  jest.spyOn(repo, 'findByKeycloakId').mockResolvedValue(existing as User | null);
  jest.spyOn(repo, 'findMany').mockResolvedValue([]);
  const update = jest.spyOn(repo, 'update').mockResolvedValue({} as User);
  const create = jest.spyOn(repo, 'create').mockResolvedValue({} as User);
  return { repo, update, create };
}

// No row holds this subject id; `rows` is what the username/email lookup answers.
function repositoryMatching(rows: Partial<User>[]) {
  const repo = new UsersRepository({} as PrismaService);
  jest.spyOn(repo, 'findByKeycloakId').mockResolvedValue(null);
  const findMany = jest.spyOn(repo, 'findMany').mockResolvedValue(rows as User[]);
  const update = jest.spyOn(repo, 'update').mockResolvedValue({ id: 'u1' } as User);
  const create = jest.spyOn(repo, 'create').mockResolvedValue({ id: 'new' } as User);
  return { repo, findMany, update, create };
}

describe('upsertFromClaims — ชื่อที่แสดง', () => {
  it('มีชื่อไทยจากทะเบียนพนักงานแล้ว login ไม่เขียนชื่ออังกฤษทับ', async () => {
    const { repo, update } = repositoryWith({ id: 'u1', displayName: 'นายทักษพงศ์ คัดโนภาส' });

    await repo.upsertFromClaims(claims);

    expect(update.mock.calls[0][0].data).toMatchObject({
      displayName: 'นายทักษพงศ์ คัดโนภาส',
      email: 'taksapongk@osd.co.th',
      keycloakId: 'kc-1',
    });
  });

  it('ชื่อเดิมเป็นอังกฤษ ยังตามชื่อใน Keycloak', async () => {
    const { repo, update } = repositoryWith({ id: 'u1', displayName: 'Old Name' });

    await repo.upsertFromClaims(claims);

    expect(update.mock.calls[0][0].data).toMatchObject({
      displayName: 'Taksapong Kasnopas',
    });
  });

  it('คนใหม่ใช้ชื่อจาก Keycloak', async () => {
    const { repo, create } = repositoryWith(null);

    await repo.upsertFromClaims(claims);

    expect(create.mock.calls[0][0].data).toMatchObject({
      displayName: 'Taksapong Kasnopas',
    });
  });
});

describe('upsertFromClaims — อีเมล', () => {
  it('token ไม่มี email ไม่ล้างอีเมลเดิม (X-Acting-User ยังหาคนนี้เจอ)', async () => {
    const { repo, update } = repositoryWith({
      id: 'u1',
      displayName: 'Old Name',
      email: 'taksapongk@osd.co.th',
    });

    await repo.upsertFromClaims({ ...claims, email: null });

    expect(update.mock.calls[0][0].data).toMatchObject({
      email: 'taksapongk@osd.co.th',
    });
  });
});

describe('upsertFromClaims — ผูก id ใหม่ (identity.relinked)', () => {
  it('จับด้วย username แล้วได้ sub ใหม่ → บอก id เดิมกลับไปให้ลง audit', async () => {
    const { repo } = repositoryMatching([
      { id: 'u1', username: 'taksapongk', displayName: 'Old', keycloakId: 'kc-old' },
    ]);

    await expect(repo.upsertFromClaims(claims)).resolves.toMatchObject({
      relinkedFrom: 'kc-old',
    });
  });

  it('sub เดิม → ไม่ใช่การผูกใหม่', async () => {
    const { repo } = repositoryWith({ id: 'u1', displayName: 'Old', keycloakId: 'kc-1' });

    await expect(repo.upsertFromClaims(claims)).resolves.toMatchObject({
      relinkedFrom: null,
    });
  });
});

describe('upsertFromClaims — จับคู่แถวเดิมเมื่อ sub ไม่ตรง', () => {
  const row = {
    id: 'u1',
    username: 'taksapongk',
    email: 'taksapongk@osd.co.th',
    displayName: 'Old',
    keycloakId: 'kc-old',
  };

  it('sub ตรง → update แถวเดิม ไม่ค้นด้วย username หรืออีเมล', async () => {
    const { repo, update } = repositoryWith({ ...row, keycloakId: 'kc-1' });

    await expect(repo.upsertFromClaims(claims)).resolves.toMatchObject({
      relinkedFrom: null,
      matchedBy: 'keycloakId',
    });
    expect(repo.findMany).not.toHaveBeenCalled();
    expect(update.mock.calls[0][0].where).toEqual({ id: 'u1' });
  });

  it('username ตรงเป๊ะ → รับแถวเดิมด้วย username', async () => {
    const { repo, update, create } = repositoryMatching([row]);

    await expect(repo.upsertFromClaims(claims)).resolves.toMatchObject({
      relinkedFrom: 'kc-old',
      matchedBy: 'username',
    });
    expect(update.mock.calls[0][0].data).toMatchObject({ keycloakId: 'kc-1' });
    expect(create).not.toHaveBeenCalled();
  });

  it('username ต่างแค่ตัวใหญ่เล็ก → รับแถวเดิมด้วย username', async () => {
    const { repo, findMany } = repositoryMatching([{ ...row, username: 'TaksapongK' }]);

    await expect(repo.upsertFromClaims(claims)).resolves.toMatchObject({
      matchedBy: 'username',
    });
    expect(findMany.mock.calls[0]?.[0]).toMatchObject({
      where: {
        OR: [
          { username: { equals: 'taksapongk', mode: 'insensitive' } },
          { email: { equals: 'taksapongk@osd.co.th', mode: 'insensitive' } },
        ],
      },
    });
  });

  it('username ไม่ตรง อีเมลตรง → รับแถวเดิมด้วยอีเมล และเขียน username ของ token', async () => {
    const { repo, update, create } = repositoryMatching([
      { ...row, username: 'oumvinch', email: 'jirapau@osd.co.th' },
    ]);

    await expect(
      repo.upsertFromClaims({
        ...claims,
        keycloakId: 'kc-ad',
        username: 'jirapau',
        email: 'jirapau@osd.co.th',
      }),
    ).resolves.toMatchObject({ relinkedFrom: 'kc-old', matchedBy: 'email' });
    expect(update.mock.calls[0][0].data).toMatchObject({
      username: 'jirapau',
      keycloakId: 'kc-ad',
    });
    expect(create).not.toHaveBeenCalled();
  });

  it('อีเมลต่างแค่ตัวใหญ่เล็ก → รับแถวเดิมด้วยอีเมล', async () => {
    const { repo } = repositoryMatching([
      { ...row, username: 'other', email: 'Taksapongk@OSD.co.th' },
    ]);

    await expect(repo.upsertFromClaims(claims)).resolves.toMatchObject({
      matchedBy: 'email',
    });
  });

  it('token ไม่มีอีเมล และ username ไม่ตรง → สร้างแถวใหม่ ไม่ค้นด้วยอีเมล', async () => {
    const { repo, findMany, create } = repositoryMatching([]);

    await expect(
      repo.upsertFromClaims({ ...claims, email: null }),
    ).resolves.toMatchObject({ relinkedFrom: null, matchedBy: null });
    expect(findMany.mock.calls[0]?.[0]).toMatchObject({
      where: { OR: [{ username: { equals: 'taksapongk', mode: 'insensitive' } }] },
    });
    expect(create).toHaveBeenCalledTimes(1);
  });

  it('username ชี้คนหนึ่ง อีเมลชี้อีกคน → USER_IDENTITY_CONFLICT ไม่เขียนอะไร', async () => {
    const { repo, update, create } = repositoryMatching([
      row,
      { ...row, id: 'u2', username: 'someone', keycloakId: 'kc-other' },
    ]);

    await expect(repo.upsertFromClaims(claims)).rejects.toMatchObject({
      code: 'USER_IDENTITY_CONFLICT',
    });
    expect(update).not.toHaveBeenCalled();
    expect(create).not.toHaveBeenCalled();
  });

  it('ไม่ตรงอะไรเลย → สร้างแถวใหม่', async () => {
    const { repo, update, create } = repositoryMatching([]);

    await expect(repo.upsertFromClaims(claims)).resolves.toMatchObject({
      relinkedFrom: null,
      matchedBy: null,
    });
    expect(create.mock.calls[0][0].data).toMatchObject({
      keycloakId: 'kc-1',
      username: 'taksapongk',
    });
    expect(update).not.toHaveBeenCalled();
  });
});
