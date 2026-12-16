import { Injectable } from '@nestjs/common';
import {
  BaseRepository,
  PrismaService,
  TQueryClient,
} from '@request-management/share';

/** One current profile picture per person; removing it deletes the row (the audit log keeps the event). */
@Injectable()
export class UserAvatarRepository extends BaseRepository<
  PrismaService['userAvatar']
> {
  constructor(prisma: PrismaService) {
    super(prisma);
  }

  protected delegate(client: TQueryClient) {
    return client.userAvatar;
  }
}
