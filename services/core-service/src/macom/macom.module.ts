import { Module } from '@nestjs/common';
import { AccessModule } from '../access/access.module';
import { CrmModule } from '../crm/crm.module';
import { CampaignPlanService } from './campaign-plan.service';
import { NotificationsModule } from '../notifications/notifications.module';
import { ContentService } from './content.service';
import { ContentApprovalService } from './content-approval.service';
import { BrandService } from './brand.service';
import { CampaignResultsService } from './campaign-results.service';
import { CampaignResultsRepository } from './campaign-results.repository';
import { CrmConfigRepository } from '../crm/segment.repositories';
import { RequestsModule } from '../requests/requests.module';
import {
  BrandAssetRepository,
  BrandAssetVersionRepository,
  ContentFileRepository,
  ContentItemRepository,
} from './macom.repositories';
import { RunNumberClientModule } from '../run-number/run-number-client.module';
import { FilesModule } from '../files/files.module';

/**
 * CD-15 MACOM — การตลาดและสื่อสาร. Built on the CRM campaign (CD-71): its
 * code, its Leads, and their results to sales.
 */
@Module({
  imports: [
    FilesModule,
    RunNumberClientModule,
    CrmModule,
    AccessModule,
    NotificationsModule,
    RequestsModule,
  ],
  providers: [
    // CD-268
    CampaignPlanService,
    // CD-271
    ContentService,
    ContentItemRepository,
    ContentFileRepository,
    // CD-272
    ContentApprovalService,
    CrmConfigRepository,
    // CD-273
    BrandService,
    BrandAssetRepository,
    BrandAssetVersionRepository,
    // CD-274
    CampaignResultsService,
    CampaignResultsRepository,
  ],
  exports: [
    CampaignPlanService,
    ContentService,
    ContentFileRepository,
    ContentApprovalService,
    BrandService,
    BrandAssetVersionRepository,
    CampaignResultsService,
  ],
})
export class MacomModule {}
