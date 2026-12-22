import { Injectable } from '@nestjs/common';
import {
  AppError,
  BaseRepository,
  PrismaService,
  TQueryClient,
  TxOption,
} from '@request-management/share';
import type { Prisma, User } from '@prisma/client';
import type { IamIdentity } from '../auth/iam-auth.service';

/** Claims we can trust from a verified Keycloak access token. */
export interface KeycloakUserClaims {
  keycloakId: string;
  username: string;
  email: string | null;
  displayName: string;
  firstName?: string | null;
  lastName?: string | null;
  /** Realm roles on the token, cached for display on screen A3. */
  keycloakRoles?: readonly string[];
}

/** Which claim found the existing row at login. */
export type IdentityMatch = 'keycloakId' | 'username' | 'email';

function sameText(a: string, b: string): boolean {
  return a.toLowerCase() === b.toLowerCase();
}

/** What the user directory prints beside a realm account (see below). */
export interface DirectoryProfile {
  position: string | null;
  orgUnitName: string | null;
  /** Groups this person heads, in the active company. */
  managedUnitNames: string[];
  /** System role names held in the active company (ROLE-04). */
  roles: string[];
}

/** Every `users` query lives here; callers never touch PrismaService. */
@Injectable()
export class UsersRepository extends BaseRepository<PrismaService['user']> {
  constructor(prisma: PrismaService) {
    super(prisma);
  }

  protected delegate(client: TQueryClient) {
    return client.user;
  }

  findByKeycloakId(
    keycloakId: string,
    option?: TxOption,
  ): Promise<User | null> {
    return this.findUnique({ where: { keycloakId } }, option);
  }

  findByIamUserId(iamUserId: string, option?: TxOption): Promise<User | null> {
    return this.findUnique({ where: { iamUserId } }, option);
  }

  findById(id: string, option?: TxOption): Promise<User | null> {
    return this.findUnique({ where: { id } }, option);
  }

  /**
   * The active profile holding this email address — how the external API
   * names the person a chatbot is acting for.
   *
   * `status: ACTIVE` is part of the lookup, not a check the caller makes
   * afterwards: a suspended account must be indistinguishable from an unknown
   * one here, or the answer tells an outside caller which addresses exist.
   *
   * `email` is unique in the schema, but `findFirst` is used rather than
   * `findUnique` because the status narrows it — Prisma will not take a
   * non-unique field in a `findUnique` where.
   */
  findActiveByEmail(email: string, option?: TxOption): Promise<User | null> {
    return this.findFirst({ where: { email, status: 'ACTIVE' } }, option);
  }

  /**
   * AUTH-04 JIT provisioning: the first login creates the profile from token
   * claims. Org placement is left null on purpose — an admin assigns it, and
   * until then the user shows up in the "รอจัดสังกัด" queue and cannot submit
   * a request (there would be no step-1 approver).
   *
   * Matches on `keycloakId` first, then falls back to `username`, adopting the
   * new subject id. That second lookup is not cosmetic: `username` is unique,
   * so when a realm is rebuilt or a user recreated, the same person returns
   * with a different `sub` — and a plain upsert on `keycloakId` would try to
   * INSERT and die on the username constraint, locking them out of a system
   * they are perfectly entitled to use. Adopting the new id keeps their org
   * placement, roles, and history intact.
   *
   * The fallback ignores letter case and also tries `email` (15 Dec 2026, user
   * decision: `email_verified` is not required). Two rows answering is a
   * conflict, never a guess.
   */
  async upsertFromClaims(
    claims: KeycloakUserClaims,
    option?: TxOption,
  ): Promise<{
    user: User;
    relinkedFrom: string | null;
    matchedBy: IdentityMatch | null;
  }> {
    const now = new Date();

    const profile = {
      username: claims.username,
      email: claims.email,
      displayName: claims.displayName,
      firstName: claims.firstName ?? undefined,
      lastName: claims.lastName ?? undefined,
      keycloakRoles: [...(claims.keycloakRoles ?? [])],
      lastLoginAt: now,
    };

    const sameSubject = await this.findByKeycloakId(claims.keycloakId, option);
    const existing = sameSubject ?? (await this.findByNameOrEmail(claims, option));
    const matchedBy: IdentityMatch | null = sameSubject
      ? 'keycloakId'
      : existing
        ? sameText(existing.username, claims.username)
          ? 'username'
          : 'email'
        : null;

    if (existing) {
      // A Thai name comes from the HR register; the shared id24 realm only holds the English one.
      const keepThaiName = /[฀-๿]/.test(existing.displayName);

      const user = await this.update(
        {
          where: { id: existing.id },
          // Re-key onto the current subject id when the realm has changed.
          data: {
            ...profile,
            displayName: keepThaiName ? existing.displayName : profile.displayName,
            // A token without the claim says nothing about the address; keep it
            // so `X-Acting-User` and the directory still find this person.
            email: profile.email ?? existing.email,
            keycloakId: claims.keycloakId,
          },
        },
        option,
      );
      const relinkedFrom =
        existing.keycloakId === claims.keycloakId ? null : existing.keycloakId;
      return { user, relinkedFrom, matchedBy };
    }

    const user = await this.create(
      {
        data: {
          ...profile,
          keycloakId: claims.keycloakId,
          firstLoginAt: now,
        },
      },
      option,
    );
    return { user, relinkedFrom: null, matchedBy: null };
  }

