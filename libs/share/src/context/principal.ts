import { createParamDecorator, ExecutionContext } from '@nestjs/common';
import type { Request } from 'express';
import { Permission } from '../policy/permissions';
import type { AccessSubject } from '../access/access-rules';

/** One company the caller belongs to (AUTH-05). */
export interface PrincipalCompany {
  readonly id: string;
  readonly name: string;
  readonly docPrefix: string;
  readonly isPrimary: boolean;
  /**
   * P6 (Q2): not a membership — a system admin holding `system.tenant.read`
   * entered it, and acts there with that company's `admin` role.
   */
  readonly via?: 'system';
}

/** True when the caller works in the active company through the system plane, not membership. */
export function enteredAsSystem(principal: Principal): boolean {
  return (
    principal.companies.find(
      (company) => company.id === principal.activeCompanyId,
    )?.via === 'system'
  );
}

/**
 * The caller, fully resolved for the active company.
 *
 * Built once per request: `user-service` reads it from its own tables,
 * `core-service` fetches it from `GET /internal/policy/resolve` and caches it
 * for the access token's lifetime. Everything downstream — guards, scope
 * filters, masking — reads this and nothing else.
 *
 * Permissions are always **for the active company** (ROLE-04): the same person
 * can be a manager in one company and a plain employee in another, and
 * `ledUnitIds` is likewise the groups they lead *in that company*.
 */
export interface Principal {
  readonly userId: string;
  readonly keycloakId: string;
  readonly username: string;
  readonly displayName: string;
  readonly email: string | null;

  readonly companies: readonly PrincipalCompany[];
  /**
   * Empty only for a freshly provisioned user with no company membership yet
   * — see {@link Principal.pendingOrgAssignment}.
   */
  readonly activeCompanyId: string;

  readonly orgUnitId: string | null;
  readonly supervisorUserId: string | null;
  /**
   * Every group this caller leads, plus every group beneath those.
   *
   * Resolved once here from `OrgClosure` rather than per query: it is read by
   * every request list, and walking the chart on each one is what the closure
   * table exists to avoid (§6.2's note, which outlived the scope levels).
   */
  readonly ledUnitIds: readonly string[];
  /**
   * Groups reached by the visibility level on this caller's roles.
   *
   * `Role.visibilityLevel` names a level of the chart; the subtree of the
   * caller's **own** nearest ancestor at that level is what it reaches, so the
   * same role placed on two people reaches two different branches. Read-only:
   * it feeds `reachableUnitIds` and nothing that decides whether a request may
   * be moved.
   */
  readonly levelUnitIds: readonly string[];
  /**
   * The caller's own unit and every unit above it (17 ธ.ค. 2569).
   *
   * A team's queue is the requests sent to a unit with nobody named; its
   * members are everybody in that unit's subtree, so "is X a team I belong
   * to" is "is X one of my ancestors". Resolved from `OrgClosure` with the
   * rest, so neither a list nor a claim walks the chart.
   *
   * Optional because core-service builds its principal from user-service's
   * JSON: during a rolling deploy the older service answers without it, and
   * no team queue is the answer the system gave the day before.
   */
  readonly memberUnitIds?: readonly string[];
  /**
   * Groups this caller may see through an `OrgUnitScope` grant.
   *
   * The other way into another group's work, beside leading one. Resolved from
   * the grants written on the caller's own unit and every unit above it, so a
   * grant at company level reaches everybody in the company.
   */
  readonly scopedUnitIds: readonly string[];
  /**
   * The subset of {@link Principal.scopedUnitIds} the caller may also **act**
   * in — grants ticked `canAct`.
   *
   * Two lists rather than a flag on one: reading somebody else's ticket and
   * moving it are different permissions, and `assertMayAct` is the only thing
   * standing between a person and another group's work.
   */
  readonly scopedActUnitIds: readonly string[];
  /**
   * Individual people whose work this caller may see through a scope grant
   * written to a person rather than to a group (4 ก.ย. 2569).
   *
   * The group lists above cannot express "this one designer covers this one
   * account manager" — naming either group hands over both in full.
   */
  readonly scopedUserIds: readonly string[];
  /**
   * The subset of {@link Principal.scopedUserIds} the caller may also **act**
   * on, for the same reason the unit lists are kept apart.
   */
  readonly scopedActUserIds: readonly string[];
  /**
   * What each scope grant lets this caller *do*, keyed by permission
   * (7 ก.ย. 2569).
   *
   * The two `scopedAct*` lists above are the union of every entry here, kept
   * so a service still running the previous release keeps working through a
   * rolling deploy. Everything that decides a single action reads this map
   * instead: a grant may carry `approval.decide` over RND's work and nothing at
   * all over Sale's, which one boolean could not say.
   *
   * Always intersected with {@link Principal.permissions} at the point of use —
   * a grant never hands out a permission the caller's roles do not already
   * hold, so what a person may do is always decided by their roles.
   */
  readonly scopedByPermission: Readonly<
    Record<string, { unitIds: readonly string[]; userIds: readonly string[] }>
  >;

