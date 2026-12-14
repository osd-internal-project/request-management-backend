import type { Principal } from '@request-management/share';
import { FormOptionSources } from '../requests/form-option-sources';
import { ProjectTypesService } from './project-types.service';

const actor = {
  userId: 'u-admin',
  activeCompanyId: 'osd',
} as unknown as Principal;

const ROWS = [
  { id: 't1', companyId: 'osd', code: 'NETWORK', active: true },
  { id: 't2', companyId: 'osd', code: 'LEGACY', active: false },
  { id: 't3', companyId: 'other', code: 'CLOUD', active: true },
];

interface Where {
  companyId: string;
  id?: string;
  code?: string | { in: string[] };
  active?: boolean;
}

function build() {
  const repo = {
    findFirst: jest.fn(({ where }: { where: Where }) =>
      Promise.resolve(
        ROWS.find(
          (r) =>
            r.companyId === where.companyId &&
            (where.id === undefined || r.id === where.id) &&
            (where.code === undefined || r.code === where.code),
        ) ?? null,
      ),
    ),
    findMany: jest.fn(({ where }: { where: Where }) =>
      Promise.resolve(
        ROWS.filter(
          (r) =>
            r.companyId === where.companyId &&
            r.active === where.active &&
            typeof where.code === 'object' &&
            where.code.in.includes(r.code),
        ),
      ),
    ),
    create: jest.fn(({ data }: { data: object }) =>
      Promise.resolve({ id: 'new', ...data }),
    ),
    update: jest.fn(({ data }: { data: object }) =>
      Promise.resolve({ id: 't1', ...data }),
    ),
  };
  const audit = { record: jest.fn() };
  const transactions = {
    execute: jest.fn((fn: (p: unknown) => unknown) => fn({})),
  };
  const sources = new FormOptionSources();
  const service = new ProjectTypesService(
    repo as never,
    sources,
    audit as never,
    transactions as never,
  );
  service.onModuleInit();
  return { service, repo, audit, sources };
}

const FORM = {
  type: 'object',
  properties: {
    kind: { type: 'string', 'x-options-source': 'presales_project_types' },
  },
};

describe('CD-297 project types', () => {
  it('refuses a second type with the same code in the company', async () => {
    const { service } = build();
    await expect(
      service.create(actor, { code: 'NETWORK', name: 'ซ้ำ' }),
    ).rejects.toMatchObject({
      code: 'CONFLICT',
    });
  });

  it('answers 404 for a type of another company (SCOPE-03)', async () => {
    const { service } = build();
    await expect(
      service.update(actor, 't3', { name: 'x' }),
    ).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
  });

  it('writes the audit entry inside the same transaction as the change', async () => {
    const { service, audit } = build();
    await service.create(actor, { code: 'IOT', name: 'IoT' });
    expect(audit.record).toHaveBeenCalledWith(
      expect.objectContaining({
        eventType: 'presales_project_type.created',
        resourceType: 'presales_project_type',
      }),
      { prisma: {} },
    );
  });

  it('a request cannot be submitted with a closed or foreign project type', async () => {
    const { sources } = build();
    await expect(
      sources.assertValid('osd', FORM, { kind: 'NETWORK - Network' }),
    ).resolves.toBeUndefined();
    await expect(
      sources.assertValid('osd', FORM, { kind: 'LEGACY - เก่า' }),
    ).rejects.toMatchObject({
      code: 'VALIDATION_FAILED',
    });
    await expect(
      sources.assertValid('osd', FORM, { kind: 'CLOUD' }),
    ).rejects.toMatchObject({
      code: 'VALIDATION_FAILED',
    });
  });
});
