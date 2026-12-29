import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayNotEmpty,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsIn,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsPositive,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import {
  COVERAGES,
  OPTION_KINDS,
  REQUEST_TYPES,
  SUB_STATUS_OF,
  type Coverage,
  type OptionKind,
  type RequestType,
} from './coordination-options';

/** ชื่อที่มีแต่ช่องว่างถือว่าว่าง. */
const Trim = () =>
  Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  );
/** `null` เป็นค่าที่เลือกได้ แต่ต้องส่งมาเสมอ. */
const Nullable = () => ValidateIf((_, value: unknown) => value !== null);
/** ไม่ส่งมา = ไม่แก้ แต่ `null` ผิด ต่างจาก `@IsOptional()` ที่ปล่อย `null` ผ่านไปถึงฐานข้อมูล. */
const Omittable = () => ValidateIf((_, value: unknown) => value !== undefined);
const MAX_HOURS = 9999;

export class ListOptionsQueryDto {
  @IsIn(OPTION_KINDS)
  kind!: OptionKind;
}

export class CreateOptionDto {
  @IsIn(OPTION_KINDS)
  kind!: OptionKind;

  @Trim()
  @IsString()
  @IsNotEmpty({ message: 'ใส่ชื่อ' })
  @MaxLength(255)
  name!: string;

  /** คำอธิบาย ใช้กับสาเหตุ */
  @Omittable()
  @IsString()
  @MaxLength(500)
  description?: string;

  /** บังคับเมื่อ `kind` = `sub_status` */
  @Omittable()
  @IsIn(SUB_STATUS_OF)
  for_status?: (typeof SUB_STATUS_OF)[number];
}

export class UpdateOptionDto {
  @Omittable()
  @Trim()
  @IsString()
  @IsNotEmpty({ message: 'ใส่ชื่อ' })
  @MaxLength(255)
  name?: string;

  @Omittable()
  @IsString()
  @MaxLength(500)
  description?: string;

  @Omittable()
  @IsIn(SUB_STATUS_OF)
  for_status?: (typeof SUB_STATUS_OF)[number];

  /** ปิดใช้แทนการลบ ใบเดิมยังแสดงชื่อเดิม */
  @Omittable()
  @IsBoolean()
  active?: boolean;
}

export class CreateJobTypeDto {
  @Trim()
  @IsString()
  @IsNotEmpty({ message: 'ใส่ชื่อ' })
  @MaxLength(255)
  name!: string;

  @IsArray()
  @ArrayNotEmpty()
  @ArrayUnique()
  @IsIn(REQUEST_TYPES, { each: true })
  request_types!: RequestType[];

  @IsArray()
  @ArrayNotEmpty()
  @ArrayUnique()
  @IsUUID(undefined, { each: true })
  priority_ids!: string[];

  /** ชั่วโมง เว้นว่างหรือ `null` = ยังไม่ตั้งเวลา */
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @IsPositive({ message: 'ใส่ตัวเลขมากกว่า 0' })
  @Max(MAX_HOURS)
  hours?: number | null;

  @IsIn(COVERAGES)
  coverage!: Coverage;
}

export class UpdateJobTypeDto {
  @Omittable()
  @Trim()
  @IsString()
  @IsNotEmpty({ message: 'ใส่ชื่อ' })
  @MaxLength(255)
  name?: string;

  /** `null` = เลิกนับเวลา มีผลกับใบที่เปิดหลังจากนี้ */
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @IsPositive({ message: 'ใส่ตัวเลขมากกว่า 0' })
  @Max(MAX_HOURS)
  hours?: number | null;

  @Omittable()
  @IsIn(COVERAGES)
  coverage?: Coverage;

  @Omittable()
  @IsBoolean()
  active?: boolean;
}

export class CreateWorkTypeDto {
  @Trim()
  @IsString()
  @IsNotEmpty({ message: 'ใส่ชื่อ' })
  @MaxLength(255)
  name!: string;

  /** หมวดหรือกลุ่ม */
  @IsUUID()
  parent_id!: string;

  /** รหัสสินค้า SAP */
  @IsOptional()
  @Trim()
  @IsString()
  @MaxLength(50)
  product_code?: string | null;
}

export class UpdateWorkTypeDto {
  @Omittable()
  @Trim()
  @IsString()
  @IsNotEmpty({ message: 'ใส่ชื่อ' })
  @MaxLength(255)
  name?: string;

  @Omittable()
  @IsUUID()
  parent_id?: string;

  /** `null` หรือข้อความว่าง = เลิกจับคู่กับ SAP */
  @IsOptional()
  @Trim()
  @IsString()
  @MaxLength(50)
  product_code?: string | null;

  @Omittable()
  @IsBoolean()
  active?: boolean;
}

export class SymptomLevelDto {
  @IsUUID()
  priority_id!: string;

  @IsNumber({ maxDecimalPlaces: 2 })
  @IsPositive({ message: 'ใส่ตัวเลขมากกว่า 0' })
  @Max(MAX_HOURS)
  hours!: number;

  @IsIn(COVERAGES)
  coverage!: Coverage;
}

export class CreateSymptomDto {
  @Trim()
  @IsString()
  @IsNotEmpty({ message: 'ใส่ชื่อ' })
  @MaxLength(500)
  name!: string;

  /** `null` = ใช้ได้ทุก Request Type ที่ไม่ใช่ Incident */
  @Nullable()
  @IsIn(REQUEST_TYPES)
  request_type!: RequestType | null;

  @IsArray()
  @ArrayNotEmpty()
  @ArrayMaxSize(200)
  @ArrayUnique()
  @IsUUID(undefined, { each: true })
  work_type_ids!: string[];

  @IsArray()
  @ArrayNotEmpty()
  @ArrayUnique((level: SymptomLevelDto) => level.priority_id)
  @ValidateNested({ each: true })
  @Type(() => SymptomLevelDto)
  levels!: SymptomLevelDto[];
}

export class UpdateSymptomDto {
  /** ทุกแถวของกลุ่มที่แก้ จาก `ids` ในรายการ */
  @IsArray()
  @ArrayNotEmpty()
  @ArrayMaxSize(1000)
  @ArrayUnique()
  @IsUUID(undefined, { each: true })
  ids!: string[];

  @Omittable()
  @Trim()
  @IsString()
  @IsNotEmpty({ message: 'ใส่ชื่อ' })
  @MaxLength(500)
  name?: string;

  /** แก้เวลาของระดับที่มีอยู่ เพิ่มหรือลดระดับไม่ได้ */
  @Omittable()
  @IsArray()
  @ArrayUnique((level: SymptomLevelDto) => level.priority_id)
  @ValidateNested({ each: true })
  @Type(() => SymptomLevelDto)
  levels?: SymptomLevelDto[];

  @Omittable()
  @IsBoolean()
  active?: boolean;
}

export class ReplaceTeamMembersDto {
  /** สมาชิกเพิ่มทั้งหมดหลังบันทึก ส่งรายการว่างเพื่อเอาออกทุกคน */
  @IsArray()
  @ArrayMaxSize(500)
  @ArrayUnique()
  @IsUUID(undefined, { each: true })
  user_ids!: string[];
}
