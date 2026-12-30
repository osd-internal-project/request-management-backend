import { Type } from 'class-transformer';
import {
  ArrayUnique,
  IsArray,
  IsDate,
  IsDefined,
  IsIn,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { PageQueryDto } from '@request-management/share';
import {
  CommaList,
  ContactDetailsDto,
  DAY,
  TextOrNull,
} from './contact-details.dto';
import { OpenTicketDto } from './tickets.dto';

export const CALL_LOG_STATUSES = ['new', 'closed', 'cancelled'] as const;
export type CallLogStatus = (typeof CALL_LOG_STATUSES)[number];
/** `pending` = เปิดอยู่ หรือปิดแล้วแต่ยังรอติดตาม. */
export const STATUS_FILTERS = ['pending', ...CALL_LOG_STATUSES] as const;
export type StatusFilter = (typeof STATUS_FILTERS)[number];

/** ทุกช่องของฟอร์ม. */
export class CallLogDetailsDto extends ContactDetailsDto {
  @IsUUID(undefined, { message: 'เลือกประเภท' })
  type_id!: string;

  @Type(() => Date)
  @IsDate({ message: 'ใส่เวลาที่ติดต่อ' })
  contacted_at!: Date;

  @IsOptional()
  @IsUUID()
  work_type_id?: string | null;
}

export class RecordCallLogDto extends CallLogDetailsDto {
  /** จบอย่างไร: `close` ปิดทันที · `follow` เก็บไว้ติดตาม · `ticket` ให้ทีมอื่นทำต่อ */
  @IsIn(['close', 'follow', 'ticket'])
  outcome!: 'close' | 'follow' | 'ticket';

  /** บังคับเมื่อ `close` ยกเว้นประเภทที่ไม่ต้องลงผล */
  @IsOptional()
  @TextOrNull()
  @IsString()
  @MaxLength(5000)
  result?: string | null;

  /** ใช้เมื่อ `follow` ไม่บังคับ */
  @IsOptional()
  @Type(() => Date)
  @IsDate()
  follow_up_at?: Date | null;

  /** บังคับเมื่อ `ticket` สินค้า/บริการของ Call log ใช้ค่าเดียวกับ Ticket */
  @ValidateIf((dto: RecordCallLogDto) => dto.outcome === 'ticket')
  @IsDefined()
  @ValidateNested()
  @Type(() => OpenTicketDto)
  ticket?: OpenTicketDto;
}

export class UpdateCallLogDto extends CallLogDetailsDto {
  /** ใช้เมื่อปิดแล้ว */
  @IsOptional()
  @TextOrNull()
  @IsString()
  @MaxLength(5000)
  result?: string | null;

  /** บังคับเมื่อแก้หลังปิด */
  @IsOptional()
  @TextOrNull()
  @IsString()
  @MaxLength(500)
  reason?: string | null;
}

export class CloseCallLogDto {
  @IsOptional()
  @TextOrNull()
  @IsString()
  @MaxLength(5000)
  result?: string | null;
}

export class CancelCallLogDto {
  @TextOrNull()
  @IsString({ message: 'ใส่เหตุผล' })
  @MaxLength(500)
  reason!: string;
}

export class SetFollowUpDto {
  @Type(() => Date)
  @IsDate({ message: 'ใส่วันติดตาม' })
  follow_up_at!: Date;
}

export class FollowedUpDto {
  @TextOrNull()
  @IsString({ message: 'ใส่ผลการติดตาม' })
  @MaxLength(5000)
  note!: string;
}

export class CallLogCommentDto {
  @TextOrNull()
  @IsString({ message: 'เขียนความเห็น' })
  @MaxLength(2000)
  body!: string;
}

export class ListCallLogsQueryDto extends PageQueryDto {
  /** `mine` = ที่ฉันบันทึก · `all` = ทั้งหมดที่เห็นได้ */
  @IsOptional()
  @IsIn(['mine', 'all'])
  tab: 'mine' | 'all' = 'mine';

  /** เลข หัวเรื่อง ลูกค้า ผู้ติดต่อ หรือเบอร์ */
  @IsOptional()
  @IsString()
  @MaxLength(200)
  q?: string;

  /** คั่นด้วยจุลภาค เช่น `new,closed` */
  @IsOptional()
  @CommaList()
  @IsArray()
  @ArrayUnique()
  @IsIn(STATUS_FILTERS, { each: true })
  status?: StatusFilter[];

  @IsOptional()
  @IsUUID()
  type_id?: string;

  @IsOptional()
  @IsUUID()
  channel_id?: string;

  @IsOptional()
  @IsUUID()
  customer_id?: string;

  /** ใช้คู่กับ `customer_id`: รวมสาขาในเครือ */
  @IsOptional()
  @IsIn(['true', 'false'])
  branches?: 'true' | 'false';

  /** วันที่ติดต่อ ตั้งแต่ (เวลาไทย) */
  @IsOptional()
  @Matches(DAY)
  from?: string;

  /** วันที่ติดต่อ ถึง รวมวันนั้น */
  @IsOptional()
  @Matches(DAY)
  to?: string;
}
