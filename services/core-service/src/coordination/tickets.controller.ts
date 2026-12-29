import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  StreamableFile,
  UploadedFiles,
  UseInterceptors,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiBody,
  ApiConsumes,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import {
  AnyPermission,
  CurrentPrincipal,
  Permissions,
  type Principal,
} from '@request-management/share';
import { CoordinationExportService } from './coordination-export.service';
import { attachmentFile, csvFile, uploadedFiles } from './http-files';
import { TicketAttachmentsService } from './ticket-attachments.service';
import { TicketReader } from './ticket-reader.service';
import { TicketWorkLogsService } from './ticket-work-logs.service';
import {
  AssignTicketDto,
  AttachTicketFilesDto,
  CancelTicketDto,
  CompleteTicketDto,
  CreateTicketDto,
  FILE_PURPOSES,
  HoldTicketDto,
  ListTicketsQueryDto,
  TicketCommentDto,
  TicketDuePreviewDto,
  TicketReasonDto,
  TicketReportDto,
  TicketWorkLogDto,
  UpdateTicketDto,
} from './tickets.dto';
import { TicketsService } from './tickets.service';

/**
 * เห็นใบไหนอยู่ที่ `coordination-rules.ts` ใครกดอะไรได้จากสถานะไหนอยู่ที่ `ticket-rules.ts`.
 * สิทธิ์ของเส้นทางเป็นด่านแรก service ตรวจบทบาทบนใบนั้นอีกครั้ง.
 */
@ApiTags('tickets')
@ApiBearerAuth()
@Controller('tickets')
export class TicketsController {
  constructor(
    private readonly tickets: TicketsService,
    private readonly reader: TicketReader,
    private readonly files: TicketAttachmentsService,
    private readonly workLogs: TicketWorkLogsService,
    private readonly exports: CoordinationExportService,
  ) {}

  @Get()
  @Permissions('ticket.read')
  @ApiOperation({ summary: 'รายการ Ticket พร้อมจำนวนของแต่ละแท็บ' })
  list(
    @Query() query: ListTicketsQueryDto,
    @CurrentPrincipal() actor: Principal,
  ) {
    return this.tickets.list(actor, query);
  }

  @Post()
  @Permissions('ticket.create')
  @ApiOperation({ summary: 'เปิด Ticket โดยไม่ผ่าน Call log' })
  create(@Body() dto: CreateTicketDto, @CurrentPrincipal() actor: Principal) {
    return this.tickets.create(actor, dto);
  }