  /**
   * AUTH-04 for a Platform IAM login. IAM has no username, so an unlinked Member
   * is matched by email alone; `username` and `keycloakId` are never touched,
   * which keeps Keycloak tokens for the same person working (MCP, X-User-Token)
   * and lets a deployment switch back.
   *
   * `relinkedFrom` is present only when an existing row changed its link:
   * `null` for the first one, the old id when the Member was recreated.
   */
  async upsertFromIam(
    identity: IamIdentity,
    option?: TxOption,
  ): Promise<{ user: User; relinkedFrom?: string | null }> {
    const now = new Date();
    const linked = await this.findByIamUserId(identity.sub, option);
    const existing =
      linked ?? (await this.findOneByEmail(identity.email, option));

    if (existing) {
      const user = await this.update(
        {
          where: { id: existing.id },
          data: {
            iamUserId: identity.sub,
            lastLoginAt: now,
            firstLoginAt: existing.firstLoginAt ?? now,
          },
        },
        option,
      );
      return linked ? { user } : { user, relinkedFrom: existing.iamUserId };
    }

    const user = await this.create(
      {
        data: {
          iamUserId: identity.sub,
          // Not a Keycloak subject; a later Keycloak login replaces it by email.
          keycloakId: `iam:${identity.sub}`,
          username: identity.email.toLowerCase(),
          email: identity.email,
          displayName: identity.name ?? identity.email,
          firstName: identity.firstName,
          lastName: identity.lastName,
          firstLoginAt: now,
          lastLoginAt: now,
        },
      },
      option,
    );
    return { user };
  }

  private async findOneByEmail(
    email: string,
    option?: TxOption,
  ): Promise<User | null> {
    const rows: User[] = await this.findMany(
      { where: { email: { equals: email, mode: 'insensitive' } }, take: 2 },
      option,
    );
    if (rows.length > 1) {
      throw new AppError(
        'USER_IDENTITY_CONFLICT',
        'บัญชีนี้ตรงกับผู้ใช้มากกว่าหนึ่งคนในระบบ กรุณาติดต่อผู้ดูแลระบบ',
        [{ field: 'email', reason: 'ตรงกับผู้ใช้มากกว่าหนึ่งคน' }],
      );
    }
    return rows[0] ?? null;
  }

