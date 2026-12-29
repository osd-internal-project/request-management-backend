import { ApiProperty, ApiPropertyOptional, OmitType } from '@nestjs/swagger';
import { PageQueryDto } from '@request-management/share';
import {
  ReceiveMode,
  RequestSeverity,
  SlaCoverage,
  SlaStart,
} from '@prisma/client';
import { Transform, Type } from 'class-transformer';
import { MatrixLevelDto } from '../../approvals/dto/approval.dto';
import { SCOPE_STATUSES, type ScopeStatus } from '../request-flow-v2';
import {
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsDateString,
  IsDefined,
  IsEnum,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsObject,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';

/** Shape only; a day that does not exist (`2026-02-31`) is refused in the service. */
const NEEDED_BY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const NEEDED_BY_MESSAGE = 'needed_by_date ต้องเป็นวันที่รูปแบบ YYYY-MM-DD';

export class CreateRequestDto {
  @ApiProperty({ example: 'DSC' })
  @IsString()
  @IsNotEmpty()
  type_code!: string;

  /** Answers to the type's `formSchema`. Validated against it at submit. */
  @ApiPropertyOptional({ type: Object })
  @IsOptional()
  @IsObject()
  form_data?: Record<string, unknown>;

  /**
   * วันที่ต้องการ. `form_data.needed_by_date` / `form_data.needed_by` are still read
   * when this is left out, and never stored there; null clears it.
   */
  @ApiPropertyOptional({
    type: String,
    format: 'date',
    nullable: true,
    example: '2027-01-15',
    description:
      'วันที่ต้องการ `YYYY-MM-DD` · null = ไม่ระบุ · หากกรอก จะนับ SLA ตามวันที่ต้องการ (ยกเว้น FI05, FI06 และเคส) · FI05 ต้องมีก่อนยื่น · ยื่นด้วยวันที่ผ่านไปแล้วไม่ได้',
  })
  @IsOptional()
  @Matches(NEEDED_BY_PATTERN, { message: NEEDED_BY_MESSAGE })
  needed_by_date?: string | null;

  /** CD-67 — ระดับความรุนแรง; บังคับตอนยื่นเมื่อประเภทนี้ตั้งเป้าเวลาตามระดับไว้ (ประเภทเคส). */
  @ApiPropertyOptional({ enum: RequestSeverity })
  @IsOptional()
  @IsEnum(RequestSeverity)
  severity?: RequestSeverity | null;

  /** REQ-06: the entity this request came from, e.g. an opportunity. */
  @ApiPropertyOptional({ example: 'opportunity' })
  @IsOptional()
  @IsString()
  ref_type?: string;

  @ApiPropertyOptional({ example: 'D-501' })
  @IsOptional()
  @IsString()
  ref_id?: string;

  /**
   * The person this ticket is handed to. Required by the time it is submitted;
   * a draft may still be looking for the right recipient.
   */
  @ApiPropertyOptional({ description: 'ผู้รับเรื่อง — บังคับก่อนยื่น' })
  @IsOptional()
  @IsString()
  receiver_user_id?: string;

  /**
   * The team this goes to. Omit it and the request type's own `ทีมผู้รับ` is
   * used — the type configures a starting point, not a routing rule.
   */
  @ApiPropertyOptional({ description: 'ทีมผู้รับ — ค่าตั้งต้นมาจากประเภทคำขอ' })
  @IsOptional()
  @IsString()
  receiver_org_unit_id?: string;

  /** Set when this request was spawned from another (`06_EXAMPLE`). */
  @ApiPropertyOptional({ description: 'คำขอต้นเรื่อง' })
  @IsOptional()
  @IsString()
  parent_request_id?: string;
}

/** Hands the work to somebody — `ASSIGNED` the first time, `HANDOVER` after. */
export class AssignRequestDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  assignee_user_id!: string;

  /**
   * The team the person was picked from (23 ธ.ค. 2569). The request's receiving
   * team follows it, so work handed to another team is that team's to lead.
   */
  @ApiPropertyOptional({
    description:
      'ทีมที่เลือกคนนี้มา · ทีมผู้รับของคำขอเปลี่ยนตาม · ไม่ส่ง = ทีมเดิมถ้าคนนี้อยู่ในทีม ไม่งั้นใช้หน่วยที่คนนี้สังกัด',
  })
  @IsOptional()
  @IsString()
  receiver_org_unit_id?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  note?: string;

  /**
   * The sub-requests that go along (24 ธ.ค. 2569): raised directly under this
   * request by whoever held it until now. The new person becomes their requester.
   */
  @ApiPropertyOptional({
    type: [String],
    description:
      'id ของคำขอย่อยชั้นแรกที่ผู้รับผิดชอบเดิมสร้างและยังไม่จบ ที่จะโอนไปด้วย · คนใหม่เป็นผู้ขอแทน · ไม่ส่ง = ไม่โอน',
  })
  @IsOptional()
  @IsArray()
  @ArrayUnique()
  @IsString({ each: true })
  sub_request_ids?: string[];
}

