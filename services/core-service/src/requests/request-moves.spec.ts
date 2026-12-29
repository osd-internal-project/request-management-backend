import { withMovedPeople } from './request-moves';

const people = [
  { id: 'u-a', displayName: 'สมชาย', employeeId: 'EMP-001' },
  { id: 'u-b', displayName: 'สมหญิง', employeeId: null },
];

const clientOf = () => ({
  user: {
    findMany: jest.fn(({ where }: { where: { id: { in: string[] } } }) =>
      Promise.resolve(people.filter((p) => where.id.in.includes(p.id))),
    ),
  },
  orgUnit: {
    findMany: jest.fn(() => Promise.resolve([{ id: 'ou-crm', name: 'CRM' }])),
  },
});

const event = (type: string, data: unknown) => ({ type, data }) as never;

describe('who the work moved from and to, on the timeline (23 ธ.ค. 2569)', () => {
  it.each([
    'ASSIGNED',
    'HANDOVER',
    'TRANSFERRED',
    'RECEIVER_CHANGED',
    'HANDOVER_ACCEPTED',
    'HANDOVER_DECLINED',
  ])('names both ends of %s', async (type) => {
    const [moved] = await withMovedPeople(clientOf(), [
      event(type, { from: 'u-a', to: 'u-b' }),
    ]);

    expect(moved).toMatchObject({
      moved: { from: people[0], to: people[1] },
    });
  });

  it('says nobody held it when it came out of a queue', async () => {
    const [moved] = await withMovedPeople(clientOf(), [
      event('TRANSFERRED', { from: null, to: 'u-b' }),
    ]);

    expect(moved).toMatchObject({ moved: { from: null, to: people[1] } });
  });

  it('names the receiving team when it moved too, and asks for none otherwise', async () => {
    const client = clientOf();
    const [moved] = await withMovedPeople(client, [
      event('HANDOVER', {
        from: 'u-a',
        to: 'u-b',
        org_unit_from: null,
        org_unit_to: 'ou-crm',
      }),
    ]);
    expect(moved.moved?.team).toEqual({ from: null, to: 'CRM' });

    const quiet = clientOf();
    await withMovedPeople(quiet, [
      event('HANDOVER', { from: 'u-a', to: 'u-b' }),
    ]);
    expect(quiet.orgUnit.findMany).not.toHaveBeenCalled();
  });

  it('keeps an id it cannot name rather than dropping the move', async () => {
    const [moved] = await withMovedPeople(clientOf(), [
      event('HANDOVER', { from: 'u-gone', to: 'u-b' }),
    ]);

    expect(moved).toMatchObject({
      moved: { from: { id: 'u-gone', displayName: 'u-gone' } },
    });
  });

  it('asks once for the whole timeline, and nothing when nothing moved', async () => {
    const client = clientOf();
    await withMovedPeople(client, [
      event('HANDOVER', { from: 'u-a', to: 'u-b' }),
      event('HANDOVER', { from: 'u-b', to: 'u-a' }),
    ]);
    expect(client.user.findMany).toHaveBeenCalledTimes(1);

    const quiet = clientOf();
    const events = [
      event('RECEIVED', null),
      event('ASSIGNED', { imported: true }),
    ];
    await expect(withMovedPeople(quiet, events)).resolves.toEqual(events);
    expect(quiet.user.findMany).not.toHaveBeenCalled();
  });
});
