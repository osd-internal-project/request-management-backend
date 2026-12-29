import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  CurrentPrincipal,
  Permissions,
  type Principal,
} from '@request-management/share';
import {
  CreateJobTypeDto,
  CreateOptionDto,
  CreateSymptomDto,
  CreateWorkTypeDto,
  ListOptionsQueryDto,
  ReplaceTeamMembersDto,
  UpdateJobTypeDto,
  UpdateOptionDto,
  UpdateSymptomDto,
  UpdateWorkTypeDto,
} from './coordination-settings.dto';
import { CoordinationSettingsService } from './coordination-settings.service';
import { TicketTeamsService } from './ticket-teams.service';

/** หน้าตั้งค่าการประสานงาน 11 รายการ — ไม่มีการลบ ปิดใช้แทน. */
@ApiTags('coordination-settings')
@ApiBearerAuth()
@Controller('admin/coordination')
export class CoordinationSettingsController {
  constructor(
    private readonly settings: CoordinationSettingsService,
    private readonly teams: TicketTeamsService,
  ) {}

  @Get('options')
  @Permissions('admin.coordination.manage')
  @ApiOperation({ summary: 'ตัวเลือกหนึ่งชุด รวมที่ปิดใช้' })
  listOptions(
    @Query() query: ListOptionsQueryDto,
    @CurrentPrincipal() actor: Principal,
  ) {
    return this.settings.listOptions(actor, query.kind);
  }

  @Post('options')
  @Permissions('admin.coordination.manage')
  @ApiOperation({ summary: 'เพิ่มตัวเลือก' })
  createOption(
    @Body() dto: CreateOptionDto,
    @CurrentPrincipal() actor: Principal,
  ) {
    return this.settings.createOption(actor, dto);
  }

  @Patch('options/:id')
  @Permissions('admin.coordination.manage')
  @ApiOperation({ summary: 'แก้ชื่อ หรือปิดใช้ตัวเลือก' })
  updateOption(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateOptionDto,
    @CurrentPrincipal() actor: Principal,
  ) {
    return this.settings.updateOption(actor, id, dto);
  }

  @Get('job-types')
  @Permissions('admin.coordination.manage')
  @ApiOperation({ summary: 'Job Type และเวลา' })
  listJobTypes(@CurrentPrincipal() actor: Principal) {
    return this.settings.listJobTypes(actor);
  }

  @Post('job-types')
  @Permissions('admin.coordination.manage')
  @ApiOperation({ summary: 'เพิ่ม Job Type' })
  createJobType(
    @Body() dto: CreateJobTypeDto,
    @CurrentPrincipal() actor: Principal,
  ) {
    return this.settings.createJobType(actor, dto);
  }

  @Patch('job-types/:id')
  @Permissions('admin.coordination.manage')
  @ApiOperation({ summary: 'แก้ชื่อ เวลา หรือปิดใช้ Job Type' })
  updateJobType(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateJobTypeDto,
    @CurrentPrincipal() actor: Principal,
  ) {
    return this.settings.updateJobType(actor, id, dto);
  }

  @Get('work-types')
  @Permissions('admin.coordination.manage')
  @ApiOperation({ summary: 'สินค้า/บริการ ทุกชั้น (ชั้น 1–2 คือหมวด)' })
  listWorkTypes(@CurrentPrincipal() actor: Principal) {
    return this.settings.listWorkTypes(actor);
  }

  @Post('work-types')
  @Permissions('admin.coordination.manage')
  @ApiOperation({ summary: 'เพิ่มสินค้า/บริการในหมวดที่มีอยู่' })
  createWorkType(
    @Body() dto: CreateWorkTypeDto,
    @CurrentPrincipal() actor: Principal,
  ) {
    return this.settings.createWorkType(actor, dto);
  }

  @Patch('work-types/:id')
  @Permissions('admin.coordination.manage')
  @ApiOperation({ summary: 'แก้ชื่อ หมวด รหัส SAP หรือปิดใช้สินค้า/บริการ' })
  updateWorkType(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateWorkTypeDto,
    @CurrentPrincipal() actor: Principal,
  ) {
    return this.settings.updateWorkType(actor, id, dto);
  }

  @Get('symptoms')
  @Permissions('admin.coordination.manage')
  @ApiOperation({ summary: 'อาการ/งานย่อย รวมสินค้าที่เวลาเท่ากันเป็นกลุ่ม' })
  listSymptoms(@CurrentPrincipal() actor: Principal) {
    return this.settings.listSymptoms(actor);
  }

  @Post('symptoms')
  @Permissions('admin.coordination.manage')
  @ApiOperation({ summary: 'เพิ่มอาการ/งานย่อยให้สินค้า' })
  createSymptom(
    @Body() dto: CreateSymptomDto,
    @CurrentPrincipal() actor: Principal,
  ) {
    return this.settings.createSymptom(actor, dto);
  }

  @Patch('symptoms')
  @Permissions('admin.coordination.manage')
  @ApiOperation({ summary: 'แก้ชื่อ เวลา หรือปิดใช้อาการทั้งกลุ่ม' })
  updateSymptom(
    @Body() dto: UpdateSymptomDto,
    @CurrentPrincipal() actor: Principal,
  ) {
    return this.settings.updateSymptom(actor, dto);
  }

  @Get('teams')
  @Permissions('admin.coordination.manage')
  @ApiOperation({ summary: 'ทีมในผังองค์กร พร้อมสมาชิกประจำและสมาชิกเพิ่ม' })
  listTeams(@CurrentPrincipal() actor: Principal) {
    return this.teams.list(actor);
  }

  @Put('teams/:orgUnitId/members')
  @Permissions('admin.coordination.manage')
  @ApiOperation({ summary: 'ตั้งสมาชิกเพิ่มของทีม ใช้กับ Ticket เท่านั้น' })
  replaceTeamMembers(
    @Param('orgUnitId', ParseUUIDPipe) orgUnitId: string,
    @Body() dto: ReplaceTeamMembersDto,
    @CurrentPrincipal() actor: Principal,
  ) {
    return this.teams.replaceMembers(actor, orgUnitId, dto.user_ids);
  }
}