/**
 * A head hands a team's request to one of the team (17 ธ.ค. 2569). `assign`'s
 * body without the team: a transfer stays inside the receiving team.
 */
export class TransferRequestDto extends OmitType(AssignRequestDto, [
  'receiver_org_unit_id',
] as const) {}

/**
 * The requester sends their request to somebody else (23 ธ.ค. 2569): a person, a
 * team, or both — the same choice as when it was raised. At least one.
 */
export class ChangeReceiverDto {
  @ApiPropertyOptional({
    description: 'ผู้รับเรื่องคนใหม่ · ไม่ส่ง = เข้าคิวของทีม',
  })
  @IsOptional()
  @IsString()
  receiver_user_id?: string;

  @ApiPropertyOptional({
    description: 'ทีมผู้รับใหม่ · ไม่ส่ง = หน่วยที่ผู้รับคนใหม่สังกัด',
  })
  @IsOptional()
  @IsString()
  receiver_org_unit_id?: string;

  @ApiPropertyOptional({ maxLength: 2000 })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  note?: string;
}

export class UpdateRequestDto {
  @ApiPropertyOptional({ type: Object })
  @IsOptional()
  @IsObject()
  form_data?: Record<string, unknown>;

  /**
   * วันที่ต้องการ. `form_data.needed_by_date` / `form_data.needed_by` are still read
   * when this is left out, and never stored there; null clears it.
   */
  @ApiPropertyOptional({
    type: String,
    format: 'date',
    nullable: true,
    example: '2027-01-15',
    description:
      'วันที่ต้องการ `YYYY-MM-DD` · null = ไม่ระบุ · หากกรอก จะนับ SLA ตามวันที่ต้องการ (ยกเว้น FI05, FI06 และเคส) · แก้ได้ตอนเป็นร่างหรือถูกส่งกลับเท่านั้น',
  })
  @IsOptional()
  @Matches(NEEDED_BY_PATTERN, { message: NEEDED_BY_MESSAGE })
  needed_by_date?: string | null;

  /** CD-67 — ระดับความรุนแรง; บังคับตอนยื่นเมื่อประเภทนี้ตั้งเป้าเวลาตามระดับไว้ (ประเภทเคส). */
  @ApiPropertyOptional({ enum: RequestSeverity })
  @IsOptional()
  @IsEnum(RequestSeverity)
  severity?: RequestSeverity | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  ref_type?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  ref_id?: string;

  /** Still changeable while the request is a draft or has been returned. */
  @ApiPropertyOptional({ description: 'ผู้รับเรื่อง' })
  @IsOptional()
  @IsString()
  receiver_user_id?: string;

  @ApiPropertyOptional({ description: 'ทีมผู้รับ' })
  @IsOptional()
  @IsString()
  receiver_org_unit_id?: string;

  /**
   * The `updated_at` the caller loaded. When it no longer matches, nothing is
   * saved and the answer is `409 REQ_STALE`.
   */
  @ApiPropertyOptional({ format: 'date-time' })
  @IsOptional()
  @IsDateString()
  expected_updated_at?: string;
}

/**
 * H2.2 ข้อ 3 — what the receiver fills in before declaring the work done.
 *
 * Optional on the DTO because most request types have no second form. Whether
 * it is *required* is the type's answer, not this one's: `receiverFormSchema`
 * says which fields are mandatory, and `complete` refuses without them.
 */
export class CompleteRequestDto {
  @ApiPropertyOptional({ type: Object })
  @IsOptional()
  @IsObject()
  receiver_form_data?: Record<string, unknown>;
}

