import { Module } from '@nestjs/common';
import { LeadRepository } from '../crm/sales.repositories';
import { WorkflowModule } from '../workflow/workflow.module';
import { WorkflowTriggerDispatchService } from './workflow-trigger-dispatch.service';
import { LineApprovalDispatchService } from './line-approval-dispatch.service';
import { LineApprovalRepository } from './line-approval.repository';
import {
  WorkflowStartRepository,
  WorkflowTriggerRepository,
} from './workflow-trigger.repository';

/** เหตุการณ์ → workflow — domain half: queue on every event, start on core-service's clock. */
@Module({
  imports: [WorkflowModule],
  providers: [
    WorkflowTriggerRepository,
    WorkflowStartRepository,
    // only to keep `leads.workflowInstanceId` for a lead started from here
    LeadRepository,
    WorkflowTriggerDispatchService,
    // 18 ธ.ค. 2569 — อนุมัติผ่าน LINE: queues a card per approver of a ticked level
    LineApprovalRepository,
    LineApprovalDispatchService,
  ],
  exports: [
    WorkflowTriggerRepository,
    WorkflowStartRepository,
    WorkflowTriggerDispatchService,
  ],
})
export class WorkflowTriggerModule {}
