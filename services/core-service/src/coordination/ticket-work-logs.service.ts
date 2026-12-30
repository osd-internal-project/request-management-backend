import { Injectable } from '@nestjs/common';
import {
  AppError,
  Principal,
  PrismaTransactionService,
} from '@request-management/share';
import { OTHER_WORK_LOG } from './coordination-options';
import { CoordinationRefsService } from './coordination-refs.service';
import { CoordinationTimeline } from './coordination-timeline.service';
import {
  CoordinationOptionRepository,
  TicketWorkLogRepository,
} from './coordination.repositories';
import { TicketNoticesService } from './ticket-notices.service';
import { TicketReader } from './ticket-reader.service';
import { durationText } from './ticket-reminders';
import type { TicketWorkLogDto } from './tickets.dto';
import { TicketsService } from './tickets.service';

const wrong = (field: string, message: string) =>
  new AppError('VALIDATION_FAILED', message, [{ field, reason: 'invalid' }]);

/** Work Log: งานที่ทำเป็นช่วง ไม่บังคับ แก้ของตัวเองได้จนกดทำเสร็จ. */
@Injectable()
export class TicketWorkLogsService {
  constructor(
    private readonly workLogs: TicketWorkLogRepository,
    private readonly options: CoordinationOptionRepository,
    private readonly refs: CoordinationRefsService,
    private readonly reader: TicketReader,
    private readonly tickets: TicketsService,
    private readonly timeline: CoordinationTimeline,
    private readonly notices: TicketNoticesService,
    private readonly transactions: PrismaTransactionService,
  ) {}

  add(actor: Principal, ticketId: string, dto: TicketWorkLogDto) {
    return this.save(actor, ticketId, dto, null);
  }

  async update(
    actor: Principal,
    ticketId: string,
    id: string,
    dto: TicketWorkLogDto,
  ) {
    const before = (await this.workLogs.findFirst({
      where: { id, ticketId },
      select: { id: true, typeId: true, userId: true },
    })) as { id: string; typeId: string; userId: string } | null;
    if (!before) throw new AppError('NOT_FOUND', 'ไม่พบ Work Log ที่ระบุ');
    if (before.userId !== actor.userId)
      throw new AppError('FORBIDDEN', 'แก้ได้เฉพาะ Work Log ของคุณ');
    return this.save(actor, ticketId, dto, before);
  }

  private async save(
    actor: Principal,
    ticketId: string,
    dto: TicketWorkLogDto,
    before: { id: string; typeId: string } | null,
  ) {
    const row = await this.reader.requireAction(actor, ticketId, 'report');
    if (dto.ended_at <= dto.started_at)
      throw wrong('ended_at', 'ต้องหลังเวลาเริ่ม');
    if (dto.ended_at > new Date())
      throw wrong('ended_at', 'ต้องไม่เกินเวลาปัจจุบัน');
    if (dto.type_id !== before?.typeId)
      await this.refs.requireOption(
        row.companyId,
        'work_log_type',
        dto.type_id,
        'type_id',
      );
    const type = (await this.options.findFirst({
      where: { id: dto.type_id, companyId: row.companyId },
      select: { code: true, name: true },
    })) as { code: string; name: string };
    if (type.code === OTHER_WORK_LOG && !dto.note)
      throw wrong('note', 'ใส่รายละเอียด');

    const data = {
      typeId: dto.type_id,
      startedAt: dto.started_at,
      endedAt: dto.ended_at,
      minutes: Math.round((+dto.ended_at - +dto.started_at) / 60_000),
      note: dto.note ?? null,
    };
    const id = await this.transactions.execute(async (prisma) => {
      const option = { prisma };
      await this.tickets.move(actor, row, {}, option);
      const saved = (await (before
        ? this.workLogs.update({ where: { id: before.id }, data }, option)
        : this.workLogs.create(
            { data: { ...data, ticketId, userId: actor.userId } },
            option,
          ))) as { id: string };
      await this.timeline.ticket(
        actor,
        ticketId,
        {
          type: before ? 'work_log_updated' : 'work_log_added',
          data: { name: type.name, minutes: data.minutes },
          audit: {
            workLogId: saved.id,
            startedAt: data.startedAt.toISOString(),
            endedAt: data.endedAt.toISOString(),
            note: data.note,
          },
        },
        option,
      );
      return saved.id;
    });
    if (!before)
      await this.notices.happened(
        actor,
        ticketId,
        'work_logged',
        `${type.name} ${durationText(data.minutes * 60_000)}`,
      );
    return { id, ticket: await this.reader.detail(actor, ticketId) };
  }
}
