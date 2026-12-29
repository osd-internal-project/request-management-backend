import type { Prisma } from '@prisma/client';

/** Timeline entries that say the work moved from one person to another. */
export const MOVE_EVENTS: readonly string[] = [
  'ASSIGNED',
  'HANDOVER',
  'TRANSFERRED',
  'RECEIVER_CHANGED',
  // The answer to work handed on mid-way (28 ธ.ค. 2569).
  'HANDOVER_ACCEPTED',
  'HANDOVER_DECLINED',
  // A sub-request's requester, moved along with its main request (24 ธ.ค. 2569).
  'request.requester_changed',
  'service.oncall.dispatched',
  'service.oncall.escalated',
];

export interface MovedPerson {
  readonly id: string;
  readonly displayName: string;
  readonly employeeId: string | null;
}

export interface MovedPeople {
  /** Set on a move only; an end is null when it is a team's queue, not a person. */
  readonly moved?: {
    readonly from: MovedPerson | null;
    readonly to: MovedPerson | null;
    /** Set when the receiving team changed with it (23 ธ.ค. 2569). */
    readonly team?: { readonly from: string | null; readonly to: string };
  };
}

interface TimelineEvent {
  readonly type: string;
  readonly data: Prisma.JsonValue;
}

interface PeopleClient {
  readonly user: {
    findMany(args: {
      where: { id: { in: string[] } };
      select: { id: true; displayName: true; employeeId: true };
    }): PromiseLike<MovedPerson[]>;
  };
  readonly orgUnit: {
    findMany(args: {
      where: { id: { in: string[] } };
      select: { id: true; name: true };
    }): PromiseLike<{ id: string; name: string }[]>;
  };
}

/** The `from` and `to` a move wrote; null for an entry that is not a move. */
function endsOf(event: TimelineEvent) {
  if (!MOVE_EVENTS.includes(event.type)) return null;
  const data = event.data;
  if (typeof data !== 'object' || data === null || Array.isArray(data)) {
    return null;
  }
  const idOf = (value: unknown) =>
    typeof value === 'string' && value ? value : null;
  const ends = {
    from: idOf(data.from),
    to: idOf(data.to),
    teamFrom: idOf(data.org_unit_from),
    teamTo: idOf(data.org_unit_to),
  };
  // Imported entries carry neither: nothing to say about who moved it to whom.
  return ends.from || ends.to || ends.teamTo ? ends : null;
}

/**
 * Names the two ends of every move on a timeline (23 ธ.ค. 2569). The event
 * keeps ids, so the log stays true when a person is renamed; one query each
 * for people and teams answers the whole timeline, and a request that never
 * moved asks nothing.
 */
export async function withMovedPeople<T extends TimelineEvent>(
  client: PeopleClient,
  events: readonly T[],
): Promise<(T & MovedPeople)[]> {
  const ids = new Set<string>();
  const teamIds = new Set<string>();
  for (const event of events) {
    const ends = endsOf(event);
    if (ends?.from) ids.add(ends.from);
    if (ends?.to) ids.add(ends.to);
    if (ends?.teamFrom) teamIds.add(ends.teamFrom);
    if (ends?.teamTo) teamIds.add(ends.teamTo);
  }
  if (!ids.size && !teamIds.size) return [...events];

  const teams = new Map(
    teamIds.size
      ? (
          await client.orgUnit.findMany({
            where: { id: { in: [...teamIds] } },
            select: { id: true, name: true },
          })
        ).map((unit) => [unit.id, unit.name] as const)
      : [],
  );
  const teamOf = (id: string) => teams.get(id) ?? id;

  const people = new Map(
    (
      await client.user.findMany({
        where: { id: { in: [...ids] } },
        select: { id: true, displayName: true, employeeId: true },
      })
    ).map((person) => [person.id, person]),
  );
  const personOf = (id: string | null) =>
    id ? (people.get(id) ?? { id, displayName: id, employeeId: null }) : null;

  return events.map((event) => {
    const ends = endsOf(event);
    if (!ends) return event;
    return {
      ...event,
      moved: {
        from: personOf(ends.from),
        to: personOf(ends.to),
        ...(ends.teamTo
          ? {
              team: {
                from: ends.teamFrom ? teamOf(ends.teamFrom) : null,
                to: teamOf(ends.teamTo),
              },
            }
          : {}),
      },
    };
  });
}
