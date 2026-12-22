import { Module } from '@nestjs/common';
import { CrmModule } from '../crm/crm.module';
import { RequestIntakeChannelRepository } from '../crm/customer-intake.repository';
import { CrmConfigRepository } from '../crm/segment.repositories';
import { KbAiModule } from '../kb/kb-ai.module';
import { RequestsModule } from '../requests/requests.module';
import { LlmModule } from '../llm/llm.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { SupportModule } from '../support/support.module';
import { ServiceAssetRepository } from '../support/support.repositories';
import {
  CareContactLookupRepository,
  CareConversationRepository,
  CareIdentityRepository,
  CareMessageRepository,
  CareStaffRepository,
} from './care.repositories';
import { CareAnswerService } from './care-answer.service';
import { CareCaseService } from './care-case.service';
import { CareHandoverService } from './care-handover.service';
import { CareDeliveryService } from './care-delivery.service';
import { CareService } from './care.service';
import { RunNumberClientModule } from '../run-number/run-number-client.module';
import { FilesModule } from '../files/files.module';

/**
 * CD-23 AI CARE — conversations with existing customers on every channel.
 * No controllers: core-service serves the service team's screens
 * (CareHttpModule), external-service the channels and AI (`api/v1/care/*`).
 */
@Module({
  // CD-281 — answers from the knowledge base through the LLM Gateway
  // CD-282 — cases through the AI CARE intake channel, made service jobs
  imports: [
    FilesModule,
    RunNumberClientModule,
    SupportModule,
    KbAiModule,
    LlmModule,
    RequestsModule,
    CrmModule,
    NotificationsModule,
  ],
  providers: [
    CareService,
    CareAnswerService,
    CareCaseService,
    // CD-283 — a person takes over
    CareHandoverService,
    // CD-284 — what a person says reaches the customer
    CareDeliveryService,
    CareStaffRepository,
    RequestIntakeChannelRepository,
    CrmConfigRepository,
    CareConversationRepository,
    CareMessageRepository,
    CareIdentityRepository,
    CareContactLookupRepository,
    ServiceAssetRepository,
  ],
  exports: [CareService],
})
export class CareModule {}
