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
import { ProductRepository } from '../crm/product.repositories';
import { FilesModule } from '../files/files.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { RunNumberClientModule } from '../run-number/run-number-client.module';
import { ServiceAssetRepository } from '../support/support.repositories';
import { CallLogAttachmentsService } from './call-log-attachments.service';
import { CallLogFollowUpService } from './call-log-follow-up.service';
import { CallLogReader } from './call-log-reader.service';
import { CallLogsService } from './call-logs.service';
import { CoordinationLookupsService } from './coordination-lookups.service';
import { CoordinationNumbersService } from './coordination-numbers.service';
import { CoordinationRefsService } from './coordination-refs.service';
import { CoordinationSettingsService } from './coordination-settings.service';
import {
  CallLogAttachmentRepository,
  CallLogCommentRepository,
  CallLogEventRepository,
  CallLogRepository,
  CoordinationOptionRepository,
  TicketJobTypeRepository,
  TicketSymptomRepository,
  TicketWorkTypeRepository,
} from './coordination.repositories';
import { TicketAccessService } from './ticket-access.service';
import { TicketTeamMemberRepository } from './ticket-team-member.repository';
import { TicketTeamsService } from './ticket-teams.service';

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
    CoordinationLookupsService,
    CoordinationNumbersService,
    CoordinationRefsService,
    CoordinationSettingsService,
    TicketAccessService,
    TicketTeamsService,
    CallLogAttachmentRepository,
    CallLogCommentRepository,
    CallLogEventRepository,
    CallLogRepository,
    CoordinationOptionRepository,
    TicketJobTypeRepository,
    TicketSymptomRepository,
    TicketTeamMemberRepository,
    TicketWorkTypeRepository,
    // ทะเบียนของโมดูลอื่น อ่านอย่างเดียว (stateless repositories)
    CustomerContactRepository,
    CustomerContractRepository,
    CustomerLocationRepository,
    CustomerRepository,
    ProductRepository,
    ServiceAssetRepository,
  ],
  exports: [
    CallLogAttachmentsService,
    CallLogReader,
    CallLogsService,
    CoordinationLookupsService,
    CoordinationNumbersService,
    CoordinationSettingsService,
    TicketAccessService,
    TicketTeamsService,
  ],
})
export class CoordinationModule {}