  @Get('export')
  @Permissions('ticket.read', 'coordination.export')
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: 'CSV ตามแท็บและตัวกรองเดียวกับรายการ' })
  async export(
    @Query() query: ListTicketsQueryDto,
    @CurrentPrincipal() actor: Principal,
  ): Promise<StreamableFile> {
    return csvFile(await this.exports.ticketsCsv(actor, query));
  }

  @Get('due-preview')
  @Permissions('ticket.create')
  @ApiOperation({ summary: 'วันครบกำหนดของงานที่กำลังเลือก ก่อนบันทึก' })
  async duePreview(
    @Query() query: TicketDuePreviewDto,
    @CurrentPrincipal() actor: Principal,
  ) {
    return { sla: await this.tickets.duePreview(actor, query) };
  }

  @Get(':id')
  @Permissions('ticket.read')
  @ApiOperation({ summary: 'รายละเอียด และทุกอย่างที่ผู้ดูทำได้ตอนนี้' })
  detail(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentPrincipal() actor: Principal,
  ) {
    return this.reader.detail(actor, id);
  }

  @Patch(':id')
  @Permissions('ticket.create')
  @ApiOperation({ summary: 'ผู้เปิดแก้ส่วน "งาน"' })
  update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateTicketDto,
    @CurrentPrincipal() actor: Principal,
  ) {
    return this.tickets.update(actor, id, dto);
  }

  @Post(':id/receive')
  @Permissions('ticket.work')
  @ApiOperation({ summary: 'รับงาน' })
  receive(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentPrincipal() actor: Principal,
  ) {
    return this.tickets.receive(actor, id);
  }

  @Post(':id/hold')
  @Permissions('ticket.work')
  @ApiOperation({ summary: 'พักงาน นาฬิกาหยุด' })
  hold(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: HoldTicketDto,
    @CurrentPrincipal() actor: Principal,
  ) {
    return this.tickets.hold(actor, id, dto);
  }

  @Post(':id/resume')
  @Permissions('ticket.work')
  @ApiOperation({ summary: 'กลับมาทำ' })
  resume(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentPrincipal() actor: Principal,
  ) {
    return this.tickets.resume(actor, id);
  }

  @Patch(':id/report')
  @Permissions('ticket.work')
  @ApiOperation({ summary: 'ผู้รับบันทึกผลการทำงานไว้ก่อน' })
  report(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: TicketReportDto,
    @CurrentPrincipal() actor: Principal,
  ) {
    return this.tickets.report(actor, id, dto);
  }

  @Post(':id/finish')
  @Permissions('ticket.work')
  @ApiOperation({ summary: 'ทำเสร็จ พร้อมผลการทำงาน ต้องมีชั่วโมงทำงาน' })
  finish(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: TicketReportDto,
    @CurrentPrincipal() actor: Principal,
  ) {
    return this.tickets.finish(actor, id, dto);
  }

  @Post(':id/complete')
  @AnyPermission('ticket.create', 'ticket.close')
  @ApiOperation({ summary: 'ปิดงาน' })
  complete(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CompleteTicketDto,
    @CurrentPrincipal() actor: Principal,
  ) {
    return this.tickets.complete(actor, id, dto);
  }

  @Post(':id/reopen')
  @AnyPermission('ticket.create', 'ticket.close')
  @ApiOperation({ summary: 'ตีกลับให้แก้ นาฬิกาเดินต่อจากเดิม' })
  reopen(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: TicketReasonDto,
    @CurrentPrincipal() actor: Principal,
  ) {
    return this.tickets.reopen(actor, id, dto);
  }

  @Post(':id/assign')
  @AnyPermission('ticket.create', 'ticket.work')
  @ApiOperation({
    summary: 'เปลี่ยนผู้รับ `ticket` เป็น null เมื่อผู้กดไม่เห็นใบนี้แล้ว',
  })
  assign(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AssignTicketDto,
    @CurrentPrincipal() actor: Principal,
  ) {
    return this.tickets.assign(actor, id, dto);
  }

  @Post(':id/return')
  @Permissions('ticket.work')
  @ApiOperation({ summary: 'ส่งกลับผู้เปิดให้แก้ข้อมูล นาฬิกาหยุด' })
  return(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: TicketReasonDto,
    @CurrentPrincipal() actor: Principal,
  ) {
    return this.tickets.return(actor, id, dto);
  }

  @Post(':id/resubmit')
  @Permissions('ticket.create')
  @ApiOperation({ summary: 'ผู้เปิดแก้แล้วส่งใหม่ ผู้รับต้องกดรับอีกครั้ง' })
  resubmit(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: TicketReasonDto,
    @CurrentPrincipal() actor: Principal,
  ) {
    return this.tickets.resubmit(actor, id, dto);
  }

  @Post(':id/cancel')
  @AnyPermission('ticket.create', 'ticket.work')
  @ApiOperation({ summary: 'ยกเลิก พร้อมเหตุผล' })
  cancel(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CancelTicketDto,
    @CurrentPrincipal() actor: Principal,
  ) {
    return this.tickets.cancel(actor, id, dto);
  }

  @Post(':id/comments')
  @Permissions('ticket.read')
  @ApiOperation({ summary: 'ใส่ความเห็น ทุกคนที่เห็นใบใส่ได้จนกว่างานจะจบ' })
  comment(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: TicketCommentDto,
    @CurrentPrincipal() actor: Principal,
  ) {
    return this.tickets.comment(actor, id, dto.body);
  }

  @Post(':id/work-logs')
  @Permissions('ticket.work')
  @ApiOperation({ summary: 'บันทึก Work Log' })
  addWorkLog(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: TicketWorkLogDto,
    @CurrentPrincipal() actor: Principal,
  ) {
    return this.workLogs.add(actor, id, dto);
  }

  @Patch(':id/work-logs/:workLogId')
  @Permissions('ticket.work')
  @ApiOperation({ summary: 'แก้ Work Log ของตัวเอง จนกว่าจะกดทำเสร็จ' })
  updateWorkLog(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('workLogId', ParseUUIDPipe) workLogId: string,
    @Body() dto: TicketWorkLogDto,
    @CurrentPrincipal() actor: Principal,
  ) {
    return this.workLogs.update(actor, id, workLogId, dto);
  }

  @Post(':id/attachments')
  @AnyPermission('ticket.create', 'ticket.work', 'ticket.close')
  @ApiOperation({
    summary: 'แนบไฟล์ ครั้งละไม่เกิน 10 ไฟล์ ไฟล์ละไม่เกิน 25 MB',
  })
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      required: ['files', 'purpose'],
      properties: {
        purpose: { type: 'string', enum: [...FILE_PURPOSES] },
        work_log_id: { type: 'string', format: 'uuid' },
        files: { type: 'array', items: { type: 'string', format: 'binary' } },
      },
    },
  })
  @UseInterceptors(uploadedFiles())
  attach(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AttachTicketFilesDto,
    @UploadedFiles() files: Express.Multer.File[] | undefined,
    @CurrentPrincipal() actor: Principal,
  ) {
    return this.files.add(actor, id, dto, files ?? []);
  }

  @Get(':id/attachments/:fileId')
  @Permissions('ticket.read')
  @ApiOperation({ summary: 'ดาวน์โหลดไฟล์' })
  async download(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('fileId', ParseUUIDPipe) fileId: string,
    @CurrentPrincipal() actor: Principal,
  ): Promise<StreamableFile> {
    const { file, stream } = await this.files.download(actor, id, fileId);
    return attachmentFile(file, stream);
  }

  @Delete(':id/attachments/:fileId')
  @AnyPermission('ticket.create', 'ticket.work', 'ticket.close')
  @ApiOperation({ summary: 'ลบไฟล์ของตัวเองก่อนงานจบ' })
  removeFile(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('fileId', ParseUUIDPipe) fileId: string,
    @CurrentPrincipal() actor: Principal,
  ) {
    return this.files.remove(actor, id, fileId);
  }
}
