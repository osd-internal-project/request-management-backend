// --- requests -------------------------------------------------------------
export { RequestsModule } from './requests/requests.module';
export {
  RequestsService,
  // CD-276 — the assistant flags late service jobs by the same SLA rule
  overdueClockWhere,
} from './requests/requests.service';
export { RequestRepository } from './requests/request.repository';
export { toFormFields } from './requests/form-schema';
export {
  CreateIntegrationRequestDto,
  ListRequestsQueryDto,
  SUB_REQUEST_CHOICES,
  type SubRequestChoice,
} from './requests/dto/request.dto';
export { OPEN_STATUSES } from './requests/request-state-machine';
export {
  ACTIONS,
  ACTION_PERMISSIONS,
  availableActions,
  toRequestAction,
} from './requests/available-actions';
export type { ActionSpec, RequestAction } from './requests/available-actions';

// --- approvals ------------------------------------------------------------
export { ApprovalsModule } from './approvals/approvals.module';
export { ApprovalsService } from './approvals/approvals.service';
export { OpenCaseDto } from './approvals/dto/approval.dto';

// --- org chart ------------------------------------------------------------
export { AccessModule } from './access/access.module';
export { OrgUnitRepository } from './access/org-unit.repository';
export { CompanyMemberRepository } from './access/company-member.repository';

// --- caller resolution ----------------------------------------------------
export { PrincipalModule } from './principal/principal.module';
export { RemotePrincipalService } from './principal/remote-principal.service';
export { RemotePrincipalGuard } from './principal/remote-principal.guard';
export {
  API_KEY_PREFIX,
  ApiKeyService,
  CurrentApiKey,
  getApiKey,
  setApiKey,
} from './principal/api-key.service';
export type {
  ApiKeyContext,
  IntegrationPolicy,
  ResolvedApiKey,
} from './principal/api-key.service';
export {
  IntegrationCallLogService,
  type IntegrationCallMode,
} from './principal/integration-call-log.service';

// --- SCOPE-04 masking (registered in every service, or it is not masking) --
export { SensitiveReadAuditRecorder } from './policy/sensitive-read.recorder';

// --- CRM ------------------------------------------------------------------
export { CrmModule } from './crm/crm.module';
// งานขายอัตโนมัติ (5 พ.ย. 2569) — sales mailbox for OSD Workflow's routes
export { MailModule } from './mail/mail.module';
export { LineModule } from './line/line.module';
export { LineLinkService } from './line/line-link.service';
export { SalesAutomationService } from './mail/sales-automation.service';
export { LeadFilesModule } from './crm/lead-files.module';
export {
  LeadFilesService,
  MAX_LEAD_FILE_BYTES,
} from './crm/lead-files.service';
export { LEAD_FILE_BODY, LEAD_FILE_UPLOAD } from './crm/lead-files.controller';
export { SalesMailService } from './mail/sales-mail.service';
export {
  AcceptQuotationByEmailDto,
  CreateStandardQuotationDto,
  SendLeadEmailDto,
  SendQuotationEmailDto,
  SendRequirementRequestDto,
} from './mail/dto/sales-mail.dto';
export { CustomersService } from './crm/customers.service';
export { ProductCatalogService } from './crm/product-catalog.service';
export { SearchProductsQueryDto } from './products/products.controller';
export { CustomerImportService } from './crm/customer-import.service';
export { CrmAdminService } from './crm/crm-admin.service';
export { LeadsService } from './crm/leads.service';
export { LeadImportService } from './crm/lead-import.service';
export { LeadContactsService } from './crm/lead-contacts.service';
export { LeadStatusService } from './crm/lead-status.service';
export { OpportunityStagesService } from './crm/opportunity-stages.service';
export { LeadIntakeService } from './crm/lead-intake.service';
// CD-269 — a campaign's public form and the Lead Ads webhook
export { CampaignLeadIntakeService } from './crm/campaign-lead-intake.service';
export { LeadWorkflowService } from './crm/lead-workflow.service';
export { OpportunitiesService } from './crm/opportunities.service';
export { OpportunityActivitiesService } from './crm/opportunity-activities.service';
export { NegotiationsService } from './crm/negotiations.service';
export { PhoneReservationsService } from './crm/phone-reservations.service';
export { HandoversService } from './crm/handovers.service';
export { KycService } from './crm/kyc.service';
export { ContractsService } from './crm/contracts.service';
export { SalesReportService } from './crm/sales-report.service';
export { CrmDashboardService } from './crm/crm-dashboard.service';
export { LeadSalesDashboardService } from './crm/lead-sales-dashboard.service';
export { SalesTargetsService } from './crm/sales-targets.service';
export { CampaignsService } from './crm/campaigns.service';
export { TargetAccountsService } from './crm/target-accounts.service';
export { CustomerIntakeService } from './crm/customer-intake.service';
export {
  IntakeSubmissionDto,
  INTAKE_CHANNELS,
  type IntakeChannelCode,
} from './crm/dto/customer-intake.dto';
export { CustomerInvoicesService } from './crm/customer-invoices.service';
export { SaleOrdersService } from './crm/sale-orders.service';
export { QuotationsService } from './crm/quotations.service';
export { QuotationPrintService } from './crm/quotation-print.service';
export * from './crm/dto/customer.dto';
export * from './crm/dto/sales.dto';
export * from './crm/dto/quotation.dto';
export * from './crm/dto/lead-intake.dto';
export * from './crm/dto/lead-workflow.dto';

