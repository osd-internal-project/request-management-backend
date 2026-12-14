import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  Authenticated,
  CurrentPrincipal,
  Permissions,
} from '@request-management/share';
import type { Principal } from '@request-management/share';
import { PresalesRequestsService } from './presales-requests.service';
import {
  RequestPresalesActionDto,
  SetPresalesPhaseDto,
} from './presales-status.dto';
import { PresalesStatusService } from './presales-status.service';
import {
  CreateProjectTypeDto,
  ListProjectTypesQueryDto,
  UpdateProjectTypeDto,
} from './project-types.dto';
import { ProjectTypesService } from './project-types.service';

/** CD-297 — คำขอ Pre-Sales: ประเภทโครงการ และคำขอของดีล. */
@ApiTags('presales')
@ApiBearerAuth()
@Controller()
export class PresalesRequestsController {
  constructor(
    private readonly projectTypes: ProjectTypesService,
    private readonly requests: PresalesRequestsService,
    private readonly status: PresalesStatusService,
  ) {}

  @Get('presales/project-types')
  // Anyone raising a Pre-Sales request needs the list.
  @Authenticated()
  @ApiOperation({ summary: 'รายการประเภทโครงการของบริษัทที่ทำงานอยู่' })
  list(
    @Query() query: ListProjectTypesQueryDto,
    @CurrentPrincipal() actor: Principal,
  ) {
    return this.projectTypes.list(actor, query);
  }

  @Post('presales/project-types')
  @Permissions('admin.crm.manage')
  @ApiOperation({ summary: 'เพิ่มประเภทโครงการ' })
  create(
    @Body() dto: CreateProjectTypeDto,
    @CurrentPrincipal() actor: Principal,
  ) {
    return this.projectTypes.create(actor, dto);
  }

  @Patch('presales/project-types/:id')
  @Permissions('admin.crm.manage')
  @ApiOperation({
    summary: 'แก้ชื่อ ลำดับ หรือปิดใช้งานประเภทโครงการ (ไม่มีการลบ)',
  })
  update(
    @Param('id') id: string,
    @Body() dto: UpdateProjectTypeDto,
    @CurrentPrincipal() actor: Principal,
  ) {
    return this.projectTypes.update(actor, id, dto);
  }

  @Get('opportunities/:id/presales-requests')
  @Permissions('crm.deal.read')
  @ApiOperation({
    summary: 'คำขอ Pre-Sales ของดีล (หัวข้อ ประเภทโครงการ ความสำคัญ กำหนดส่ง)',
  })
  forDeal(@Param('id') id: string, @CurrentPrincipal() actor: Principal) {
    return this.requests.forDeal(id, actor);
  }

  @Get('presales/requests/:requestId/status')
  // The request page asks this for every request it opens; rows stay inside the company.
  @Authenticated()
  @ApiOperation({
    summary: 'CD-298 สถานะคำขอ Pre-Sales (14 ชื่อ) ด่าน ช่วงงาน และประวัติ',
  })
  statusFor(
    @Param('requestId') requestId: string,
    @CurrentPrincipal() actor: Principal,
  ) {
    return this.status.forRequest(requestId, actor);
  }

  @Patch('presales/requests/:requestId/phase')
  @Permissions('presales.solution.manage')
  @ApiOperation({
    summary: 'CD-298 วิศวกรเปลี่ยนช่วงงานภายใต้ "กำลังดำเนินการ"',
  })
  setPhase(
    @Param('requestId') requestId: string,
    @Body() dto: SetPresalesPhaseDto,
    @CurrentPrincipal() actor: Principal,
  ) {
    return this.status.setPhase(requestId, dto, actor);
  }

  @Post('presales/requests/:requestId/actions')
  // Who may press which button depends on the request (its requester, its
  // assignee) as well as on permissions — `PresalesStatusService` decides.
  @Authenticated()
  @ApiOperation({
    summary:
      'CD-298 กดปุ่มด่านของคำขอ Pre-Sales — บันทึกผู้ขอแล้วส่งให้ OSD Workflow ตัดสิน',
  })
  requestAction(
    @Param('requestId') requestId: string,
    @Body() dto: RequestPresalesActionDto,
    @CurrentPrincipal() actor: Principal,
  ) {
    return this.status.requestAction(requestId, dto, actor);
  }
}
