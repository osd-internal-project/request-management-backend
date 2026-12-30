import { Transform, Type } from 'class-transformer';
import {
  ArrayUnique,
  IsArray,
  IsDate,
  IsDefined,
  IsIn,
  IsNumber,
  IsOptional,
  IsPositive,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  ValidateNested,
} from 'class-validator';
import { PageQueryDto } from '@request-management/share';
import {
  CommaList,
  ContactDetailsDto,
  DAY,
  TextOrNull,
} from './contact-details.dto';
import { REQUEST_TYPES, type RequestType } from './coordination-options';
import { TICKET_STATUSES } from './ticket-rules';

/** `pending` = ยังไม่ปิดและไม่ยกเลิก. */
export const TICKET_STATUS_FILTERS = ['pending', ...TICKET_STATUSES] as const;
export type TicketStatusFilter = (typeof TICKET_STATUS_FILTERS)[number];

const LONG_TEXT = 5000;
const REASON = 1000;

/**
 * งานประเภทไหน. Priority และเวลามาจากที่นี่ ไม่รับจากหน้าจอโดยตรง
 * กติกาอยู่ที่ `TicketJobsService`.
 */
export class TicketJobDto {
  @IsIn(REQUEST_TYPES, { message: 'เลือก Job Type' })
  request_type!: RequestType;

  @IsUUID(undefined, { message: 'เลือกสินค้า/บริการจากรายการ' })
  work_type_id!: string;

  /** งานซ่อมที่เลือกอาการแล้วไม่ต้องส่ง */
  @IsOptional()
  @IsUUID()
  job_type_id?: string | null;

  /** อาการหรืองานย่อย หนึ่ง id คือหนึ่งระดับ Priority */
  @IsOptional()
  @IsUUID()
  symptom_id?: string | null;

  /** ใช้เมื่อไม่ได้เลือกอาการและ Job Type มีหลายระดับ */
  @IsOptional()
  @IsUUID()
  priority_id?: string | null;
}

/** ส่งค่าใดค่าหนึ่ง: คน หรือทีม. */
export class TicketAssigneeDto {
  @IsOptional()
  @IsUUID()
  user_id?: string | null;

  @IsOptional()
  @IsUUID()
  org_unit_id?: string | null;
}

/** เปิด Ticket จาก Call log — ลูกค้า ผู้ติดต่อ เรื่อง และไฟล์มาจาก Call log. */
export class OpenTicketDto {
  @IsDefined()
  @ValidateNested()
  @Type(() => TicketJobDto)
  job!: TicketJobDto;

  @IsDefined({ message: 'เลือกคนหรือทีม' })
  @ValidateNested()
  @Type(() => TicketAssigneeDto)
  assignee!: TicketAssigneeDto;

  @IsOptional()
  @Type(() => Date)
  @IsDate()
  appointment_at?: Date | null;

  @IsOptional()
  @IsUUID()
  ref_ticket_id?: string | null;

  /** ว่าง = คนเดียวกับผู้ติดต่อ */
  @IsOptional()
  @TextOrNull()
  @IsString()
  @MaxLength(255)
  onsite_contact?: string | null;

  /** ข้อความถึงผู้รับ เป็นความเห็นแรกของ Ticket */
  @IsOptional()
  @TextOrNull()
  @IsString()
  @MaxLength(2000)
  message?: string | null;
}

export class UpdateTicketDto extends ContactDetailsDto {
  @IsDefined()
  @ValidateNested()
  @Type(() => TicketJobDto)
  job!: TicketJobDto;

  @Type(() => Date)
  @IsDate({ message: 'ใส่เวลาที่แจ้ง' })
  requested_at!: Date;

  @IsOptional()
  @IsUUID()
  ref_ticket_id?: string | null;

  @IsOptional()
  @TextOrNull()
  @IsString()
  @MaxLength(255)
  onsite_contact?: string | null;
}

export class CreateTicketDto extends UpdateTicketDto {
  @IsDefined({ message: 'เลือกคนหรือทีม' })
  @ValidateNested()
  @Type(() => TicketAssigneeDto)
  assignee!: TicketAssigneeDto;
}

/** ดูวันครบกำหนดก่อนบันทึก. */
export class TicketDuePreviewDto extends TicketJobDto {
  @IsOptional()
  @Type(() => Date)
  @IsDate()
  appointment_at?: Date | null;
}

export class AssignTicketDto extends TicketAssigneeDto {
  @TextOrNull()
  @IsString({ message: 'ใส่เหตุผล' })
  @MaxLength(REASON)
  reason!: string;
}

/** ส่งกลับผู้เปิด ตีกลับ และส่งใหม่. */
export class TicketReasonDto {
  @TextOrNull()
  @IsString({ message: 'ใส่เหตุผล' })
  @MaxLength(REASON)
  reason!: string;
}

/** ต้องมีสถานะย่อยหรือเหตุผลอย่างน้อยหนึ่งอย่าง. */
export class HoldTicketDto {
  @IsOptional()
  @IsUUID()
  sub_status_id?: string | null;

  @IsOptional()
  @TextOrNull()
  @IsString()
  @MaxLength(REASON)
  reason?: string | null;
}

export class CancelTicketDto extends TicketReasonDto {
  @IsOptional()
  @IsUUID()
  sub_status_id?: string | null;
}