  /** The one row this login's username or email names; two rows is a conflict. */
  private async findByNameOrEmail(
    claims: KeycloakUserClaims,
    option?: TxOption,
  ): Promise<User | null> {
    const rows: User[] = await this.findMany(
      {
        where: {
          OR: [
            { username: { equals: claims.username, mode: 'insensitive' } },
            ...(claims.email
              ? [{ email: { equals: claims.email, mode: 'insensitive' as const } }]
              : []),
          ],
        },
        take: 2,
      },
      option,
    );

    if (rows.length > 1) {
      throw new AppError(
        'USER_IDENTITY_CONFLICT',
        'บัญชีนี้ตรงกับผู้ใช้มากกว่าหนึ่งคนในระบบ กรุณาติดต่อผู้ดูแลระบบ',
        [
          { field: 'username', reason: 'ตรงกับผู้ใช้มากกว่าหนึ่งคน' },
          { field: 'email', reason: 'ตรงกับผู้ใช้มากกว่าหนึ่งคน' },
        ],
      );
    }
    return rows[0] ?? null;
  }

  /** Members of one org unit, with the supervisor A3 prints beside each name. */
  findMembersOf(
    orgUnitId: string,
    option?: TxOption,
  ): Promise<
    (User & { supervisor: { id: string; displayName: string } | null })[]
  > {
    const client = option?.prisma ?? this.prisma;

    return client.user.findMany({
      where: { status: 'ACTIVE', companies: { some: { orgUnitId } } },
      include: { supervisor: { select: { id: true, displayName: true } } },
      orderBy: { displayName: 'asc' },
    });
  }

  /** The same, across a set of units — used for a whole subtree at once. */
  findMembersOfMany(
    orgUnitIds: readonly string[],
    option?: TxOption,
  ): Promise<
    (User & { supervisor: { id: string; displayName: string } | null })[]
  > {
    const client = option?.prisma ?? this.prisma;

    if (!orgUnitIds.length) return Promise.resolve([]);

    return client.user.findMany({
      where: {
        status: 'ACTIVE',
        companies: { some: { orgUnitId: { in: [...orgUnitIds] } } },
      },
      include: { supervisor: { select: { id: true, displayName: true } } },
      orderBy: { displayName: 'asc' },
    });
  }

  /** AUTH-04: everyone who has logged in but has no org unit yet. */
  /**
   * Display names for a set of ids, for callers that hold ids and need labels.
   *
   * One query rather than a lookup per id: the approval preview resolves a
   * whole chain at once, and a round trip per approver would make a keystroke
   * on the amount field cost several.
   */
  async displayNamesOf(
    ids: readonly string[],
    option?: TxOption,
  ): Promise<Record<string, string>> {
    const unique = [...new Set(ids)];
    if (!unique.length) return {};

    const rows = (await this.findMany(
      {
        where: { id: { in: unique } },
        select: { id: true, displayName: true },
      },
      option,
    )) as { id: string; displayName: string }[];

    return Object.fromEntries(rows.map((row) => [row.id, row.displayName]));
  }

  /**
   * Job title, team, the groups they head, and their roles.
   *
   * Keyed on username rather than id because the caller holds Keycloak
   * accounts, and `username` is the only field the realm and this database
   * are guaranteed to agree on — `keycloakId` is absent until first login,
   * which is exactly the case this lookup has to survive.
   */
  async profilesByUsername(
    usernames: readonly string[],
    /**
     * The company the two per-company facts are read for. An empty string —
     * a service account with no active company — matches nothing, so those
     * columns come back empty rather than mixing every company's answer.
     */
    companyId: string,
    option?: TxOption,
  ): Promise<Record<string, DirectoryProfile>> {
    const unique = [...new Set(usernames)];
    if (!unique.length) return {};

    // `findMany` on the base repository is typed to whole `User` rows, and
    // three of the four facts here live on relations. `findMembersOf` reaches
    // for the client the same way for the same reason.
    const client = option?.prisma ?? this.prisma;

    const rows = await client.user.findMany({
      where: { username: { in: unique } },
      select: {
        username: true,
        position: true,
        companies: {
          where: { companyId },
          select: { orgUnit: { select: { name: true } } },
        },
        /*
          Which groups this person heads. Read through the relation rather than
          querying `org_units` separately so the whole page stays one round
          trip — the same reason position and team travel with it.

          Inactive groups are left out: a head of a group on its way off the
          chart is not a fact worth printing beside their name.
        */
        managedUnits: {
          where: { active: true, companyId },
          select: { name: true },
          orderBy: { name: 'asc' },
        },
        /*
          Roles are per company (ROLE-04), so the caller's active company is
          what decides which ones are shown. Without a company — a service
          account reading the directory — none are, rather than all of them:
          listing every company's roles beside one name would say something
          that is not true in any of them.
        */
        roles: {
          where: { companyId, role: { active: true } },
          select: { role: { select: { name: true } } },
          orderBy: { grantedAt: 'asc' },
        },
      },
    });

    return Object.fromEntries(
      rows.map((row) => [
        row.username,
        {
          position: row.position,
          orgUnitName: row.companies[0]?.orgUnit?.name ?? null,
          managedUnitNames: row.managedUnits.map((unit) => unit.name),
          roles: row.roles.map((held) => held.role.name),
        },
      ]),
    );
  }

