/**
 * The SLA rules of 28 ธ.ค. 2569, and which requests they apply to.
 *
 * User decision: a request that existed before them keeps the clock, the
 * reminders and the closing it had. `Request.slaRules` is stamped at the first
 * submit and never afterwards, so null means "from before" for good.
 */
export const SLA_RULES = 2;

/** Whether the rules of 28 ธ.ค. 2569 govern this request's clock and reminders. */
export function followsSlaRules(request: {
  slaRules?: number | null;
}): boolean {
  return (request.slaRules ?? 0) >= SLA_RULES;
}

/**
 * Handed on mid-work and not accepted yet: `assigneeUserId` names the person who
 * must press รับเรื่อง, and nobody works on it until they do. Applies to every
 * request, old ones too — it is about who acts, not about the clock.
 */
export function awaitsAcceptance(request: {
  handoverAt?: Date | null;
}): boolean {
  return Boolean(request.handoverAt);
}

/** What ends a pending hand-over: accepted, declined, returned or cancelled. */
export const NO_HANDOVER = {
  handoverAt: null,
  handoverFromUserId: null,
  handoverByUserId: null,
} as const;