/** Moves a request to another step of its flow. */
export class AdvanceRequestDto {
  @ApiProperty({ example: 'INSTALL' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(32)
  to_step!: string;
}

/** Draft answers to the current step's form; merged, checked only on leaving. */
export class StepFormDto {
  @ApiProperty({ type: Object })
  @IsObject()
  data!: Record<string, unknown>;
}

/** The receiver form saved without finishing the work; merged into what is there. */
export class ReceiverFormDto {
  @ApiProperty({ type: Object })
  @IsObject()
  data!: Record<string, unknown>;

  /** As on `PATCH requests/:id`: stale → `409 REQ_STALE`, nothing saved. */
  @ApiPropertyOptional({ format: 'date-time' })
  @IsOptional()
  @IsDateString()
  expected_updated_at?: string;
}

/** H2.2 — a note somebody leaves on a request, without moving it. */
export class AddCommentDto {
  @ApiProperty({ description: 'ข้อความ' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(4000)
  body!: string;
}

/**
 * H2.2 — closing a request may carry a note, and does not have to.
 *
 * Optional where an approval's is mandatory: closing is the requester saying
 * "this is what I asked for", and demanding a sentence for that would train
 * people to type a full stop.
 */
export class CloseRequestDto {
  @ApiPropertyOptional({ maxLength: 2000 })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  note?: string;
}

export class ReopenRequestDto {
  @ApiProperty({ maxLength: 2000, example: 'ยังไม่ได้ส่งไฟล์ฉบับสุดท้าย' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(2000)
  reason!: string;
}

export class ReturnRequestDto {
  /**
   * REQ-04: from the type's `returnReasonCodes`.
   *
   * A standard code is what makes "why do requests bounce?" answerable — free
   * text alone cannot be counted. Required only when the type declares a list;
   * a type without one is returned on `note` alone.
   */
  @ApiPropertyOptional({
    example: 'DOC_INCOMPLETE',
    description:
      'บังคับเมื่อประเภทคำขอตั้ง `return_reason_codes` ไว้ · ถ้าไม่มีรายการ ไม่ต้องส่ง แต่ต้องมี `note`',
  })
  @IsOptional()
  @IsString()
  reason_code?: string;

  @ApiPropertyOptional({
    maxLength: 2000,
    description: 'บังคับเมื่อประเภทคำขอไม่มี `return_reason_codes`',
  })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  note?: string;
}

export const SUB_REQUEST_CHOICES = ['cancel', 'keep'] as const;
export type SubRequestChoice = (typeof SUB_REQUEST_CHOICES)[number];

export class CancelRequestDto {
  @ApiProperty({ maxLength: 2000 })
  @IsString()
  @IsNotEmpty()
  @MaxLength(2000)
  reason!: string;

  /** What becomes of everything still open under it (24 ธ.ค. 2569). */
  @ApiPropertyOptional({
    enum: SUB_REQUEST_CHOICES,
    description:
      'คำขอย่อยที่ยังไม่จบ ทุกชั้น: `cancel` = ยกเลิกด้วย · `keep` = ให้ทำต่อ · ' +
      'บังคับเมื่อมีคำขอย่อยที่ยกเลิกได้ ไม่ส่งจะได้ `409 REQ_SUB_CHOICE_REQUIRED`',
  })
  @IsOptional()
  @IsIn([...SUB_REQUEST_CHOICES])
  sub_requests?: SubRequestChoice;
}

/** §7.1 amendment: what external factor the work is waiting on. */
export class HoldRequestDto {
  @ApiProperty({ maxLength: 2000, example: 'รอใบเสนอราคาจาก vendor' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(2000)
  reason!: string;

  /** When somebody looks at it again (28 ธ.ค. 2569) — parked work without a date was forgotten. */
  @ApiProperty({
    format: 'date',
    example: '2027-01-15',
    description:
      'วันที่จะติดตาม (`YYYY-MM-DD`) วันนี้หรือหลังจากนี้ตามเวลาไทย · บังคับ',
  })
  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, {
    message: 'follow_up_date ต้องเป็นวันที่รูปแบบ YYYY-MM-DD',
  })
  follow_up_date!: string;
}

/** Why the person handed work mid-way does not take it (28 ธ.ค. 2569). */
export class DeclineRequestDto {
  @ApiProperty({ maxLength: 2000, example: 'ลาถึงสิ้นเดือน' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(2000)
  reason!: string;
}

export class ResumeRequestDto {
  @ApiPropertyOptional({ maxLength: 2000 })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  note?: string;
}

/**
 * Extends `PageQueryDto` rather than being intersected with it at the call
 * site.
 *
 * `@Query() q: PageQueryDto & ListRequestsQueryDto` looks equivalent but is
 * not: an intersection erases to `Object` in the emitted metadata, so the
 * ValidationPipe has no class to transform against and `page_size` arrives as
 * the string `"3"` — which Prisma then rejects. Inheritance keeps a real class
 * at runtime.
 */
export class ListRequestsQueryDto extends PageQueryDto {
  /**
   * Which slice of what the caller may see.
   *
   * The four tabs of "งานค้างของฉัน":
   * `involved` ทั้งหมด · `created` สร้าง · `incoming` รับเรื่อง ·
   * `approver` อนุมัติ. Plus `led` — the separate "งานทั้งหมด" screen — and
   * `awaiting`, the count printed as a badge on the อนุมัติ tab: the subset
   * that is genuinely waiting on this person right now.
   *
   * Every one of them **narrows**. What the caller may see at all is decided
   * once, by `visibleRequestsWhere`, and a view can only take a subset of it —
   * so no view can become a way round the visibility rule.
   *
   * Each narrows by **access only** (4 ก.ย. 2569): which requests are mine to
   * act on, never what state they happen to be in. The `status` field below is
   * how a caller filters by state, and it is the only thing that should.
   *
   * `involved` is not the same as no view: the default also covers the groups
   * the caller leads, and a head's personal queue should not swell with every
   * ticket in their department. `led` is the opposite end — it narrows by
   * nothing, because "งานทั้งหมด" is precisely everything the caller may open.
   */
  @ApiPropertyOptional({
    enum: [
      'involved',
      'created',
      'incoming',
      'approver',
      'awaiting',
      'led',
      'team_pool',
    ],
  })
  @IsOptional()
  @IsIn([
    'involved',
    'created',
    'incoming',
    'approver',
    'awaiting',
    'led',
    'team_pool',
  ])
  view?:
    | 'involved'
    | 'created'
    | 'incoming'
    | 'approver'
    | 'awaiting'
    | 'led'
    /** 17 ธ.ค. 2569 — waiting in the queue of a team I am in or lead. */
    | 'team_pool';

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  status?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  type_code?: string;

  /** CD-67 — เฉพาะเคสระดับนี้. */
  @ApiPropertyOptional({ enum: RequestSeverity })
  @IsOptional()
  @IsEnum(RequestSeverity)
  severity?: RequestSeverity;

  /** REQ-06 / C360 — คำขอที่อ้างเอนทิตีต้นทาง เช่น ref_type=customer. */
  @IsOptional()
  @IsString()
  ref_type?: string;

  @IsOptional()
  @IsString()
  ref_id?: string;

  /** ค้นหา เลขที่ / ลูกค้า / ดีล — the search box on หน้าที่ 2. */
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  q?: string;

  /*
    Declared as a boolean and coerced, rather than compared against the string
    `'true'` at the point of use. A query string carries `?overdue=true`, an
    external caller sends JSON `true`, and the filter is the same filter — one
    representation reaching `scopedWhere` is what stops it being read correctly
    for one caller and silently ignored for the other.
  */
  @ApiPropertyOptional({ type: Boolean, description: 'เฉพาะเกินกำหนด' })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true')
  @IsBoolean()
  overdue?: boolean;

  /**
   * Only work somebody still has to finish — `OPEN_STATUSES`.
   *
   * A second state filter beside `status`, not a replacement: `status` answers
   * "show me exactly this one", this answers "show me the ones that are not
   * over". Expressing the second with the first would mean eight requests.
   *
   * **This must never move into a `view`.** A tab narrowing by status as well
   * as by access is the defect of 4 ก.ย. 2569 — a receiver whose tickets had
   * all been closed read `รับเรื่อง · 0` as data loss, with nothing on screen
   * to say a filter was in play. Kept as a filter the caller sets and can see,
   * so the screen can always say what it is hiding.
   */
  @ApiPropertyOptional({ type: Boolean, description: 'เฉพาะงานที่ยังไม่จบ' })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true')
  @IsBoolean()
  open?: boolean;
}

/**
 * REQ-03 — the text part of the multipart upload. The file itself arrives as
 * the `file` part; its name, type and size are read from it, never trusted
 * from the client.
 */
export class UploadAttachmentDto {
  @ApiPropertyOptional({
    example: 'quotation',
    description: "A code from the type's requiredDocs; omit for an extra file.",
  })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  doc_code?: string;
}

/** One entry of `requiredDocs` / `returnReasonCodes` (REQ-03, REQ-04). */
export class CodedLabelDto {
  @ApiProperty({ example: 'QUOTE_DRAFT' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(64)
  code!: string;

  @ApiProperty({ example: 'ใบเสนอราคาฉบับร่าง' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  name!: string;
}

/** One entry of `requiredDocs`; `required` omitted means required (REQ-03). */
export class RequiredDocDto extends CodedLabelDto {
  @ApiPropertyOptional({ example: true, default: true })
  @IsOptional()
  @IsBoolean()
  required?: boolean;
}

/** One entry of `subRequestTypes`: a child type raised under the request. */
export class SubRequestTypeDto {
  @ApiProperty({ example: 'IT_ACCOUNT' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(32)
  code!: string;

  @ApiProperty({ example: true })
  @IsBoolean()
  required!: boolean;
}

/**
 * REQ-01 — a request type, authored from screen A2.
 *
 * The whole point of this endpoint is that adding the 3rd..30th type needs no
 * migration and no deploy, so the form itself arrives as a JSON Schema rather
 * than as columns.
 */
export class CreateRequestTypeDto {
  @ApiProperty({ example: 'NDA' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(32)
  // `-` because the catalog's codes carry it (BS-01, HR-01); only this DTO refused it.
  @Matches(/^[A-Z0-9_-]+$/, {
    message: 'code ต้องเป็นตัวพิมพ์ใหญ่ ตัวเลข ขีดล่าง หรือขีด (-) เท่านั้น',
  })
  code!: string;

  @ApiProperty({ example: 'ขอจัดทำ NDA' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  name!: string;

  /** What the type is for, shown to whoever picks or opens it. Plain text. */
  @ApiPropertyOptional({ nullable: true, maxLength: 500 })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  description?: string | null;

  @ApiPropertyOptional({ description: 'Team that receives this type.' })
  @IsOptional()
  @IsString()
  receiver_org_unit_id?: string;

  /** When set, every request of this type goes to this person; the requester cannot pick. */
  @ApiPropertyOptional({
    description: 'Fixed receiver (user id) for this type.',
  })
  @IsOptional()
  @IsString()
  receiver_user_id?: string;

  @ApiProperty({ description: "JSON Schema for the requester's form." })
  @IsObject()
  form_schema!: Record<string, unknown>;

  /** Omit for a type where the receiver only accepts and completes. */
  @ApiPropertyOptional({
    type: Object,
    description: "JSON Schema for the receiver's form, filled in at complete.",
  })
  @IsOptional()
  @IsObject()
  receiver_form_schema?: Record<string, unknown>;

  /**
   * Groups allowed to raise this type, each covering its whole subtree.
   * An empty array — the default — means every group may.
   */
  @ApiPropertyOptional({ isArray: true })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  eligible_org_unit_ids?: string[];

  @ApiPropertyOptional({ type: [RequiredDocDto] })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => RequiredDocDto)
  required_docs?: RequiredDocDto[];

  @ApiPropertyOptional({ type: [CodedLabelDto] })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => CodedLabelDto)
  return_reason_codes?: CodedLabelDto[];

  @ApiPropertyOptional({ type: [SubRequestTypeDto] })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => SubRequestTypeDto)
  sub_request_types?: SubRequestTypeDto[];

  @ApiPropertyOptional({ description: 'How APV-02 derives the chain.' })
  @IsOptional()
  @IsObject()
  approval_policy?: Record<string, unknown>;

  @ApiPropertyOptional({ example: 24 })
  @IsOptional()
  @IsInt()
  @Min(1)
  sla_hours?: number;

  /** `H24X7` (elapsed) · `H8X7` (office hours daily) · `H8X5` (working days, default since 28 ธ.ค. 2569). */
  @ApiPropertyOptional({ enum: SlaCoverage, example: SlaCoverage.H8X5 })
  @IsOptional()
  @IsEnum(SlaCoverage)
  sla_coverage?: SlaCoverage;

  /** `SUBMIT` counts from ยื่น (default since 28 ธ.ค. 2569) · `RECEIVE` from the first รับ/มอบหมาย. */
  @ApiPropertyOptional({ enum: SlaStart, example: SlaStart.SUBMIT })
  @IsOptional()
  @IsEnum(SlaStart)
  sla_starts_at?: SlaStart;

  /**
   * A request sent to the team alone: `POOL` waits for a member to take it or
   * a head to transfer it; `AUTO` goes to the member with the least open work.
   */
  @ApiPropertyOptional({ enum: ReceiveMode, example: ReceiveMode.POOL })
  @IsOptional()
  @IsEnum(ReceiveMode)
  receive_mode?: ReceiveMode;

  /** Hours before the deadline the holder is warned, by the wall clock. null = the default (4). */
  @ApiPropertyOptional({ example: 8, nullable: true, minimum: 1, maximum: 168 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(168)
  sla_warn_hours?: number | null;

  @ApiPropertyOptional({
    description:
      'Companies this type is enabled for. Defaults to the active one.',
    isArray: true,
  })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  company_ids?: string[];

  @ApiPropertyOptional({
    example: false,
    description: 'A type is created inactive so it can be finished before use.',
  })
  @IsOptional()
  @IsBoolean()
  active?: boolean;

  /**
   * REQ-03: whether ยื่นคำขอ demands an `อ้างอิงดีล`.
   *
   * §16 marks the field required, but that mockup is the DSC screen and most
   * types have no deal to point at — so the rule belongs to the type, not to
   * the screen it was hard-coded on until 1 ก.ย. 2569.
   */
  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @IsBoolean()
  ref_required?: boolean;
}

/**
 * REQ-01 edit. Every field optional — A2 saves one panel at a time.
 *
 * `code` is absent on purpose: it is referenced by every request ever raised
 * of this type, so renaming it would orphan history.
 */
export class UpdateRequestTypeDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  name?: string;

  /** Absent leaves it alone; null or blank clears it. */
  @ApiPropertyOptional({ nullable: true, maxLength: 500 })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  description?: string | null;

  /**
   * `null` clears the type's ทีมผู้รับ — a type may legitimately have none.
   *
   * `@IsOptional()` skips null as well as undefined, so the two are distinct
   * here: absent leaves the current value alone, null removes it.
   */
  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @IsString()
  receiver_org_unit_id?: string | null;

  /** `null` clears the fixed receiver so the requester picks again; absent leaves it alone. */
  @ApiPropertyOptional({ type: String, nullable: true })
  @IsOptional()
  @IsString()
  receiver_user_id?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsObject()
  form_schema?: Record<string, unknown>;

  /** `null` removes the receiver's form; absent leaves it alone. */
  @ApiPropertyOptional({ type: Object, nullable: true })
  @IsOptional()
  @IsObject()
  receiver_form_schema?: Record<string, unknown> | null;

  /** Replaces the whole list. `[]` opens the type to every group again. */
  @ApiPropertyOptional({ isArray: true })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  eligible_org_unit_ids?: string[];

  @ApiPropertyOptional({ type: [RequiredDocDto] })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => RequiredDocDto)
  required_docs?: RequiredDocDto[];

  @ApiPropertyOptional({ type: [CodedLabelDto] })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => CodedLabelDto)
  return_reason_codes?: CodedLabelDto[];

  @ApiPropertyOptional({ type: [SubRequestTypeDto] })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => SubRequestTypeDto)
  sub_request_types?: SubRequestTypeDto[];

  @ApiPropertyOptional()
  @IsOptional()
  @IsObject()
  approval_policy?: Record<string, unknown>;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(1)
  sla_hours?: number;

  /** `H24X7` (elapsed) · `H8X7` (office hours daily) · `H8X5` (working days). */
  @ApiPropertyOptional({ enum: SlaCoverage, example: SlaCoverage.H8X5 })
  @IsOptional()
  @IsEnum(SlaCoverage)
  sla_coverage?: SlaCoverage;

  /** `SUBMIT` counts from ยื่น · `RECEIVE` from the first รับ/มอบหมาย. */
  @ApiPropertyOptional({ enum: SlaStart, example: SlaStart.SUBMIT })
  @IsOptional()
  @IsEnum(SlaStart)
  sla_starts_at?: SlaStart;

  /**
   * A request sent to the team alone: `POOL` waits for a member to take it or
   * a head to transfer it; `AUTO` goes to the member with the least open work.
   */
  @ApiPropertyOptional({ enum: ReceiveMode, example: ReceiveMode.POOL })
  @IsOptional()
  @IsEnum(ReceiveMode)
  receive_mode?: ReceiveMode;

  /** Hours before the deadline the holder is warned, by the wall clock. null = the default (4). */
  @ApiPropertyOptional({ example: 8, nullable: true, minimum: 1, maximum: 168 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(168)
  sla_warn_hours?: number | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  active?: boolean;

  /**
   * REQ-03: whether ยื่นคำขอ demands an `อ้างอิงดีล`.
   *
   * §16 marks the field required, but that mockup is the DSC screen and most
   * types have no deal to point at — so the rule belongs to the type, not to
   * the screen it was hard-coded on until 1 ก.ย. 2569.
   */
  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @IsBoolean()
  ref_required?: boolean;

  /**
   * CD-67 — in the active company: targets make the type a case (severity
   * required at submit, both clocks from the level); `null` stops it being
   * one; absent leaves it alone.
   * `{ critical: { responseHours, resolutionHours }, high, medium, low }`
   */
  @ApiPropertyOptional({ type: Object, nullable: true })
  @IsOptional()
  @IsObject()
  severity_targets?: Record<string, unknown> | null;
}

/**
 * REQ-10 / AUTH-06 — a request raised by another system.
 *
 * Create **and submit** in one call: an integration has no screen to come back
 * to, so a draft left behind by a partial call would sit unrouted forever.
 *
 * `requester_user_id` names the *person* the request belongs to. Left out, the
 * requester is the calling key's "system (<key name>)" account — it has no
 * place in the chart, so a type whose ladder needs a supervisor answers
 * `ORG_SUPERVISOR_MISSING`, the same as for a person without one.
 */
export class CreateIntegrationRequestDto {
  @ApiProperty({ example: 'DSC' })
  @IsString()
  @IsNotEmpty()
  type_code!: string;

  @ApiPropertyOptional({
    description:
      'The person this request belongs to. Omit to file it as "system (<API key name>)".',
  })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  requester_user_id?: string;

  @ApiProperty({ description: 'Company the request is raised in.' })
  @IsString()
  @IsNotEmpty()
  company_id!: string;

  @ApiPropertyOptional({ type: Object })
  @IsOptional()
  @IsObject()
  form_data?: Record<string, unknown>;

  /**
   * วันที่ต้องการ. `form_data.needed_by_date` / `form_data.needed_by` are still read
   * when this is left out, and never stored there; null clears it.
   */
  @ApiPropertyOptional({
    type: String,
    format: 'date',
    nullable: true,
    example: '2027-01-15',
    description:
      'วันที่ต้องการ `YYYY-MM-DD` · null = ไม่ระบุ · หากกรอก จะนับ SLA ตามวันที่ต้องการ (ยกเว้น FI05, FI06 และเคส) · FI05 ต้องมีก่อนยื่น · ยื่นด้วยวันที่ผ่านไปแล้วไม่ได้',
  })
  @IsOptional()
  @Matches(NEEDED_BY_PATTERN, { message: NEEDED_BY_MESSAGE })
  needed_by_date?: string | null;

  /** CD-67 — ระดับความรุนแรง เมื่อประเภทนี้เป็นเคส (เช่นข้อร้องเรียนจากเว็บฟอร์ม). */
  @ApiPropertyOptional({ enum: RequestSeverity })
  @IsOptional()
  @IsEnum(RequestSeverity)
  severity?: RequestSeverity;

  @ApiPropertyOptional({ example: 'opportunity' })
  @IsOptional()
  @IsString()
  ref_type?: string;

  @ApiPropertyOptional({ example: 'D-501' })
  @IsOptional()
  @IsString()
  ref_id?: string;
}

export class FlowConditionDto {
  @ApiProperty({ example: 'amount' })
  @IsString()
  @IsNotEmpty()
  field!: string;

  @ApiProperty({ enum: ['gt', 'gte', 'lt', 'lte', 'eq', 'neq', 'in'] })
  @IsIn(['gt', 'gte', 'lt', 'lte', 'eq', 'neq', 'in'])
  op!: 'gt' | 'gte' | 'lt' | 'lte' | 'eq' | 'neq' | 'in';

  @ApiProperty({ example: 1000000 })
  @IsDefined()
  value!: unknown;
}

export class FlowAssigneeRuleDto {
  @ApiProperty({ enum: ['keep', 'requester', 'user'] })
  @IsIn(['keep', 'requester', 'user'])
  type!: 'keep' | 'requester' | 'user';

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  user_id?: string;
}

/** One step of a flow, in the order the admin arranged them. */
/** v2: who a `submitted` or `in_progress` step lands with. */
export class FlowReceiverRuleDto {
  @ApiProperty({ enum: ['keep', 'receiver', 'user', 'step'] })
  @IsIn(['keep', 'receiver', 'user', 'step'])
  type!: 'keep' | 'receiver' | 'user' | 'step';

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  user_id?: string;

  /** `step`: whoever last held that step. */
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  step_code?: string;
}

export class FlowStepDto {
  @ApiProperty({ example: 'INSTALL' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(32)
  code!: string;

  @ApiProperty({ example: 'ติดตั้ง' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  name!: string;

  @ApiPropertyOptional({ type: Object })
  @IsOptional()
  @IsObject()
  form_schema?: Record<string, unknown>;

  @ApiPropertyOptional({ type: [SubRequestTypeDto] })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => SubRequestTypeDto)
  sub_request_types?: SubRequestTypeDto[];

  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @IsBoolean()
  requires_approval?: boolean;

  @ApiPropertyOptional({ type: FlowAssigneeRuleDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => FlowAssigneeRuleDto)
  assignee_rule?: FlowAssigneeRuleDto;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(1)
  sla_hours?: number;

  /** v2: the status this step sits under; its holder follows from it. */
  @ApiPropertyOptional({ enum: SCOPE_STATUSES })
  @IsOptional()
  @IsIn(SCOPE_STATUSES)
  scope_status?: ScopeStatus;

  @ApiPropertyOptional({ type: FlowReceiverRuleDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => FlowReceiverRuleDto)
  receiver_rule?: FlowReceiverRuleDto;

  /** v2 approval step: where "send back" goes. */
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  return_to_step?: string;

  /** v2 approval step: its approvers, level by level. */
  @ApiPropertyOptional({ type: [MatrixLevelDto] })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => MatrixLevelDto)
  approval_levels?: MatrixLevelDto[];

  /** v2 requester step: documents that must be attached before leaving it. */
  @ApiPropertyOptional({ type: [RequiredDocDto] })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => RequiredDocDto)
  required_docs?: RequiredDocDto[];
}

/** A way out of a step; forward exits are tried in array order. */
export class FlowTransitionDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  from_step!: string;

  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  to_step!: string;

  @ApiPropertyOptional({ type: FlowConditionDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => FlowConditionDto)
  condition?: FlowConditionDto;

  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @IsBoolean()
  backward?: boolean;
}

/** Publishes the next version of a type's flow; the last one is never edited. */
export class PublishFlowDto {
  @ApiPropertyOptional({
    description: 'A1 passes it; A2 uses the active company.',
  })
  @IsOptional()
  @IsString()
  company_id?: string;

  /** 2 = steps cover the whole path under status scopes; 1 = steps inside in_progress. */
  @ApiPropertyOptional({ enum: [1, 2], default: 1 })
  @IsOptional()
  @IsIn([1, 2])
  schema_version?: 1 | 2;

  @ApiProperty({ type: [FlowStepDto] })
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => FlowStepDto)
  steps!: FlowStepDto[];

  @ApiProperty({ type: [FlowTransitionDto] })
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => FlowTransitionDto)
  transitions!: FlowTransitionDto[];
}