  readonly roles: readonly string[];
  readonly permissions: readonly Permission[];
  /** `system.*` จาก `SystemUserRole` — แยกจาก `permissions` ไม่ union, ตรวจด้วย `@SystemPermissions`. */
  readonly systemPermissions: readonly Permission[];
  /** Sensitive fields this caller may see unmasked (SCOPE-04). */
  readonly sensitiveFieldsVisible: readonly string[];
  /**
   * Every field declared sensitive, as `resource.field`.
   *
   * The interceptor masks `sensitiveFieldsAll − sensitiveFieldsVisible`. Both
   * lists are needed: knowing only what a caller *may* see cannot tell you
   * what to hide, since an ordinary field would then look like a withheld one.
   */
  readonly sensitiveFieldsAll: readonly string[];

  /** True when the caller is a service account rather than a person. */
  readonly isServiceAccount: boolean;

  /**
   * AUTH-04: the user has signed in but an admin has not placed them in the
   * org chart yet. They hold no permissions and appear in the
   * "รอจัดสังกัด" queue; the frontend shows the waiting state rather than an
   * empty dashboard.
   */
  readonly pendingOrgAssignment: boolean;
}

/** Where the principal lives on the Express request. */
export const PRINCIPAL_KEY = 'principal' as const;

export interface RequestWithPrincipal extends Request {
  [PRINCIPAL_KEY]?: Principal;
}

export function getPrincipal(
  request: RequestWithPrincipal,
): Principal | undefined {
  return request[PRINCIPAL_KEY];
}

export function setPrincipal(
  request: RequestWithPrincipal,
  principal: Principal,
): void {
  request[PRINCIPAL_KEY] = principal;
}

/** Injects the resolved {@link Principal} into a controller handler. */
export const CurrentPrincipal = createParamDecorator(
  (_data: unknown, context: ExecutionContext): Principal | undefined =>
    getPrincipal(context.switchToHttp().getRequest<RequestWithPrincipal>()),
);

export function hasPermission(
  principal: Principal,
  permission: Permission,
): boolean {
  return principal.permissions.includes(permission);
}

/**
 * The facts {@link visibleRequestsWhere} and friends need, read off a
 * principal. One conversion in one place, so no caller assembles it by hand
 * and quietly leaves a field out.
 */
export function accessSubject(
  principal: Principal,
  /**
   * The people this caller currently covers for (APV-03).
   *
   * Not on the principal: a delegation is resolved at decision time, not at
   * submit, which is what makes work already sitting in a queue re-route to
   * whoever is covering. Caching it on a principal that lives for the token's
   * lifetime would undo that.
   *
   * Optional so the callers that ask "which rows exist" rather than "which are
   * mine to decide" need not pay for the lookup.
   */
  coveringUserIds: readonly string[] = [],
): AccessSubject {
  return {
    userId: principal.userId,
    activeCompanyId: principal.activeCompanyId,
    ledUnitIds: principal.ledUnitIds,
    levelUnitIds: principal.levelUnitIds ?? [],
    memberUnitIds: principal.memberUnitIds ?? [],
    scopedUnitIds: principal.scopedUnitIds,
    scopedActUnitIds: principal.scopedActUnitIds,
    /*
      `?? []` for the same reason `reachableUnitIds` carries one: core-service
      builds its principal from user-service's JSON, and during a rolling
      deploy the older service answers without these fields.
    */
    scopedUserIds: principal.scopedUserIds ?? [],
    scopedActUserIds: principal.scopedActUserIds ?? [],
    scopedDecideUnitIds:
      principal.scopedByPermission?.['approval.decide']?.unitIds ?? [],
    scopedDecideUserIds:
      principal.scopedByPermission?.['approval.decide']?.userIds ?? [],
    coveringUserIds,
    readsWholeCompany: hasPermission(principal, 'request.read.all'),
  };
}
