import { RequestRepository } from './request.repository';

const COMPANY = 'company-osd';

describe('who may accept work (25 ธ.ค. 2569)', () => {
  function repositoryWith(
    byRole: string[],
    overrides: { userId: string; effect: string }[] = [],
  ) {
    return new RequestRepository({
      userRole: {
        findMany: jest.fn(() =>
          Promise.resolve(byRole.map((userId) => ({ userId }))),
        ),
      },
      userPermissionOverride: {
        findMany: jest.fn(() => Promise.resolve(overrides)),
      },
    } as never);
  }

  it('by role or by a personal grant, and never against a personal revoke', async () => {
    const repository = repositoryWith(
      ['u-role', 'u-revoked'],
      [
        { userId: 'u-revoked', effect: 'REVOKE' },
        { userId: 'u-granted', effect: 'GRANT' },
      ],
    );

    expect(
      await repository.whoMayWork(
        ['u-none', 'u-granted', 'u-revoked', 'u-role'],
        COMPANY,
      ),
    ).toEqual(['u-granted', 'u-role']);
  });

  it('one person is asked the same way', async () => {
    expect(
      await repositoryWith(['u-a']).maySeeWorkThrough('u-a', COMPANY),
    ).toBe(true);
    expect(await repositoryWith([]).maySeeWorkThrough('u-a', COMPANY)).toBe(
      false,
    );
  });
});
