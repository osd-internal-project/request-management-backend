import { Module } from '@nestjs/common';
import { RunNumberClientModule } from '../run-number/run-number-client.module';
import { CoordinationNumbersService } from './coordination-numbers.service';
import { TicketAccessService } from './ticket-access.service';
import { TicketTeamMemberRepository } from './ticket-team-member.repository';

/** ประสานงานลูกค้า: Call log และ Ticket — docs/features/customer-coordination.md. */
@Module({
  imports: [RunNumberClientModule],
  providers: [
    CoordinationNumbersService,
    TicketAccessService,
    TicketTeamMemberRepository,
  ],
  exports: [CoordinationNumbersService, TicketAccessService],
})
export class CoordinationModule {}
