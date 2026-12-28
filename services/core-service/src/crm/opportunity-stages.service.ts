import { Injectable } from '@nestjs/common';
import { CrmConfigRepository } from './segment.repositories';
import {
  opportunityStagesOf,
  type OpportunityStageOption,
} from './opportunity-stages';

/**
 * ขั้นของโอกาสการขายของบริษัท (หน้าตั้งค่าสถานะโอกาสการขาย) — ยังไม่เคยตั้ง =
 * ชุดตั้งต้น. ทุกที่ที่ต้องรู้ชื่อหรือลำดับของขั้นอ่านผ่านที่นี่.
 */
@Injectable()
export class OpportunityStagesService {
  constructor(private readonly configs: CrmConfigRepository) {}

  async list(companyId: string): Promise<OpportunityStageOption[]> {
    const config = (await this.configs.findFirst({
      where: { companyId },
      select: { opportunityStages: true },
    })) as { opportunityStages: unknown } | null;

    return opportunityStagesOf(config?.opportunityStages);
  }
}