  findUnassigned(option?: TxOption): Promise<User[]> {
    return this.findMany(
      {
        // nobody has placed them in any company's chart yet
        where: {
          status: 'ACTIVE',
          companies: { none: { orgUnitId: { not: null } } },
        },
        orderBy: { firstLoginAt: 'desc' },
      },
      option,
    );
  }

  assignOrg(
    id: string,
    data: {
      orgUnitId?: string | null;
      supervisorUserId?: string | null;
      primaryCompanyId?: string | null;
    },
    option?: TxOption,
  ): Promise<User> {
    return this.update({ where: { id }, data }, option);
  }

  search(
    where: Prisma.UserWhereInput,
    args: {
      skip: number;
      take: number;
      orderBy?: Prisma.UserOrderByWithRelationInput;
    },
    option?: TxOption,
  ): Promise<User[]> {
    return this.findMany(
      {
        where,
        skip: args.skip,
        take: args.take,
        orderBy: args.orderBy ?? { displayName: 'asc' },
      },
      option,
    );
  }

  countWhere(where: Prisma.UserWhereInput, option?: TxOption): Promise<number> {
    return this.count({ where }, option);
  }

  /**
   * One page of the admin Users screen, profile and per-company facts together.
   *
   * The same four relation-backed facts `profilesByUsername` reads, but keyed
   * on the row rather than on a username handed in from the realm — because
   * this screen now starts from this database instead of from Keycloak.
   *
   * No `status` filter. `DirectoryService.searchUsers` pins its results to
   * `ACTIVE` because it answers "who may I pick", and picking a suspended
   * colleague is a mistake. An administrator's list answers a different
   * question, and a suspended account that silently vanishes from it is how
   * somebody concludes the account was deleted.
   */
  async adminDirectory(
    where: Prisma.UserWhereInput,
    companyId: string,
    args: { skip: number; take: number },
    option?: TxOption,
  ): Promise<AdminDirectoryRow[]> {
    const client = option?.prisma ?? this.prisma;

    return client.user.findMany({
      where,
      skip: args.skip,
      take: args.take,
      orderBy: { displayName: 'asc' },
      select: {
        id: true,
        username: true,
        displayName: true,
        firstName: true,
        lastName: true,
        email: true,
        status: true,
        position: true,
        employeeId: true,
        extension: true,
        startWork: true,
        phone: true,
        companies: {
          where: { companyId },
          select: { orgUnit: { select: { name: true } } },
        },
        managedUnits: {
          where: { active: true, companyId },
          select: { name: true },
          orderBy: { name: 'asc' },
        },
        roles: {
          where: { companyId, role: { active: true } },
          select: { role: { select: { name: true } } },
          orderBy: { grantedAt: 'asc' },
        },
      },
    });
  }
}

/** One row of {@link UsersRepository.adminDirectory}. */
export type AdminDirectoryRow = Prisma.UserGetPayload<{
  select: {
    id: true;
    username: true;
    displayName: true;
    firstName: true;
    lastName: true;
    email: true;
    status: true;
    position: true;
    employeeId: true;
    extension: true;
    startWork: true;
    phone: true;
    companies: { select: { orgUnit: { select: { name: true } } } };
    managedUnits: { select: { name: true } };
    roles: { select: { role: { select: { name: true } } } };
  };
}>;
