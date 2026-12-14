import { Module } from '@nestjs/common';
import { PrismaTransactionService } from '@request-management/share';
import { CrmModule } from '../crm/crm.module';
import {
  OpportunityRepository,
  QuotationRepository,
} from '../crm/sales.repositories';
import { CrmConfigRepository } from '../crm/segment.repositories';
import { RequestsModule } from '../requests/requests.module';
import { CompanyRepository } from '../crm/product.repositories';
import {
  SolutionFileRepository,
  SolutionRepository,
  SolutionRequirementRepository,
  SolutionClarificationRepository,
  SolutionRiskRepository,
  SolutionDemoRepository,
  SolutionDemoEquipmentRepository,
  SolutionDemoFindingRepository,
  SolutionTorRepository,
  SolutionTorFileRepository,
  SolutionTorClauseRepository,
  SolutionPartnerQuoteRepository,
  PresalesPartnerRepository,
  PresalesPartnerFileRepository,
  SolutionVersionRepository,
  PresalesProjectTypeRepository,
  PresalesRequestRepository,
  PresalesRequestStatusEventRepository,
} from './solution.repositories';
import { WorkflowTriggerModule } from '../workflow-trigger/workflow-trigger.module';
import { PresalesStatusService } from './presales-status.service';
import { PresalesRequestsService } from './presales-requests.service';
import { ProjectTypesService } from './project-types.service';

/**
 * CD-11 Pre-Sales — the domain half. The service itself needs object
 * storage, so it lives with the controller in {@link PresalesHttpModule}.
 */
@Module({
  imports: [CrmModule, RequestsModule, WorkflowTriggerModule],
  providers: [
    SolutionRepository,
    SolutionVersionRepository,
    SolutionFileRepository,
    SolutionRequirementRepository,
    SolutionClarificationRepository,
    SolutionRiskRepository,
    SolutionDemoRepository,
    SolutionDemoEquipmentRepository,
    SolutionDemoFindingRepository,
    SolutionTorRepository,
    SolutionTorFileRepository,
    SolutionTorClauseRepository,
    SolutionPartnerQuoteRepository,
    PresalesPartnerRepository,
    PresalesPartnerFileRepository,
    CompanyRepository,
    OpportunityRepository,
    // CD-198 — quotations started from a Solution
    QuotationRepository,
    CrmConfigRepository,
    PrismaTransactionService,
    // CD-297 — here, not in the HTTP half: a request submitted through the
    // external API must be indexed and its form checked too.
    PresalesProjectTypeRepository,
    PresalesRequestRepository,
    PresalesRequestStatusEventRepository,
    ProjectTypesService,
    PresalesRequestsService,
    PresalesStatusService,
  ],
  exports: [
    CrmModule,
    QuotationRepository,
    RequestsModule,
    SolutionRepository,
    SolutionVersionRepository,
    SolutionFileRepository,
    SolutionRequirementRepository,
    SolutionClarificationRepository,
    SolutionRiskRepository,
    SolutionDemoRepository,
    SolutionDemoEquipmentRepository,
    SolutionDemoFindingRepository,
    SolutionTorRepository,
    SolutionTorFileRepository,
    SolutionTorClauseRepository,
    SolutionPartnerQuoteRepository,
    PresalesPartnerRepository,
    PresalesPartnerFileRepository,
    CompanyRepository,
    OpportunityRepository,
    CrmConfigRepository,
    PrismaTransactionService,
    ProjectTypesService,
    PresalesRequestsService,
    PresalesStatusService,
  ],
})
export class PresalesModule {}
