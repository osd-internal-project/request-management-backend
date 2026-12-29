import { Injectable } from '@nestjs/common';
import {
  BaseRepository,
  PrismaService,
  TQueryClient,
} from '@request-management/share';

/** ตัวเลือกทุกชุด: ประเภท Call log ช่องทาง สถานะย่อย สาเหตุ วิธีแก้ Priority และ Work Log. */
@Injectable()
export class CoordinationOptionRepository extends BaseRepository<
  PrismaService['coordinationOption']
> {
  constructor(prisma: PrismaService) {
    super(prisma);
  }

  protected delegate(client: TQueryClient) {
    return client.coordinationOption;
  }
}

@Injectable()
export class TicketJobTypeRepository extends BaseRepository<
  PrismaService['ticketJobType']
> {
  constructor(prisma: PrismaService) {
    super(prisma);
  }

  protected delegate(client: TQueryClient) {
    return client.ticketJobType;
  }
}

/** สินค้า/บริการ 3 ชั้น — ฟอร์มเลือกได้เฉพาะ `PRODUCT_LEVEL`. */
@Injectable()
export class TicketWorkTypeRepository extends BaseRepository<
  PrismaService['ticketWorkType']
> {
  constructor(prisma: PrismaService) {
    super(prisma);
  }

  protected delegate(client: TQueryClient) {
    return client.ticketWorkType;
  }
}

@Injectable()
export class TicketSymptomRepository extends BaseRepository<
  PrismaService['ticketSymptom']
> {
  constructor(prisma: PrismaService) {
    super(prisma);
  }

  protected delegate(client: TQueryClient) {
    return client.ticketSymptom;
  }
}
