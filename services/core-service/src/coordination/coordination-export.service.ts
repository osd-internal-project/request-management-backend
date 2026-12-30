import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import {
  AppError,
  AuditWriter,
  auditActor,
  Principal,
} from '@request-management/share';
import {
  bangkokDateTime,
  csvCell,
  EXPORT_MAX_ROWS,
} from '../approvals/decision-log.service';
import { thaiToday } from '../crm/vendor-costs';
import type { ListCallLogsQueryDto } from './call-logs.dto';
import { CallLogsService } from './call-logs.service';
import { ContactReader } from './contact-reader.service';
import {
  CallLogRepository,
  TicketRepository,
} from './coordination.repositories';
import { TicketAccessService } from './ticket-access.service';
import { clockView, type ClockView } from './ticket-clock';
import { TicketReader } from './ticket-reader.service';
import type { TicketStatus } from './ticket-rules';
import type { ListTicketsQueryDto } from './tickets.dto';
import { TicketsService } from './tickets.service';

const NAME = { select: { name: true } } as const;

const CALL_LOG = {
  callLogNo: true,
  subject: true,
  status: true,
  detail: true,
  result: true,
  contactedAt: true,
  followUpAt: true,
  ownerUserId: true,
  unlistedCustomerName: true,
  contactName: true,
  contactPhone: true,
  contactEmail: true,
  customer: { select: { nameTh: true } },
  type: NAME,
  channel: NAME,
  ticket: { select: { id: true, ticketNo: true, result: true } },
} satisfies Prisma.CallLogSelect;
type CallLogExport = Prisma.CallLogGetPayload<{ select: typeof CALL_LOG }>;

const TICKET = {
  ticketNo: true,
  subject: true,
  status: true,
  requestType: true,
  createdBy: true,
  createdAt: true,
  appointmentAt: true,
  customerId: true,
  unlistedCustomerName: true,
  locationId: true,
  locationText: true,
  workHours: true,
  problem: true,
  solution: true,
  result: true,
  summary: true,
  customer: { select: { nameTh: true } },
  jobType: NAME,
  workType: NAME,
  symptom: NAME,
  priority: NAME,
  subStatus: NAME,
  cause: NAME,
  solutionType: NAME,
  assignee: { select: { displayName: true } },
  assigneeUnit: NAME,
  callLog: { select: { callLogNo: true } },
  workLogs: { select: { minutes: true } },
  slaClock: true,
} satisfies Prisma.TicketSelect;
type TicketExport = Prisma.TicketGetPayload<{ select: typeof TICKET }>;

const CALL_LOG_STATUS: Record<string, string> = {
  new: 'เปิดอยู่',
  closed: 'ปิด',
  cancelled: 'ยกเลิก',
};
const TICKET_STATUS: Record<TicketStatus, string> = {
  new: 'ใหม่',
  returned: 'รอผู้เปิดแก้ไข',
  in_progress: 'กำลังทำ',
  on_hold: 'พัก',
  finished: 'เสร็จ',
  completed: 'ปิดสมบูรณ์',
  cancelled: 'ยกเลิก',
};

type Cell = string | number | null | undefined;
type Columns<Row> = readonly (readonly [string, (row: Row) => Cell])[];

/** CSV แถวเดียวกับที่เห็นตามแท็บและตัวกรอง ทุกครั้งลง audit. */
@Injectable()
export class CoordinationExportService {
  constructor(
    private readonly callLogs: CallLogsService,
    private readonly callLogRows: CallLogRepository,
    private readonly tickets: TicketsService,
    private readonly ticketRows: TicketRepository,
    private readonly ticketAccess: TicketAccessService,
    private readonly reader: TicketReader,
    private readonly contacts: ContactReader,
    private readonly audit: AuditWriter,
  ) {}

