import { Controller, Get, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentPrincipal, Permissions } from '@request-management/share';
import type { Principal } from '@request-management/share';
import { LeadSalesDashboardQueryDto } from './dto/sales.dto';
import { LeadSalesDashboardService } from './lead-sales-dashboard.service';

/**
 * แดชบอร์ดงานขายบน Lead — สี่หน้า สี่สิทธิ์, for the screens only.
 *
 * Not in `generate-crm-controllers.py`: these are management views over the
 * leads a person can already read, not data another system feeds or reads —
 * a machine that wants the rows has `crm/leads`. Row reach is the lead
 * register's (`visibleLeadsWhere`); the four codes only open the pages.
 */
@ApiTags('lead-dashboards')
@ApiBearerAuth()
@Controller('lead-dashboards')
export class LeadSalesDashboardController {
  constructor(private readonly dashboards: LeadSalesDashboardService) {}

  @ApiOperation({
    summary: 'แดชบอร์ดผู้บริหาร — ภาพรวมงานขายบน Lead ฉบับย่อ',
    description:
      'KPI, กิจกรรมรายสัปดาห์ 16 สัปดาห์, จำนวนต่อสถานะ และ Lead จากงานอีเวนต์ — ตามขอบเขต Lead ที่ผู้เรียกเห็นได้',
  })
  @Get('executive')
  @Permissions('crm.salesexecutive.read')
  executive(
    @Query() query: LeadSalesDashboardQueryDto,
    @CurrentPrincipal() principal: Principal,
  ) {
    return this.dashboards.executive(query, principal);
  }

  @ApiOperation({
    summary: 'Sales Overview — ภาพรวมงานขายบน Lead ฉบับเต็ม',
    description:
      'เพิ่มจากฉบับผู้บริหาร: สรุปการเข้าพบ 7/15/30/60 วัน, เทียบรายพนักงานขาย (ทุกคนในขอบเขต ไม่ตามตัวกรองเจ้าของ) และตาราง pipeline',
  })
  @Get('sales-overview')
  @Permissions('crm.salesoverview.read')
  overview(
    @Query() query: LeadSalesDashboardQueryDto,
    @CurrentPrincipal() principal: Principal,
  ) {
    return this.dashboards.overview(query, principal);
  }

  @ApiOperation({
    summary: 'Follow-up & Action Center — รายการกิจกรรมและลูกค้าที่ต้องติดตาม',
    description:
      '`from`/`to` = ช่วงรายงานของ Activity Tracker และกิจกรรมล่าสุด (ไม่ส่ง = 60 วันรอบวันนี้) · งานเกินกำหนดรวมและลูกค้าที่ต้องติดตามด่วนไม่ขึ้นกับช่วง',
  })
  @Get('follow-up')
  @Permissions('crm.followup.read')
  followUp(
    @Query() query: LeadSalesDashboardQueryDto,
    @CurrentPrincipal() principal: Principal,
  ) {
    return this.dashboards.followUp(query, principal);
  }

  @ApiOperation({
    summary: 'Weekly Summary — กิจกรรมบน Lead ในช่วงรายงาน',
    description:
      'หน้าจอแยกนัดหมายที่ยังไม่ทำ (ทุกชนิดกิจกรรม) กับการเข้าพบที่ทำแล้ว จากรายการเดียวกัน',
  })
  @Get('weekly-summary')
  @Permissions('crm.weeklysummary.read')
  weeklySummary(
    @Query() query: LeadSalesDashboardQueryDto,
    @CurrentPrincipal() principal: Principal,
  ) {
    return this.dashboards.weeklySummary(query, principal);
  }
}
