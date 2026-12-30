import { Transform, Type } from 'class-transformer';
import {
  IsDate,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

/** ช่องที่เว้นว่างบนฟอร์มมาเป็นข้อความว่าง เก็บเป็นไม่มีค่า. */
export const TextOrNull = () =>
  Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() || null : value,
  );
/** เก็บเฉพาะตัวเลขเหมือนทะเบียนลูกค้า ค้นด้วยเบอร์จึงเจอไม่ว่าพิมพ์ขีดหรือไม่. */
export const Phone = () =>
  Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.replace(/[\s()-]/g, '') || null : value,
  );
/** ตัวกรองที่เลือกได้หลายค่า ส่งมาคั่นด้วยจุลภาค. */
export const CommaList = () =>
  Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.split(',').filter(Boolean) : value,
  );
/** วันที่ในตัวกรอง (เวลาไทย). */
export const DAY = /^\d{4}-\d{2}-\d{2}$/;

/**
 * ช่องที่ Call log และ Ticket มีเหมือนกัน. ไม่ส่งช่องไหนมาเท่ากับช่องนั้นว่าง
 * ทั้งตอนสร้างและตอนแก้.
 */
export class ContactDetailsDto {
  @IsOptional()
  @IsUUID()
  channel_id?: string | null;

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
