import { Injectable } from '@nestjs/common';
import {
  BaseRepository,
  PrismaService,
  TQueryClient,
} from '@request-management/share';

/** Every `user_chat_widgets` query; each one names the company and the owner. */
@Injectable()
export class UserChatWidgetRepository extends BaseRepository<
  PrismaService['userChatWidget']
> {
  constructor(prisma: PrismaService) {
    super(prisma);
  }

  protected delegate(client: TQueryClient) {
    return client.userChatWidget;
  }

  findMine(companyId: string, userId: string) {
    return this.prisma.userChatWidget.findMany({
      where: { companyId, userId },
      orderBy: { createdAt: 'asc' },
    });
  }
}
