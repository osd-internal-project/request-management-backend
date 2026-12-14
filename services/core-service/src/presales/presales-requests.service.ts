import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import {
  AppError,
  salesAccessSubject,
  visibleSalesWhere,
} from '@request-management/share';
import type { Principal } from '@request-management/share';
import { OpportunityRepository } from '../crm/sales.repositories';
import { CrmConfigRepository } from '../crm/segment.repositories';
import { DomainEventsService } from '../events/domain-events.service';
import { DOMAIN_EVENTS, type DomainEventName } from '../events/event-catalog';
import { FormBindingRegistry } from '../requests/form-binding.registry';
import { RequestRepository } from '../requests/request.repository';
import {
  PRESALES_BIND_TARGET,
  REQUIRED_PRESALES_BINDINGS,
  presalesFactsOf,
} from './presales-request-rules';
import { presalesStatusOf } from './presales-status-rules';
import { PresalesRequestRepository } from './solution.repositories';

interface RequestFacts {
  id: string;
  companyId: string;
  requestNo: string | null;
  typeCode: string;
  refType: string | null;
  refId: string | null;
  formData: unknown;
  typeSnapshot: unknown;
  requestType: { formSchema: unknown; name: string };
}

interface DealRow {
  requestId: string;
  title: string;
  projectTypeCode: string | null;
  projectTypeName: string | null;
  priority: string | null;
  customerBudget: unknown;
  expectedCloseDate: Date | null;
  requiredDate: Date | null;
  gate: string | null;
  workPhase: string | null;
  request: { status: string; assigneeUserId: string | null };
}

/**
 * CD-297 — a Pre-Sales request is a Platform Request of the company's
 * "ขอ Solution" type. Its number, draft, attachments, return and cancel are
 * the request's own; this keeps the facts Pre-Sales lists by as columns,
 * rewritten whenever the request is (re)submitted.
 */
@Injectable()
export class PresalesRequestsService implements OnModuleInit {
  private readonly logger = new Logger(PresalesRequestsService.name);

  constructor(
    private readonly rows: PresalesRequestRepository,
    private readonly requests: RequestRepository,
    private readonly configs: CrmConfigRepository,
    private readonly opportunities: OpportunityRepository,
    private readonly events: DomainEventsService,
    private readonly bindings: FormBindingRegistry,
  ) {}

  onModuleInit(): void {
    // An admin may reword the form, but not drop a field the Inbox reads.
    this.bindings.register({
      target: PRESALES_BIND_TARGET,
      label: 'งาน Pre-Sales',
      typeCodes: (companyId) => this.typeCodes(companyId),
      required: () => REQUIRED_PRESALES_BINDINGS,
    });
    this.listen(DOMAIN_EVENTS.requestSubmitted);
    this.listen(DOMAIN_EVENTS.requestResubmitted);
  }

  private listen(name: DomainEventName): void {
    this.events.on(name, (event) => {
      const { request_id: requestId, company_id: companyId } =
        event.payload as { request_id?: string; company_id?: string };
      if (!requestId || !companyId) return Promise.resolve();
      // Handlers only log: the request is already submitted, and `sync` can be run again.
      return this.sync(requestId, companyId).then(
        () => undefined,
        (error: Error) =>
          this.logger.warn(`presales ${name} ${requestId}: ${error.message}`),
      );
    });
  }

  /** Writes the index row of one request; a request of another type is left alone. */
  async sync(requestId: string, companyId: string): Promise<boolean> {
    const request = (await this.requests.findFirst({
      where: { id: requestId, companyId },
      select: {
        id: true,
        companyId: true,
        requestNo: true,
        typeCode: true,
        refType: true,
        refId: true,
        formData: true,
        typeSnapshot: true,
        requestType: { select: { formSchema: true, name: true } },
      },
    })) as RequestFacts | null;
    if (!request) return false;
    if (!(await this.typeCodes(request.companyId)).includes(request.typeCode)) {
      return false;
    }

    // The form as it stood at submit — a later edit of the type does not re-read old answers.
    const snapshot = asRecord(request.typeSnapshot);
    const facts = presalesFactsOf(
      snapshot.formSchema ?? request.requestType.formSchema,
      request.formData,
    );
    const data = {
      opportunityCode: await this.dealCodeOf(request),
      // A form from before CD-297 has no title; the type's name is what the list showed then.
      title: facts.title || request.requestType.name,
      projectTypeCode: facts.projectTypeCode,
      projectTypeName: facts.projectTypeName,
      priority: facts.priority,
      customerBudget: facts.customerBudget,
      expectedCloseDate: facts.expectedCloseDate,
      requiredDate: facts.requiredDate,
    };
    await this.rows.upsert({
      where: { requestId: request.id },
      create: { companyId: request.companyId, requestId: request.id, ...data },
      update: data,
    });
    return true;
  }

  /** The deal's Pre-Sales requests, by request id — for whoever can see the deal. */
  async forDeal(opportunityId: string, actor: Principal) {
    const deal = (await this.opportunities.findFirst({
      where: {
        id: opportunityId,
        AND: [visibleSalesWhere(salesAccessSubject(actor))],
      },
      select: { companyId: true, opportunityCode: true },
    })) as { companyId: string; opportunityCode: string } | null;
    // SCOPE-03: out of reach answers 404.
    if (!deal) throw new AppError('NOT_FOUND', 'ไม่พบโอกาสการขายที่ระบุ');
    const rows = (await this.rows.findMany({
      where: {
        companyId: deal.companyId,
        opportunityCode: deal.opportunityCode,
      },
      orderBy: { createdAt: 'desc' },
      select: {
        requestId: true,
        title: true,
        projectTypeCode: true,
        projectTypeName: true,
        priority: true,
        customerBudget: true,
        expectedCloseDate: true,
        requiredDate: true,
        // CD-298 — the one status name the deal's card shows
        gate: true,
        workPhase: true,
        request: { select: { status: true, assigneeUserId: true } },
      },
    })) as unknown as DealRow[];
    return rows.map(({ request, ...row }) => ({
      ...row,
      status: presalesStatusOf({
        requestStatus: request.status,
        gate: row.gate,
        workPhase: row.workPhase,
        assigned: !!request.assigneeUserId,
      }),
    }));
  }

  /** The deal a request names — its reference holds the deal's code or its id. */
  private async dealCodeOf(
    request: Pick<RequestFacts, 'companyId' | 'refType' | 'refId'>,
  ): Promise<string | null> {
    if (request.refType !== 'opportunity' || !request.refId) return null;
    const deal = (await this.opportunities.findFirst({
      where: {
        companyId: request.companyId,
        OR: [{ opportunityCode: request.refId }, { id: request.refId }],
      },
      select: { opportunityCode: true },
    })) as { opportunityCode: string } | null;
    return deal?.opportunityCode ?? null;
  }

  /** The "ขอ Solution" type of that company — or of every company when none is given. */
  private async typeCodes(companyId?: string): Promise<string[]> {
    const configs = (await this.configs.findMany({
      where: {
        ...(companyId ? { companyId } : {}),
        solutionRequestTypeCode: { not: null },
      },
      select: { solutionRequestTypeCode: true },
    })) as { solutionRequestTypeCode: string | null }[];
    return [
      ...new Set(
        configs
          .map((config) => config.solutionRequestTypeCode)
          .filter((code): code is string => Boolean(code)),
      ),
    ];
  }
}

function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}
