import { Injectable } from '@nestjs/common';
import { BaseRepository, PrismaService } from '@request-management/share';
import type { TQueryClient } from '@request-management/share';

@Injectable()
export class MigrationJobRepository extends BaseRepository<
  PrismaService['migrationJob']
> {
  constructor(prisma: PrismaService) {
    super(prisma);
  }

  protected delegate(client: TQueryClient) {
    return client.migrationJob;
  }
}

@Injectable()
export class MigrationJobRowRepository extends BaseRepository<
  PrismaService['migrationJobRow']
> {
  constructor(prisma: PrismaService) {
    super(prisma);
  }

  protected delegate(client: TQueryClient) {
    return client.migrationJobRow;
  }
}
