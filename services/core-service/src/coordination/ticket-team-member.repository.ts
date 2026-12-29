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

  /** สมาชิกเพิ่มทุกแถวของทีม รวมคนที่ตอนนี้ถูกปิดบัญชี. */
  async idsInTeam(
    orgUnitId: string,
    companyId: string,
    option?: TxOption,
  ): Promise<string[]> {
    const rows = await this.findMany(
      { where: { orgUnitId, companyId }, select: { userId: true } },
      option,
    );
    return rows.map((row) => row.userId);
  }

  /** คนเดิมที่อยู่ใน `userIds` คงแถวและผู้เพิ่มคนแรกไว้. */
  async changeTeam(
    team: {
      orgUnitId: string;
      companyId: string;
      removeUserIds: readonly string[];
      userIds: readonly string[];
      createdBy: string;
    },
    option: TxOption & { prisma: TQueryClient },
  ): Promise<void> {
    const { orgUnitId, companyId, removeUserIds, userIds, createdBy } = team;
    await option.prisma.ticketTeamMember.deleteMany({
      where: { orgUnitId, companyId, userId: { in: [...removeUserIds] } },
    });
    await this.createMany(
      {
        data: userIds.map((userId) => ({
          orgUnitId,
          companyId,
          userId,
          createdBy,
        })),
        skipDuplicates: true,
      },
      option,
    );
  }
}
