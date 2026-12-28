import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import {
  BaseRepository,
  PrismaService,
  TQueryClient,
} from '@request-management/share';
import { LINE_APPROVAL_EVENT } from './workflow-trigger-rules';

/** What a LINE approval card needs to know about one person. */
export interface LinePerson {
  /** `X-Acting-User` of the decision; a person without one cannot act through the API. */
  email: string | null;
  displayName: string;
  /** Their LINE in this company; null = not linked. */
  lineUserId: string | null;
  /** `NotificationPreference.lineApprovalEnabled`; no row = on (Q2, 18 ธ.ค. 2569). */
  lineApprovalEnabled: boolean;
}

export interface CurrentLineStep {
  approvalCase: {
    id: string;
    companyId: string;
    amount: Prisma.Decimal | null;
    currency: string | null;
    stepCount: number;
  };
  step: {
    id: string;
    stepNo: number;
    approverUserId: string | null;
    candidateUserIds: string[];
    lineWorkflowTriggerId: string | null;
  };
  request: {
    id: string;
    requestNo: string | null;
    typeCode: string;
    requesterId: string;
    formData: Prisma.JsonValue;
    neededByDate: Date | null;
    typeSnapshot: Prisma.JsonValue | null;
  } | null;
}

/** Reads for `LineApprovalDispatchService` — the case, the people, their LINE and their switch. */
@Injectable()
export class LineApprovalRepository extends BaseRepository<
  PrismaService['approvalStep']
> {
  constructor(prisma: PrismaService) {
    super(prisma);
  }

  protected delegate(client: TQueryClient) {
    return client.approvalStep;
  }

  /** The case's step now waiting, with its request; null when the case is no longer pending. */
  async currentStep(
    caseId: string,
    companyId: string,
  ): Promise<CurrentLineStep | null> {
    const found = await this.prisma.approvalCase.findFirst({
      where: { id: caseId, companyId, status: 'pending' },
      select: {
        id: true,
        companyId: true,
        amount: true,
        currency: true,
        currentStep: true,
        steps: {
          select: {
            id: true,
            stepNo: true,
            status: true,
            approverUserId: true,
            candidateUserIds: true,
            lineWorkflowTriggerId: true,
          },
          orderBy: { stepNo: 'asc' },
        },
        request: {
          select: {
            id: true,
            requestNo: true,
            typeCode: true,
            requesterId: true,
            formData: true,
            neededByDate: true,
            typeSnapshot: true,
          },
        },
      },
    });
    const step = found?.steps.find(
      (candidate) =>
        candidate.stepNo === found.currentStep && candidate.status === 'pending',
    );
    if (!found || !step) return null;
    return {
      approvalCase: {
        id: found.id,
        companyId: found.companyId,
        amount: found.amount,
        currency: found.currency,
        // what the approver is told: the levels actually asked
        stepCount: found.steps.filter((s) => s.status !== 'skipped').length,
      },
      step,
      request: found.request,
    };
  }

  /** The company's `approval.line` trigger, or null. */
  trigger(id: string, companyId: string) {
    return this.prisma.workflowTrigger.findFirst({
      where: { id, companyId, eventKey: LINE_APPROVAL_EVENT },
      select: { id: true, active: true },
    });
  }

  /** Delegations in force now for any of these approvers (the same rule as the in-app notice). */
  activeDelegations(companyId: string, delegators: readonly string[]) {
    const now = new Date();
    return this.prisma.delegation.findMany({
      where: {
        companyId,
        delegatorUserId: { in: [...delegators] },
        active: true,
        revokedAt: null,
        fromDate: { lte: now },
        toDate: { gte: now },
      },
      select: { delegatorUserId: true, delegateUserId: true },
    });
  }

  /**
   * Active members of the company among `userIds`, with their LINE here and
   * their switch. `alsoNamed` are read for their names only (the requester, the
   * approver a delegate covers for).
   */
  async people(
    companyId: string,
    userIds: readonly string[],
    alsoNamed: readonly string[] = [],
  ): Promise<Map<string, LinePerson>> {
    const ids = [...new Set([...userIds, ...alsoNamed])];
    const rows = await this.prisma.user.findMany({
      where: { id: { in: ids }, companies: { some: { companyId } } },
      select: {
        id: true,
        email: true,
        displayName: true,
        status: true,
        lineAccounts: {
          where: { companyId },
          select: { lineUserId: true },
        },
        notificationPreferences: {
          where: { companyId },
          select: { lineApprovalEnabled: true },
        },
      },
    });
    return new Map(
      rows.map((row) => [
        row.id,
        {
          email: row.email,
          displayName: row.displayName,
          // a deactivated person can neither decide nor be sent anything
          lineUserId:
            row.status === 'ACTIVE' ? (row.lineAccounts[0]?.lineUserId ?? null) : null,
          lineApprovalEnabled:
            row.notificationPreferences[0]?.lineApprovalEnabled ?? true,
        },
      ]),
    );
  }
}