/** ผลการทำงาน. ไม่ส่งช่องไหนมาเท่ากับช่องนั้นว่าง. */
export class TicketReportDto {
  @IsOptional()
  @IsUUID()
  cause_id?: string | null;

  @IsOptional()
  @TextOrNull()
  @IsString()
  @MaxLength(LONG_TEXT)
  problem?: string | null;

  @IsOptional()
  @IsUUID()
  solution_type_id?: string | null;

  @IsOptional()
  @TextOrNull()
  @IsString()
  @MaxLength(LONG_TEXT)
  solution?: string | null;

  @IsOptional()
  @TextOrNull()
  @IsString()
  @MaxLength(LONG_TEXT)
  result?: string | null;

  /** บังคับตอนกดทำเสร็จ */
  @IsOptional()
  @IsNumber(
    { maxDecimalPlaces: 2 },
    { message: 'ใส่ชั่วโมงทำงานเป็นตัวเลขมากกว่า 0' },
  )
  @IsPositive({ message: 'ใส่ชั่วโมงทำงานเป็นตัวเลขมากกว่า 0' })
  @Max(99999)
  work_hours?: number | null;

  /** สถานะย่อยของสถานะปัจจุบัน หรือของ "เสร็จ" ตอนกดทำเสร็จ */
  @IsOptional()
  @IsUUID()
  sub_status_id?: string | null;
}

export class CompleteTicketDto {
  @IsOptional()
  @TextOrNull()
  @IsString()
  @MaxLength(LONG_TEXT)
  summary?: string | null;

  @IsOptional()
  @IsUUID()
  sub_status_id?: string | null;
}

export class TicketCommentDto {
  @TextOrNull()
  @IsString({ message: 'เขียนความเห็น' })
  @MaxLength(2000)
  body!: string;
}

export class TicketWorkLogDto {
  @IsUUID(undefined, { message: 'เลือก Work Log' })
  type_id!: string;

  @Type(() => Date)
  @IsDate({ message: 'ใส่เวลาเริ่ม' })
  started_at!: Date;

  @Type(() => Date)
  @IsDate({ message: 'ใส่เวลาสิ้นสุด' })
  ended_at!: Date;

  @IsOptional()
  @TextOrNull()
  @IsString()
  @MaxLength(REASON)
  note?: string | null;
}

export const FILE_PURPOSES = ['request', 'result', 'closing'] as const;
export type FilePurpose = (typeof FILE_PURPOSES)[number];

export class AttachTicketFilesDto {
  /** `request` งาน · `result` ผลงาน · `closing` ตอนปิดงาน */
  @IsIn(FILE_PURPOSES)
  purpose!: FilePurpose;

  /** ไฟล์ของ Work Log แถวนี้ ใช้กับ `result` */
  @IsOptional()
  @IsUUID()
  work_log_id?: string;
}

export const TICKET_TABS = ['mine', 'team', 'opened', 'all'] as const;
export type TicketTab = (typeof TICKET_TABS)[number];

export class ListTicketsQueryDto extends PageQueryDto {
  /** `mine` ฉันเป็นผู้รับ · `team` ของทีมฉัน · `opened` ที่ฉันเปิด · `all` ทั้งหมดที่เห็นได้ */
  @IsOptional()
  @IsIn(TICKET_TABS)
  tab: TicketTab = 'mine';

  /** เลข หัวเรื่อง ลูกค้า ผู้ติดต่อ หรือเบอร์ */
  @IsOptional()
  @IsString()
  @MaxLength(200)
  q?: string;

  /** คั่นด้วยจุลภาค เช่น `new,on_hold` */
  @IsOptional()
  @CommaList()
  @IsArray()
  @ArrayUnique()
  @IsIn(TICKET_STATUS_FILTERS, { each: true })
  status?: TicketStatusFilter[];

  /** `near` ใช้เวลาไปตั้งแต่ 75% · `late` เกินกำหนด เฉพาะงานที่ยังไม่เสร็จ */
  @IsOptional()
  @IsIn(['near', 'late'])
  due?: 'near' | 'late';

  /** คั่นด้วยจุลภาค: `none` ยังไม่มีคนรับ, `user:<id>`, `team:<id>` */
  @IsOptional()
  @CommaList()
  @IsArray()
  @ArrayUnique()
  @Matches(/^(none|(user|team):[0-9a-f-]{36})$/i, { each: true })
  assignee?: string[];

  @IsOptional()
  @IsIn(REQUEST_TYPES)
  request_type?: RequestType;

  @IsOptional()
  @IsUUID()
  priority_id?: string;

  @IsOptional()
  @IsUUID()
  customer_id?: string;

  /** ใช้คู่กับ `customer_id`: รวมสาขาในเครือ */
  @IsOptional()
  @IsIn(['true', 'false'])
  branches?: 'true' | 'false';

  /** ผู้แจ้ง: ชื่อ เบอร์ หรืออีเมล */
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() || undefined : value,
  )
  @IsString()
  @MaxLength(200)
  requester?: string;

  /** วันที่เปิด ตั้งแต่ (เวลาไทย) */
  @IsOptional()
  @Matches(DAY)
  from?: string;

  /** วันที่เปิด ถึง รวมวันนั้น */
  @IsOptional()
  @Matches(DAY)
  to?: string;
}