// --- after the deal: Pre-Sales → Legal → PM → Delivery → Service ---------
// What external-service's `presales|legal|pm|delivery|service` modules need
// (6 Oct 2026). Every service here is the one the screen route delegates to.
// Those that live in an `-http` module (they keep files) are declared again
// as providers there beside their own `StorageModule` — never the `-http`
// module itself, whose controllers would answer on the external port.
export { PresalesModule } from './presales/presales.module';
export { SolutionsService } from './presales/solutions.service';
// CD-298 — the gates OSD Workflow records
export { PresalesStatusService } from './presales/presales-status.service';
export * from './presales/presales-status.dto';
export { ProposalService } from './presales/proposal.service';
export { SolutionQuotationService } from './presales/solution-quotation.service';
export { HrModule } from './hr/hr.module';
export { PricingModule } from './pricing/pricing.module';
export { LegalContractsService } from './crm/legal-contracts.service';
export { ContractTermsService } from './crm/contract-terms.service';
export { ContractInstallmentsService } from './crm/contract-installments.service';
export { ContractObligationsService } from './crm/contract-obligations.service';
export {
  ContractAccessRepository,
  ContractDocumentRepository,
  CustomerContractRepository,
} from './crm/contract.repositories';
export { ListContractsQueryDto } from './crm/dto/legal-contract.dto';
export { PmModule } from './pm/pm.module';
export { ProjectsService } from './pm/projects.service';
export { MilestonesService } from './pm/milestones.service';
// CD-276 — the portfolio's health, for the assistant (timers off in external)
export { StatusReportsService } from './pm/status-reports.service';
export { PlanService } from './pm/plan.service';
export { ProgressService } from './pm/progress.service';
export { PaymentsService } from './pm/payments.service';
export { ListProjectsQueryDto, OpenProjectDto } from './pm/dto/project.dto';
export { DeliveryModule } from './delivery/delivery.module';
export { DeliveriesService } from './delivery/deliveries.service';
export { InstallmentBillingService } from './delivery/installment-billing.service';
export { ServiceHandoversService } from './delivery/service-handovers.service';
export { SupportModule } from './support/support.module';
// CD-265 — the knowledge base for AI channels (no controllers, no storage)
export { KbAiModule } from './kb/kb-ai.module';
// CD-267 — search by meaning, which KbService needs wherever it is declared
export { KbSemanticModule } from './kb/kb-semantic.module';
export { KbAiService, AI_CHANNELS } from './kb/kb-ai.service';
export { KbAiSearchDto, KbAiAnswerDto } from './kb/kb-ai.dto';
// CD-276 — staff search for the assistant, declared by external without KbModule's controller
export { KbService } from './kb/kb.service';
export { ServiceAssetsService } from './support/service-assets.service';
export { EntitlementsService } from './support/entitlements.service';
export { WorkOrdersService } from './support/work-orders.service';
export {
  ListAssetsQueryDto,
  ListEntitlementsQueryDto,
  ListWorkOrdersQueryDto,
  OpenWorkOrderDto,
} from './support/support.dto';

