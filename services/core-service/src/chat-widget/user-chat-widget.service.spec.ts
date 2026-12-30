import { Prisma } from '@prisma/client';
import type { Principal } from '@request-management/share';
import { UserChatWidgetService } from './user-chat-widget.service';

const person = {
  userId: 'u1',
  activeCompanyId: 'osd',
  orgUnitId: 'team',
  isServiceAccount: false,
  permissions: [],
} as unknown as Principal;

const mineRow = (id: string, publicId: string) => ({
  id,
  userId: 'u1',
  companyId: 'osd',
  name: id,
  publicId,
  createdAt: new Date(),
  updatedAt: new Date(),
});

const company = (extra: Record<string, unknown> = {}) => ({
  id: 'w1',
  publicId: 'company-chat',
  isDefault: true,
  orgWide: true,
  groups: [],
  ...extra,
});

function harness({
  rows = [] as ReturnType<typeof mineRow>[],
  visible = [company()] as unknown[],
} = {}) {
  const mine = {
    findMine: jest.fn(() => Promise.resolve(rows)),
    create: jest.fn((args: { data: Record<string, unknown> }) =>
      Promise.resolve({ ...mineRow('new', ''), ...args.data }),
    ),
    update: jest.fn((args: { data: Record<string, unknown> }) =>
      Promise.resolve({ ...rows[0], ...args.data }),
    ),
    delete: jest.fn(() => Promise.resolve({})),
  };
  const widgets = {
    ancestorDepths: jest.fn(() => Promise.resolve(new Map([['team', 0]]))),
    findVisible: jest.fn(() => Promise.resolve(visible)),
  };
  const audit = { record: jest.fn(() => Promise.resolve()) };
  const transactions = {
    execute: jest.fn((work: (prisma: unknown) => unknown) => work({})),
  };
  const service = new UserChatWidgetService(
    mine as never,
    widgets as never,
    transactions as never,
    audit as never,
  );
  return { service, mine, audit };
}

const dto = { name: ' สรุปงาน ', public_id: ' my_chat-1 ' };

describe('UserChatWidgetService', () => {
  it('any signed-in person adds a chat owned by themselves, and it is audited', async () => {
    const { service, mine, audit } = harness();
    await expect(service.create(person, dto)).resolves.toEqual({
      id: 'new',
      name: 'สรุปงาน',
      public_id: 'my_chat-1',
    });
    expect(mine.create).toHaveBeenCalledWith(
      {
        data: {
          name: 'สรุปงาน',
          publicId: 'my_chat-1',
          companyId: 'osd',
          userId: 'u1',
        },
      },
      { prisma: {} },
    );
    expect(audit.record).toHaveBeenCalledWith(
      expect.objectContaining({ eventType: 'chat_widget.personal.created' }),
      { prisma: {} },
    );
  });

  it('names every wrong field at once', async () => {
    const { service, mine } = harness();
    await expect(
      service.create(person, { name: ' ', public_id: 'a"b' }),
    ).rejects.toMatchObject({
      code: 'VALIDATION_FAILED',
      details: [{ field: 'name' }, { field: 'public_id' }],
    });
    expect(mine.create).not.toHaveBeenCalled();
  });

  it.each([
    ['their own chat', { rows: [mineRow('m1', 'my_chat-1')] }],
    [
      'a company chat they see',
      { visible: [company({ publicId: 'my_chat-1' })] },
    ],
  ])('refuses the public id of %s at its field', async (_, setup) => {
    const { service, mine } = harness(setup);
    await expect(service.create(person, dto)).rejects.toMatchObject({
      code: 'CONFLICT',
      details: [{ field: 'public_id' }],
    });
    expect(mine.create).not.toHaveBeenCalled();
  });

  it('refuses the sixth chat', async () => {
    const rows = ['a', 'b', 'c', 'd', 'e'].map((id) => mineRow(id, id));
    const { service } = harness({ rows });
    await expect(service.create(person, dto)).rejects.toMatchObject({
      code: 'CONFLICT',
    });
  });

  it('refuses when the company has no org default to take the address from', async () => {
    const { service } = harness({ visible: [company({ isDefault: false })] });
    await expect(service.create(person, dto)).rejects.toMatchObject({
      code: 'CONFLICT',
    });
  });

  it('two saves of one id at once answer 409, not 500', async () => {
    const { service, mine } = harness();
    mine.create.mockRejectedValue(
      new Prisma.PrismaClientKnownRequestError('unique', {
        code: 'P2002',
        clientVersion: 'test',
      }),
    );
    await expect(service.create(person, dto)).rejects.toMatchObject({
      code: 'CONFLICT',
    });
  });

  it('renames a chat while keeping its public id', async () => {
    const { service, mine, audit } = harness({
      rows: [mineRow('m1', 'my_chat-1')],
    });
    await service.update(person, 'm1', dto);
    expect(mine.update).toHaveBeenCalledWith(
      { where: { id: 'm1' }, data: { name: 'สรุปงาน', publicId: 'my_chat-1' } },
      { prisma: {} },
    );
    expect(audit.record).toHaveBeenCalledWith(
      expect.objectContaining({ eventType: 'chat_widget.personal.updated' }),
      { prisma: {} },
    );
  });

  it("someone else's chat, or another company's, answers 404", async () => {
    const { service, mine } = harness({ rows: [mineRow('m1', 'x')] });
    await expect(service.update(person, 'other', dto)).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
    await expect(service.remove(person, 'other')).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
    expect(mine.delete).not.toHaveBeenCalled();
    expect(mine.findMine).toHaveBeenCalledWith('osd', 'u1');
  });

  it('a service account is refused', async () => {
    const { service } = harness();
    const machine = { ...person, isServiceAccount: true } as Principal;
    await expect(service.create(machine, dto)).rejects.toMatchObject({
      code: 'FORBIDDEN',
    });
  });

  it('removes its own chat and audits it', async () => {
    const { service, mine, audit } = harness({ rows: [mineRow('m1', 'x')] });
    await service.remove(person, 'm1');
    expect(mine.delete).toHaveBeenCalledWith(
      { where: { id: 'm1' } },
      { prisma: {} },
    );
    expect(audit.record).toHaveBeenCalledWith(
      expect.objectContaining({ eventType: 'chat_widget.personal.deleted' }),
      { prisma: {} },
    );
  });
});
