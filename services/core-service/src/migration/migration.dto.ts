import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsObject,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { MIGRATION_KINDS } from './migration.types';

export class CreateMigrationJobDto {
  @ApiProperty({ enum: MIGRATION_KINDS })
  @IsIn([...MIGRATION_KINDS])
  kind!: string;

  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  file_name!: string;

  @ApiPropertyOptional({
    description:
      'username หรืออีเมลของผู้รับแทน เมื่อจับคู่เจ้าของ/PM ในไฟล์ไม่ได้',
  })
  @IsOptional()
  @IsString()
  @MaxLength(255)
  fallback_owner?: string;
}

export class MigrationRowDto {
  @ApiProperty({ description: 'เลขแถวในไฟล์ (แถวหัวตาราง = 1)' })
  @IsInt()
  @Min(1)
  row_no!: number;

  @ApiProperty({ description: 'ค่าของแถว: ชื่อคอลัมน์ → ข้อความในเซลล์' })
  @IsObject()
  data!: Record<string, string>;
}

export class AppendMigrationRowsDto {
  @ApiProperty({ type: [MigrationRowDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(500)
  @ValidateNested({ each: true })
  @Type(() => MigrationRowDto)
  rows!: MigrationRowDto[];
}

export class StartMigrationJobDto {
  @ApiProperty({ enum: ['dry_run', 'commit'] })
  @IsIn(['dry_run', 'commit'])
  mode!: 'dry_run' | 'commit';
}

export class MigrationRowsQueryDto {
  @ApiPropertyOptional({
    enum: ['create', 'skip_duplicate', 'error', 'warning'],
  })
  @IsOptional()
  @IsIn(['create', 'skip_duplicate', 'error', 'warning'])
  filter?: 'create' | 'skip_duplicate' | 'error' | 'warning';

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(1000)
  page_size?: number;
}
