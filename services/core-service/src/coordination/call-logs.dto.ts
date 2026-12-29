import { Transform, Type } from 'class-transformer';
import {
  ArrayUnique,
  IsArray,
  IsDate,
  IsIn,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { PageQueryDto } from '@request-management/share';

export const CALL_LOG_STATUSES = ['new', 'closed', 'cancelled'] as const;
export type CallLogStatus = (typeof CALL_LOG_STATUSES)[number];
/** `pending` = เปิดอยู่ หรือปิดแล้วแต่ยังรอติดตาม. */
export const STATUS_FILTERS = ['pending', ...CALL_LOG_STATUSES] as const;
export type StatusFilter = (typeof STATUS_FILTERS)[number];

/** ช่องที่เว้นว่างบนฟอร์มมาเป็นข้อความว่าง เก็บเป็นไม่มีค่า. */
const TextOrNull = () =>
  Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() || null : value,
  );
/** เก็บเฉพาะตัวเลขเหมือนทะเบียนลูกค้า ค้นด้วยเบอร์จึงเจอไม่ว่าพิมพ์ขีดหรือไม่. */
const Phone = () =>
  Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.replace(/[\s()-]/g, '') || null : value,
  );
const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** ทุกช่องของฟอร์ม. ไม่ส่งช่องไหนมาเท่ากับช่องนั้นว่าง ทั้งตอนสร้างและตอนแก้. */
export class CallLogDetailsDto {
  @IsUUID(undefined, { message: 'เลือกประเภท' })
  type_id!: string;

  @IsOptional()
  @IsUUID()
  channel_id?: string | null;

  @Type(() => Date)
  @IsDate({ message: 'ใส่เวลาที่ติดต่อ' })
  contacted_at!: Date;

  @TextOrNull()
  @IsString({ message: 'ใส่หัวเรื่อง' })
  @IsNotEmpty({ message: 'ใส่หัวเรื่อง' })
  @MaxLength(255)
  subject!: string;

  @IsOptional()
  @TextOrNull()
  @IsString()
  @MaxLength(5000)
  detail?: string | null;

  @IsOptional()
  @IsUUID()
  customer_id?: string | null;

  /** ใช้เมื่อไม่มี `customer_id` */
  @IsOptional()
  @TextOrNull()
  @IsString()
  @MaxLength(255)
  unlisted_customer_name?: string | null;

  @IsOptional()
  @IsUUID()
  location_id?: string | null;

  /** ใช้เมื่อไม่มี `customer_id` */
  @IsOptional()
  @TextOrNull()
  @IsString()
  @MaxLength(500)
  location_text?: string | null;

  @IsOptional()
  @IsUUID()
  contact_id?: string | null;

  @IsOptional()
  @TextOrNull()
  @IsString()
  @MaxLength(255)
  contact_name?: string | null;

  @IsOptional()
  @Phone()
  @IsString()
  @MaxLength(50)
  contact_phone?: string | null;

  @IsOptional()
  @TextOrNull()
  @IsString()
  @MaxLength(255)
  contact_email?: string | null;

  /** ผู้ที่ติดต่อเข้ามา ว่างทั้งสามช่อง = คนเดียวกับผู้ติดต่อ */
  @IsOptional()
  @TextOrNull()
  @IsString()
  @MaxLength(255)
  caller_name?: string | null;

  @IsOptional()
  @Phone()
  @IsString()
  @MaxLength(50)
  caller_phone?: string | null;

  @IsOptional()
  @TextOrNull()
  @IsString()
  @MaxLength(255)
  caller_email?: string | null;

  @IsOptional()
  @IsUUID()
  work_type_id?: string | null;

  @IsOptional()
  @IsUUID()
  asset_id?: string | null;

  @IsOptional()
  @IsUUID()
  contract_id?: string | null;

  /** กิโลเมตร */
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 }, { message: 'ใส่ระยะทางเป็นตัวเลข' })
  @Min(0)
  @Max(99999)
  distance?: number | null;

  @IsOptional()
  @Type(() => Date)
  @IsDate()
  appointment_at?: Date | null;
}

export class RecordCallLogDto extends CallLogDetailsDto {
  /** จบอย่างไร: `close` ปิดทันที · `follow` เก็บไว้ติดตาม */
  @IsIn(['close', 'follow'])
  outcome!: 'close' | 'follow';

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
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.split(',').filter(Boolean) : value,
  )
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

  /** วันที่ติดต่อ ตั้งแต่ (เวลาไทย) */
  @IsOptional()
  @Matches(DAY)
  from?: string;

  /** วันที่ติดต่อ ถึง รวมวันนั้น */
  @IsOptional()
  @Matches(DAY)
  to?: string;
}