  async callLogsCsv(actor: Principal, query: ListCallLogsQueryDto) {
    const { base, tabs } = this.callLogs.scope(actor, query);
    const where = {
      companyId: actor.activeCompanyId,
      AND: [...base, tabs[query.tab]],
    };
    assertFits(await this.callLogRows.count({ where }));
    const rows = await this.callLogs.rows<CallLogExport>(
      where,
      query.sort,
      ALL,
      CALL_LOG,
    );
    const [people, readable] = await Promise.all([
      this.contacts.peopleOf(rows.map((row) => row.ownerUserId)),
      this.readableTickets(actor, where),
    ]);
    const nameOf = (id: string | null) =>
      (id && people.get(id)?.displayName) || '';
    const columns: Columns<CallLogExport> = [
      ['เลข', (row) => row.callLogNo],
      ['หัวเรื่อง', (row) => row.subject],
      ['ลูกค้า', (row) => row.customer?.nameTh ?? row.unlistedCustomerName],
      ['ผู้ติดต่อ', (row) => row.contactName],
      ['เบอร์โทร', (row) => row.contactPhone],
      ['อีเมล', (row) => row.contactEmail],
      ['ประเภท', (row) => row.type.name],
      ['ช่องทาง', (row) => row.channel?.name],
      ['เวลาที่ติดต่อ', (row) => bangkokDateTime(row.contactedAt)],
      ['ผู้บันทึก', (row) => nameOf(row.ownerUserId)],
      ['วันติดตาม', (row) => bangkokDateTime(row.followUpAt)],
      ['Ticket', (row) => row.ticket?.ticketNo],
      ['สถานะ', (row) => CALL_LOG_STATUS[row.status]],
      ['รายละเอียด', (row) => row.detail],
      [
        'ผลลัพธ์',
        ({ ticket, result }) =>
          ticket ? (readable.has(ticket.id) ? ticket.result : null) : result,
      ],
    ];
    return this.write(actor, 'call-log', query, columns, rows);
  }

  async ticketsCsv(actor: Principal, query: ListTicketsQueryDto) {
    const { base, tabs } = await this.tickets.scope(actor, query);
    const where = {
      companyId: actor.activeCompanyId,
      AND: [...base, tabs[query.tab]],
    };
    assertFits(await this.ticketRows.count({ where }));
    const rows = await this.tickets.rows<TicketExport>(
      where,
      query.sort,
      ALL,
      TICKET,
    );
    const [people, addressOf, calendar] = await Promise.all([
      this.contacts.peopleOf(rows.map((row) => row.createdBy)),
      this.contacts.addressesOf(rows),
      this.reader.calendar(actor.activeCompanyId),
    ]);
    const now = new Date();
    const slas = new Map(
      rows.map((row) => [
        row,
        row.slaClock && clockView(row.slaClock, calendar, now),
      ]),
    );
    const slaOf = (row: TicketExport) => slas.get(row) ?? null;
    const columns: Columns<TicketExport> = [
      ['เลข', (row) => row.ticketNo],
      ['หัวเรื่อง', (row) => row.subject],
      ['ลูกค้า', (row) => row.customer?.nameTh ?? row.unlistedCustomerName],
      ['สถานที่', (row) => addressOf(row)],
      ['Request Type', (row) => row.requestType],
      ['Job Type', (row) => row.jobType.name],
      ['สินค้า/บริการ', (row) => row.workType.name],
      ['อาการ', (row) => row.symptom?.name],
      ['Priority', (row) => row.priority.name],
      ['ผู้เปิด', (row) => people.get(row.createdBy)?.displayName],
      ['ผู้รับ', (row) => row.assignee?.displayName],
      ['ทีม', (row) => row.assigneeUnit?.name],
      ['สถานะ', (row) => TICKET_STATUS[row.status as TicketStatus]],
      ['สถานะย่อย', (row) => row.subStatus?.name],
      ['วันที่เปิด', (row) => bangkokDateTime(row.createdAt)],
      ['วันนัด', (row) => bangkokDateTime(row.appointmentAt)],
      [
        'ครบกำหนด',
        (row) => {
          const sla = slaOf(row);
          return sla?.state === 'running' ? bangkokDateTime(sla.dueAt) : '';
        },
      ],
      ['ผลกำหนดเวลา', (row) => slaText(slaOf(row), row.status)],
      ['เวลาตาม Work Log (ชม.)', (row) => loggedHours(row.workLogs)],
      ['ชั่วโมงทำงาน', (row) => row.workHours?.toString()],
      ['สาเหตุ', (row) => row.cause?.name],
      ['ปัญหาที่พบ', (row) => row.problem],
      ['ประเภทวิธีแก้', (row) => row.solutionType?.name],
      ['วิธีแก้', (row) => row.solution],
      ['ผลลัพธ์', (row) => row.result],
      ['สรุปตอนปิด', (row) => row.summary],
      ['Call log', (row) => row.callLog?.callLogNo],
    ];
    return this.write(actor, 'ticket', query, columns, rows);
  }

