import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsOptional, IsString, MaxLength } from 'class-validator';
import {
  PRESALES_ACTIONS,
  WORKFLOW_GATES,
  WORK_PHASES,
} from './presales-status-rules';

/**
 * What OSD Workflow sends once it has decided a gate. Core records it and
 * does not judge the move — the process lives in the workflow.
 */
export class ApplyPresalesGateDto {
  @ApiProperty({ enum: WORKFLOW_GATES, example: 'TECHNICAL_REVIEW' })
  @IsIn(WORKFLOW_GATES)
  gate!: (typeof WORKFLOW_GATES)[number];

  /** instance ของ workflow ที่สั่ง — เก็บไว้สาวกลับ */
  @ApiPropertyOptional({ example: '91c25f94-d0f3-11f1-b85c-aedfc709fade' })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  instance_id?: string;

  /** id ของขั้นใน workflow — ยิงซ้ำด้วยค่าเดิมได้แถวประวัติเดิม */
  @ApiPropertyOptional({ example: '91c25f94:technical_review:1' })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  event_id?: string;

  /** ผู้ทำ task ใน OSD Workflow — บันทึกไว้ ไม่ได้ยืนยันตัว */
  @ApiPropertyOptional({ example: 'somchai@osd.co.th' })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  actor_email?: string;

  @ApiPropertyOptional({ example: 'ส่งกลับแก้ BOM รายการสวิตช์' })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  note?: string;
}

/** The engineer says where the work is, inside IN_PROGRESS. */
export class SetPresalesPhaseDto {
  @ApiProperty({ enum: WORK_PHASES, example: 'DESIGNING' })
  @IsIn(WORK_PHASES)
  phase!: (typeof WORK_PHASES)[number];

  @ApiPropertyOptional({ example: 'รอผังอาคารจากลูกค้า' })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  note?: string;
}

/** A gate button pressed on the request page. */
export class RequestPresalesActionDto {
  @ApiProperty({ enum: PRESALES_ACTIONS, example: 'SUBMIT_REVIEW' })
  @IsIn(PRESALES_ACTIONS)
  action!: (typeof PRESALES_ACTIONS)[number];

  /** บังคับเมื่อส่งกลับหรือขอแก้ไข */
  @ApiPropertyOptional({ example: 'ลูกค้าเปลี่ยนจำนวนสาขาเป็น 12' })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  note?: string;
}
