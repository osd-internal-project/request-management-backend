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

@Injectable()
export class CallLogRepository extends BaseRepository<
  PrismaService['callLog']
> {
  constructor(prisma: PrismaService) {
    super(prisma);
  }

  protected delegate(client: TQueryClient) {
    return client.callLog;
  }
}

@Injectable()
export class CallLogEventRepository extends BaseRepository<
  PrismaService['callLogEvent']
> {
  constructor(prisma: PrismaService) {
    super(prisma);
  }

  protected delegate(client: TQueryClient) {
    return client.callLogEvent;
  }
}

@Injectable()
export class CallLogCommentRepository extends BaseRepository<
  PrismaService['callLogComment']
> {
  constructor(prisma: PrismaService) {
    super(prisma);
  }

  protected delegate(client: TQueryClient) {
    return client.callLogComment;
  }
}

@Injectable()
export class CallLogAttachmentRepository extends BaseRepository<
  PrismaService['callLogAttachment']
> {
  constructor(prisma: PrismaService) {
    super(prisma);
  }

  protected delegate(client: TQueryClient) {
    return client.callLogAttachment;
  }
}

@Injectable()
export class TicketRepository extends BaseRepository<PrismaService['ticket']> {
  constructor(prisma: PrismaService) {
    super(prisma);
  }

  protected delegate(client: TQueryClient) {
    return client.ticket;
  }
}

@Injectable()
export class TicketEventRepository extends BaseRepository<
  PrismaService['ticketEvent']
> {
  constructor(prisma: PrismaService) {
    super(prisma);
  }

  protected delegate(client: TQueryClient) {
    return client.ticketEvent;
  }
}

@Injectable()
export class TicketCommentRepository extends BaseRepository<
  PrismaService['ticketComment']
> {
  constructor(prisma: PrismaService) {
    super(prisma);
  }

  protected delegate(client: TQueryClient) {
    return client.ticketComment;
  }
}

@Injectable()
export class TicketAttachmentRepository extends BaseRepository<
  PrismaService['ticketAttachment']
> {
  constructor(prisma: PrismaService) {
    super(prisma);
  }

  protected delegate(client: TQueryClient) {
    return client.ticketAttachment;
  }
}

@Injectable()
export class TicketWorkLogRepository extends BaseRepository<
  PrismaService['ticketWorkLog']
> {
  constructor(prisma: PrismaService) {
    super(prisma);
  }

  protected delegate(client: TQueryClient) {
    return client.ticketWorkLog;
  }
}

/** ไม่มีแถว = งานนี้ไม่ได้ตั้งเวลา. */
@Injectable()
export class TicketSlaClockRepository extends BaseRepository<
  PrismaService['ticketSlaClock']
> {
  constructor(prisma: PrismaService) {
    super(prisma);
  }

  protected delegate(client: TQueryClient) {
    return client.ticketSlaClock;
  }
}