  /** Ticket ที่คนนี้อ่านผลได้ ของ Call log ชุดนี้. */
  private async readableTickets(
    actor: Principal,
    callLog: Prisma.CallLogWhereInput,
  ): Promise<Set<string>> {
    if (!actor.permissions.includes('ticket.read')) return new Set();
    const rows = (await this.ticketRows.findMany({
      where: {
        callLog,
        AND: [await this.ticketAccess.visibleWhere(actor)],
      },
      select: { id: true },
    })) as { id: string }[];
    return new Set(rows.map((row) => row.id));
  }

  private async write<Row>(
    actor: Principal,
    name: 'call-log' | 'ticket',
    query: ListCallLogsQueryDto | ListTicketsQueryDto,
    columns: Columns<Row>,
    rows: readonly Row[],
  ): Promise<{ filename: string; body: Buffer }> {
    const lines = [
      columns.map(([header]) => header),
      ...rows.map((row) => columns.map(([, cell]) => cell(row))),
    ].map((line) => line.map(csvCell).join(','));
    await this.audit.record({
      eventType: `coordination.${name === 'ticket' ? 'ticket' : 'call_log'}.exported`,
      companyId: actor.activeCompanyId,
      ...auditActor(actor),
      resourceType: name === 'ticket' ? 'ticket' : 'call_log',
      resourceId: actor.activeCompanyId,
      after: { filters: filtersOf(query), rows: rows.length },
    });
    return {
      filename: `${name}_${thaiToday()}.csv`,
      // BOM ให้ Excel อ่านภาษาไทยถูก
      body: Buffer.from(`\uFEFF${lines.join('\r\n')}\r\n`, 'utf8'),
    };
  }
}

const ALL = { skip: 0, take: EXPORT_MAX_ROWS };

function assertFits(total: number): void {
  if (total <= EXPORT_MAX_ROWS) return;
  throw new AppError(
    'VALIDATION_FAILED',
    `มีเกิน ${EXPORT_MAX_ROWS.toLocaleString('th-TH')} รายการ ใช้ตัวกรองให้แคบลง`,
    [{ field: 'rows', reason: 'too_many_rows' }],
  );
}

/** เลขหน้าไม่มีผลกับไฟล์ จึงไม่ลง audit. */
function filtersOf(
  query: ListCallLogsQueryDto | ListTicketsQueryDto,
): Prisma.InputJsonObject {
  return Object.fromEntries(
    Object.entries(query).filter(
      ([key, value]) =>
        value !== undefined && key !== 'page' && key !== 'page_size',
    ),
  );
}

function loggedHours(logs: readonly { minutes: number }[]): string {
  const minutes = logs.reduce((sum, log) => sum + log.minutes, 0);
  return minutes ? (minutes / 60).toFixed(2) : '';
}

/** `2 ชม. 15 นาที`. */
export function durationText(ms: number): string {
  const minutes = Math.round(Math.abs(ms) / 60_000);
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (!hours) return `${rest} นาที`;
  return rest ? `${hours} ชม. ${rest} นาที` : `${hours} ชม.`;
}

export function slaText(sla: ClockView | null, status: string): string {
  if (!sla || status === 'cancelled') return '';
  if (sla.waiting) return 'ยังไม่ถึงวันนัด';
  const left = `${sla.late ? 'เกิน' : 'เหลือ'} ${durationText(sla.leftMs)}`;
  if (sla.state === 'paused') return `หยุด / ${left}`;
  if (sla.state === 'running') return left;
  return sla.late ? left : 'ทันกำหนด';
}
