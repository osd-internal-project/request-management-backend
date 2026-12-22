import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import type { Principal } from '@request-management/share';
import { AuditEvent } from '../audit/audit-events';
import { UpdateMyProfileDto } from './dto/update-my-profile.dto';
import { MyProfileService } from './my-profile.service';

const ME = 'user-me';
const OSD = 'company-osd';

function actor(overrides: Partial<Principal> = {}): Principal {
  return {
    userId: ME,
    username: 'somchai.j',
    activeCompanyId: OSD,
    // Only the fields this path reads.
    ...overrides,
  } as unknown as Principal;
}

const row = {
  id: ME,
  username: 'somchai.j',
  displayName: 'สมชาย ใจดี',
  email: 'somchai.j@osd.example',
  phone: '081 234 5678',
  extension: '1042',
  position: 'Senior Developer',
  employeeId: 'EMP-042',
  startWork: new Date('2021-03-01T00:00:00.000Z'),
  lastLoginAt: new Date('2026-12-16T02:12:00.000Z'),
  keycloakId: 'kc-1',
  orgUnitId: 'unit-1',
};

/** The service over one stored row, reporting what it wrote. */
function build(stored: typeof row | null = row) {
  let current = stored;
  const findById = jest.fn((_id: string) => Promise.resolve(current));
  const update = jest.fn(
    (args: { where: { id: string }; data: Record<string, unknown> }) => {
      current = { ...(current as typeof row), ...args.data };
      return Promise.resolve(current);
    },
  );
  const audit = jest.fn((_entry: Record<string, unknown>) => Promise.resolve());
  const service = new MyProfileService(
    { findById, update } as never,
    { record: audit } as never,
    { execute: (work: (client: unknown) => unknown) => work({}) } as never,
  );
  return { service, findById, update, audit };
}

describe('โปรไฟล์ของฉัน — read', () => {
  it('answers the caller’s own row, and only the profile fields', async () => {
    const ctx = build();
    const result = await ctx.service.read(actor());

    expect(ctx.findById.mock.calls[0][0]).toBe(ME);
    expect(result).toEqual({
      id: ME,
      username: 'somchai.j',
      displayName: 'สมชาย ใจดี',
      email: 'somchai.j@osd.example',
      phone: '081 234 5678',
      extension: '1042',
      position: 'Senior Developer',
      employeeId: 'EMP-042',
      startWork: row.startWork,
      lastLoginAt: row.lastLoginAt,
    });
  });

  it('answers NOT_FOUND when the row is gone', async () => {
    await expect(build(null).service.read(actor())).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
  });
});

describe('โปรไฟล์ของฉัน — update', () => {
  it('writes the caller’s own row and audits before and after', async () => {
    const ctx = build();
    const result = await ctx.service.update(actor(), {
      phone: ' 089 765 4321 ',
      extension: '2210',
    });

    expect(ctx.update.mock.calls[0][0]).toEqual({
      where: { id: ME },
      data: { phone: '089 765 4321', extension: '2210' },
    });
    expect(result).toMatchObject({ phone: '089 765 4321', extension: '2210' });
    expect(ctx.audit.mock.calls[0][0]).toMatchObject({
      eventType: AuditEvent.USER_PROFILE_UPDATED,
      companyId: OSD,
      actorId: ME,
      resourceType: 'user',
      resourceId: ME,
      before: { phone: '081 234 5678', extension: '1042' },
      after: { phone: '089 765 4321', extension: '2210' },
    });
  });

  it('a field left out is untouched; an empty one is cleared', async () => {
    const ctx = build();
    await ctx.service.update(actor(), { extension: '' });
    expect(ctx.update.mock.calls[0][0].data).toEqual({ extension: null });
  });

  it('saving the same values writes nothing and logs nothing', async () => {
    const ctx = build();
    await ctx.service.update(actor(), { phone: '081 234 5678', extension: '1042' });
    expect(ctx.update).not.toHaveBeenCalled();
    expect(ctx.audit).not.toHaveBeenCalled();
  });

  it('a person with no company yet is audited with no company', async () => {
    const ctx = build();
    await ctx.service.update(actor({ activeCompanyId: '' }), { phone: '021234567' });
    expect(ctx.audit.mock.calls[0][0]).toMatchObject({ companyId: null });
  });
});

describe('UpdateMyProfileDto', () => {
  const problems = async (body: Record<string, unknown>) =>
    (await validate(plainToInstance(UpdateMyProfileDto, body))).map(
      (error) => error.property,
    );

  it.each([
    [{ phone: '081 234 5678', extension: '1042' }],
    [{ phone: '+66 81-234-5678' }],
    [{ phone: '', extension: '' }],
    [{ phone: null, extension: null }],
    [{}],
  ])('accepts %j', async (body) => {
    expect(await problems(body)).toEqual([]);
  });

  it.each([
    [{ phone: '08x-abc' }, ['phone']],
    [{ phone: '12345' }, ['phone']],
    [{ extension: '12' }, ['extension']],
    [{ extension: '12345' }, ['extension']],
    [{ extension: 'abcd' }, ['extension']],
    [{ phone: 123456789 }, ['phone']],
  ])('refuses %j', async (body, fields) => {
    expect(await problems(body)).toEqual(fields);
  });
});
