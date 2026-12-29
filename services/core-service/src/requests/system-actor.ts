import type { Principal } from '@request-management/share';

/**
 * The system acting on a request in one company. Events and the audit log then
 * name nobody (`actorId` null) and carry the label `system`, which is what the
 * timeline draws as the system's own step.
 */
export function systemActor(companyId: string): Principal {
  return {
    userId: 'system',
    keycloakId: 'system',
    username: 'system',
    displayName: 'system',
    email: null,
    companies: [],
    activeCompanyId: companyId,
    orgUnitId: null,
    supervisorUserId: null,
    ledUnitIds: [],
    levelUnitIds: [],
    scopedUnitIds: [],
    scopedActUnitIds: [],
    scopedUserIds: [],
    scopedActUserIds: [],
    scopedByPermission: {},
    roles: [],
    permissions: [],
    systemPermissions: [],
    sensitiveFieldsVisible: [],
    sensitiveFieldsAll: [],
    isServiceAccount: true,
    pendingOrgAssignment: false,
  };
}
