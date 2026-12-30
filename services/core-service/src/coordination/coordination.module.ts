import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { StorageModule, type StorageOptions } from '@request-management/share';
import { AccessModule } from '../access/access.module';
import { CustomerContractRepository } from '../crm/contract.repositories';
import {
  CustomerContactRepository,
  CustomerLocationRepository,
} from '../crm/customer-child.repositories';
import { CustomerRepository } from '../crm/customer.repository';
import {
  CompanyRepository,
  ProductRepository,
} from '../crm/product.repositories';
import { FilesModule } from '../files/files.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { RunNumberClientModule } from '../run-number/run-number-client.module';
import {
  ServiceAssetRepository,
  ServiceCalendarRepository,
} from '../support/support.repositories';
import { CallLogAttachmentsService } from './call-log-attachments.service';
import { CallLogFollowUpService } from './call-log-follow-up.service';
import { CallLogReader } from './call-log-reader.service';
import { CallLogsService } from './call-logs.service';
import { ContactReader } from './contact-reader.service';
import { CoordinationExportService } from './coordination-export.service';
import { CoordinationFilesService } from './coordination-files.service';
import { CoordinationLookupsService } from './coordination-lookups.service';
import { CoordinationNumbersService } from './coordination-numbers.service';
import { CoordinationRefsService } from './coordination-refs.service';
import { CoordinationSettingsService } from './coordination-settings.service';
import { CustomerCoordinationService } from './customer-coordination.service';
import { CoordinationTimeline } from './coordination-timeline.service';
import {
  CallLogAttachmentRepository,
  CallLogCommentRepository,
  CallLogEventRepository,
  CallLogRepository,
  CoordinationOptionRepository,
  TicketAttachmentRepository,
  TicketCommentRepository,
  TicketEventRepository,
  TicketJobTypeRepository,
  TicketRepository,
  TicketSlaClockRepository,
  TicketSymptomRepository,
  TicketWorkLogRepository,
  TicketWorkTypeRepository,
} from './coordination.repositories';
import { TicketAccessService } from './ticket-access.service';
import { TicketAssigneesService } from './ticket-assignees.service';
import { TicketAttachmentsService } from './ticket-attachments.service';
import { TicketClocksService } from './ticket-clocks.service';
import { TicketJobsService } from './ticket-jobs.service';
import { TicketNoticesService } from './ticket-notices.service';
import { TicketReader } from './ticket-reader.service';
import { TicketReminderService } from './ticket-reminder.service';
import { TicketTeamMemberRepository } from './ticket-team-member.repository';
import { TicketTeamsService } from './ticket-teams.service';
import { TicketWorkLogsService } from './ticket-work-logs.service';
import { TicketsService } from './tickets.service';

/** ประสานงานลูกค้า: Call log และ Ticket — docs/features/customer-coordination.md. */
@Module({
  imports: [
    AccessModule,
    FilesModule,
    NotificationsModule,
    RunNumberClientModule,
    StorageModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService) =>
        config.get<StorageOptions>('storage'),
    }),
  ],
  providers: [
    CallLogAttachmentsService,
    CallLogFollowUpService,
    CallLogReader,
    CallLogsService,
    ContactReader,
    CoordinationExportService,
    CoordinationFilesService,
    CoordinationLookupsService,
    CoordinationNumbersService,
    CoordinationRefsService,
    CoordinationSettingsService,
    CoordinationTimeline,
    CustomerCoordinationService,
    TicketAccessService,
    TicketAssigneesService,
    TicketAttachmentsService,
    TicketClocksService,
    TicketJobsService,
    TicketNoticesService,
    TicketReader,
    TicketReminderService,
    TicketTeamsService,
    TicketWorkLogsService,
    TicketsService,
    CallLogAttachmentRepository,
    CallLogCommentRepository,
    CallLogEventRepository,
    CallLogRepository,
    CoordinationOptionRepository,
    TicketAttachmentRepository,
    TicketCommentRepository,
    TicketEventRepository,
    TicketJobTypeRepository,
    TicketRepository,
    TicketSlaClockRepository,
    TicketSymptomRepository,
    TicketTeamMemberRepository,
    TicketWorkLogRepository,
    TicketWorkTypeRepository,
    // ทะเบียนของโมดูลอื่น อ่านอย่างเดียว (stateless repositories)
    CompanyRepository,
    CustomerContactRepository,
    CustomerContractRepository,
    CustomerLocationRepository,
    CustomerRepository,
    ProductRepository,
    ServiceAssetRepository,
    ServiceCalendarRepository,
  ],
  exports: [
    CallLogAttachmentsService,
    CallLogReader,
    CallLogsService,
    CoordinationExportService,
    CoordinationLookupsService,
    CoordinationNumbersService,
    CoordinationSettingsService,
    CustomerCoordinationService,
    TicketAccessService,
    TicketAssigneesService,
    TicketAttachmentsService,
    TicketReader,
    TicketTeamsService,
    TicketWorkLogsService,
    TicketsService,
  ],
})
export class CoordinationModule {}
