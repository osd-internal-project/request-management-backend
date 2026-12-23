import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';

export class ListProjectTypesQueryDto {
  /** `true` = รวมรายการที่ปิดใช้งานแล้ว (หน้าตั้งค่า) */
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true')
  @IsBoolean()
  include_inactive?: boolean;
}

export class CreateProjectTypeDto {
  /** เช่น `NETWORK` — ไม่ซ้ำในบริษัท แก้ภายหลังไม่ได้ เพราะคำขอเก่าอ้างถึงอยู่ */
  @IsString()
  @Matches(/^[A-Z0-9_]{1,30}$/)
  code!: string;

  @IsString()
  @MinLength(1)
  @MaxLength(120)
  name!: string;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(9999)
  sort_order?: number;
}

export class UpdateProjectTypeDto {
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  name?: string;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(9999)
  sort_order?: number;

  /** ปิดใช้งานแทนการลบ — คำขอใหม่เลือกไม่ได้ แต่คำขอเก่ายังอ่านได้ */
  @IsOptional()
  @IsBoolean()
  active?: boolean;
}
