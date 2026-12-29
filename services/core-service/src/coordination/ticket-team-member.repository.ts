import { Injectable } from '@nestjs/common';
import {
  BaseRepository,
  PrismaService,
  TQueryClient,
  TxOption,
} from '@request-management/share';

/** สมาชิกเพิ่มของทีม — สมาชิกประจำอยู่ในผังองค์กร (`UserCompany.orgUnitId`). */
@Injectable()
export class TicketTeamMemberRepository extends BaseRepository<
  PrismaService['ticketTeamMember']
> {
  constructor(prisma: PrismaService) {
    super(prisma);
  }

  protected delegate(client: TQueryClient) {
    return client.ticketTeamMember;
  }

  /** ทีมที่เปิดใช้อยู่ซึ่งคนนี้เป็นสมาชิกเพิ่มในบริษัทนี้. */
  async teamIdsOf(
    userId: string,
    companyId: string,
    option?: TxOption,
  ): Promise<string[]> {
    const rows = await this.findMany(
      {
        where: { userId, companyId, orgUnit: { active: true } },
        select: { orgUnitId: true },
      },
      option,
    );
    return rows.map((row) => row.orgUnitId);
  }
}