// ERP config parsing — external-service builds the same `erp.b1` block.
export { parseCompanyDbs } from './erp/sap-b1.config';

// การเบิก — external-service exposes it beside the screens (docs/features/disbursement.md).
export { DisbursementModule } from './disbursement/disbursement.module';
export { DisbursementsService } from './disbursement/disbursements.service';
export { PettyCashService } from './disbursement/petty-cash.service';
export * from './disbursement/disbursement.dto';
// CD-275 — the LLM Gateway: AI features in either service call LlmService
export { LlmModule } from './llm/llm.module';
// CD-279 — the MCP door logs each tool call into the AI audit log
export {
  McpCallLogService,
  type McpCallEntry,
} from './llm/mcp-call-log.service';
export { LlmService, type LlmCaller } from './llm/llm.service';
export type { ChatMessage, LlmUsage } from './llm/llm-client';
export { LLM_TASKS } from './llm/llm-tasks';
// CD-289 — a vendor pushes swept leads through external-service
export { SmartModule } from './smart/smart.module';
export { SmartIngestService } from './smart/smart-ingest.service';
export { PushProspectsDto } from './smart/smart.dto';
export { toFound } from './smart/smart.service';
// CD-23 AI CARE
export { CareModule } from './care/care.module';
export { CareService } from './care/care.service';
export {
  CareDeliveredDto,
  CareInboundDto,
  CareOpenCaseDto,
  CareOutboxQueryDto,
  CareReplyDto,
} from './care/care.dto';
// CD-291 — the do-not-contact register, for AI CARE and any channel that reaches people
export { ContactPreferencesModule } from './contact-preferences/contact-preferences.module';
export { DoNotContactService } from './contact-preferences/do-not-contact.service';
// CD-292 — D-Callcenter reports call results through external-service
export { SmartDialerService } from './smart/smart-dialer.service';
export { CallResultDto } from './smart/smart-calls.dto';
// G-07 — events raised through the external API queue webhooks too
export { WebhookModule } from './webhook/webhook.module';
// events raised through the external API start configured workflows too
export { WorkflowTriggerModule } from './workflow-trigger/workflow-trigger.module';
// End-to-End process log — OSD Workflow writes it through external-service
export { ProcessLogModule } from './process-log/process-log.module';
export { ProcessLogService } from './process-log/process-log.service';
// ตารางทีม — OSD Workflow asks who gets a piece of work, and tells people things
export { AssignmentModule } from './assignment/assignment.module';
export { AssignmentService } from './assignment/assignment.service';
export {
  AssignWorkDto,
  AssignmentResultDto,
  NotifyUserDto,
} from './assignment/dto/assignment.dto';
export { ProcessRefsService } from './process-log/process-refs.service';
export {
  ProcessRefsDto,
  ProcessRefsQueryDto,
} from './process-log/dto/process-refs.dto';
export {
  CreateProcessLogDto,
  ProcessLogPageDto,
  ProcessLogQueryDto,
  ProcessLogRowDto,
} from './process-log/dto/process-log.dto';
// agent records — Vuvagent closes the job it was handed through external-service
export { AgentRecordsModule } from './agent-records/agent-records.module';
export { AgentRecordsService } from './agent-records/agent-records.service';
export { CompleteAgentRecordDto } from './agent-records/dto/agent-record.dto';
// Company documents (settings) — external systems list and download them
export { DocumentsModule } from './documents/documents.module';
export { DocumentsService } from './documents/documents.service';
export { DocumentFilesService } from './documents/document-files.service';
export { DocumentsQueryDto } from './documents/documents.dto';
export { documentStream } from './documents/document-stream';
export { RunNumberClientModule } from './run-number/run-number-client.module';
export { FilesModule } from './files/files.module';
export { DocumentNumbersService } from './run-number/document-numbers.service';
export { RunNumberClient } from './run-number/run-number.client';
