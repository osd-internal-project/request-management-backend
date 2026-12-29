import { Module } from '@nestjs/common';
import { AccessModule } from '../access/access.module';
import { ProductRepository } from '../crm/product.repositories';
import { RunNumberClientModule } from '../run-number/run-number-client.module';
import { CoordinationNumbersService } from './coordination-numbers.service';
import { CoordinationSettingsService } from './coordination-settings.service';
import {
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
  imports: [AccessModule, RunNumberClientModule],
  providers: [
    CoordinationNumbersService,
    CoordinationSettingsService,
    TicketAccessService,
    TicketTeamsService,
    CoordinationOptionRepository,
    TicketJobTypeRepository,
    TicketSymptomRepository,
    TicketTeamMemberRepository,
    TicketWorkTypeRepository,
    // รหัส SAP ของสินค้า/บริการต้องมีจริง (stateless repository)
    ProductRepository,
  ],
  exports: [
    CoordinationNumbersService,
    CoordinationSettingsService,
    TicketAccessService,
    TicketTeamsService,
  ],
})
export class CoordinationModule {}
