import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  StreamableFile,
  UploadedFiles,
  UseInterceptors,
} from '@nestjs/common';
import { FilesInterceptor } from '@nestjs/platform-express';
import {
  ApiBearerAuth,
  ApiBody,
  ApiConsumes,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import {
  CurrentPrincipal,
  Permissions,
  type Principal,
} from '@request-management/share';
import { MAX_FILE_BYTES, MAX_FILES_PER_UPLOAD } from './attachment-rules';
import { CallLogAttachmentsService } from './call-log-attachments.service';
import { CallLogReader } from './call-log-reader.service';
import {
  CallLogCommentDto,
  CancelCallLogDto,
  CloseCallLogDto,
  RecordCallLogDto,
  FollowedUpDto,
  ListCallLogsQueryDto,
  SetFollowUpDto,
  UpdateCallLogDto,
} from './call-logs.dto';
import { CallLogsService } from './call-logs.service';

/** เห็นใบไหนอยู่ที่ `coordination-rules.ts` · แก้และเปลี่ยนสถานะได้เฉพาะผู้บันทึก. */
@ApiTags('call-logs')
@ApiBearerAuth()
@Controller('call-logs')
export class CallLogsController {
  constructor(
    private readonly callLogs: CallLogsService,
    private readonly reader: CallLogReader,
    private readonly files: CallLogAttachmentsService,
  ) {}

  @Get()
  @Permissions('calllog.read')
  @ApiOperation({ summary: 'รายการ Call log พร้อมจำนวนของแต่ละแท็บ' })
  list(
    @Query() query: ListCallLogsQueryDto,
    @CurrentPrincipal() actor: Principal,
  ) {
    return this.callLogs.list(actor, query);
  }

  @Post()
  @Permissions('calllog.manage')
  @ApiOperation({ summary: 'บันทึก Call log แล้วปิดหรือเก็บไว้ติดตาม' })
  create(@Body() dto: RecordCallLogDto, @CurrentPrincipal() actor: Principal) {
    return this.callLogs.create(actor, dto);
  }

  @Get(':id')
  @Permissions('calllog.read')
  @ApiOperation({ summary: 'รายละเอียด ความเห็น ไฟล์ และไทม์ไลน์' })
  detail(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentPrincipal() actor: Principal,
  ) {
    return this.reader.detail(actor, id);
  }

  @Patch(':id')
  @Permissions('calllog.manage')
  @ApiOperation({ summary: 'แก้ทุกช่อง หลังปิดต้องใส่เหตุผล' })
  update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateCallLogDto,
    @CurrentPrincipal() actor: Principal,
  ) {
    return this.callLogs.update(actor, id, dto);
  }

  @Post(':id/close')
  @Permissions('calllog.manage')
  @ApiOperation({ summary: 'ปิดพร้อมผลลัพธ์' })
  close(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CloseCallLogDto,
    @CurrentPrincipal() actor: Principal,
  ) {
    return this.callLogs.close(actor, id, dto);
  }

  @Post(':id/cancel')
  @Permissions('calllog.manage')
  @ApiOperation({ summary: 'ยกเลิกใบที่บันทึกผิด พร้อมเหตุผล' })
  cancel(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CancelCallLogDto,
    @CurrentPrincipal() actor: Principal,
  ) {
    return this.callLogs.cancel(actor, id, dto);
  }

  @Post(':id/follow-up')
  @Permissions('calllog.manage')
  @ApiOperation({ summary: 'ตั้งหรือเลื่อนวันติดตาม' })
  setFollowUp(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: SetFollowUpDto,
    @CurrentPrincipal() actor: Principal,
  ) {
    return this.callLogs.setFollowUp(actor, id, dto);
  }

  @Post(':id/followed-up')
  @Permissions('calllog.manage')
  @ApiOperation({ summary: 'ติดตามแล้วหลังปิด พร้อมผลการติดตาม' })
  followedUp(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: FollowedUpDto,
    @CurrentPrincipal() actor: Principal,
  ) {
    return this.callLogs.followedUp(actor, id, dto);
  }

  @Post(':id/comments')
  @Permissions('calllog.read')
  @ApiOperation({ summary: 'ใส่ความเห็น ทุกคนที่เห็นใบใส่ได้' })
  comment(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CallLogCommentDto,
    @CurrentPrincipal() actor: Principal,
  ) {
    return this.callLogs.comment(actor, id, dto.body);
  }

  @Post(':id/attachments')
  @Permissions('calllog.manage')
  @ApiOperation({
    summary: 'แนบไฟล์ ครั้งละไม่เกิน 10 ไฟล์ ไฟล์ละไม่เกิน 25 MB',
  })
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      required: ['files'],
      properties: {
        files: { type: 'array', items: { type: 'string', format: 'binary' } },
      },
    },
  })
  @UseInterceptors(
    FilesInterceptor('files', MAX_FILES_PER_UPLOAD, {
      limits: { fileSize: MAX_FILE_BYTES },
      defParamCharset: 'utf8',
    }),
  )
  attach(
    @Param('id', ParseUUIDPipe) id: string,
    @UploadedFiles() files: Express.Multer.File[] | undefined,
    @CurrentPrincipal() actor: Principal,
  ) {
    return this.files.add(actor, id, files ?? []);
  }

  @Get(':id/attachments/:fileId')
  @Permissions('calllog.read')
  @ApiOperation({ summary: 'ดาวน์โหลดไฟล์' })
  async download(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('fileId', ParseUUIDPipe) fileId: string,
    @CurrentPrincipal() actor: Principal,
  ): Promise<StreamableFile> {
    const { file, stream } = await this.files.download(actor, id, fileId);
    return new StreamableFile(stream, {
      type: file.mimeType,
      length: file.sizeBytes,
      disposition: `attachment; filename*=UTF-8''${encodeURIComponent(file.fileName)}`,
    });
  }

  @Delete(':id/attachments/:fileId')
  @Permissions('calllog.manage')
  @ApiOperation({ summary: 'ลบไฟล์ของตัวเองก่อนปิด' })
  removeFile(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('fileId', ParseUUIDPipe) fileId: string,
    @CurrentPrincipal() actor: Principal,
  ) {
    return this.files.remove(actor, id, fileId);
  }
}
