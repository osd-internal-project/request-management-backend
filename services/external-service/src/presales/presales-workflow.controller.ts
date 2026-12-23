import { Body, Controller, Get, Param, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentPrincipal, Permissions } from '@request-management/share';
import type { Principal } from '@request-management/share';
import {
  ApplyPresalesGateDto,
  PresalesStatusService,
} from '@request-management/core-service';
import { ActsAsCompany } from '../auth/acts-as-company.decorator';

/**
 * CD-298 — the window OSD Workflow calls to run a Pre-Sales request's gates.
 *
 * The workflow owns the process (user decision, 14 ธ.ค. 2569): it decides
 * that a request is assigned, in technical review, in approval or sent back
 * for revision, and records that here. Core does not judge the move — the
 * same contract as a Lead's stage (`lead-workflow.controller.ts`).
 *
 * Machine only: `@ActsAsCompany()` keeps people out, and
 * `integration.presales.request.gate` is never granted to a human role. The
 * person who completed the task travels as `actor_email` — recorded, never
 * authenticated. Moves that are the request's own (receive, assign, complete,
 * cancel) stay on `request/requests/{ref}/actions/{action}`.
 */
@ApiTags('presales-workflow')
@ApiBearerAuth()
@Controller('presales/requests')
@ActsAsCompany()
export class ExternalPresalesWorkflowController {
  constructor(private readonly status: PresalesStatusService) {}

  @Get(':ref/facts')
  @Permissions('integration.presales.request.gate')
  @ApiOperation({
    summary:
      'ข้อเท็จจริงของคำขอ Pre-Sales สำหรับ Decision node — สถานะ 14 ชื่อ ด่าน ช่วงงาน ผู้รับผิดชอบ',
    description:
      '`ref` เป็น id หรือเลขที่คำขอ · คำขอของบริษัทอื่นหรือที่ไม่ใช่ประเภท "ขอ Solution" ตอบ 404',
  })
  facts(@Param('ref') ref: string, @CurrentPrincipal() actor: Principal) {
    return this.status.facts(ref, actor);
  }

  @Post(':ref/gate')
  @Permissions('integration.presales.request.gate')
  @ApiOperation({
    summary:
      'บันทึกด่านที่ workflow ตัดสินแล้ว — core ไม่ตัดสินว่าเลื่อนได้ไหม',
    description:
      'ด่านที่บันทึกได้: ASSIGNED, IN_PROGRESS, TECHNICAL_REVIEW, APPROVAL, APPROVED (อนุมัติแล้ว รอผู้รับผิดชอบปิดงาน), REVISION · ' +
      'คำขอที่ยังไม่ยื่นหรือปิดแล้วตอบ 409 · ส่ง `event_id` เพื่อให้ยิงซ้ำได้ผลเดิม',
  })
  applyGate(
    @Param('ref') ref: string,
    @Body() dto: ApplyPresalesGateDto,
    @CurrentPrincipal() actor: Principal,
  ) {
    return this.status.applyGate(ref, dto, actor);
  }
}
