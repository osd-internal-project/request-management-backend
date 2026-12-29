import { Controller, Get, Param, ParseUUIDPipe } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  AnyPermission,
  CurrentPrincipal,
  Permissions,
  SensitiveResource,
  type Principal,
} from '@request-management/share';
import { CoordinationLookupsService } from './coordination-lookups.service';
import { TicketAssigneesService } from './ticket-assignees.service';

/** ข้อมูลที่ฟอร์ม Call log และ Ticket ใช้ร่วมกัน. */
@ApiTags('coordination')
@ApiBearerAuth()
@Controller('coordination')
export class CoordinationLookupsController {
  constructor(
    private readonly lookups: CoordinationLookupsService,
    private readonly people: TicketAssigneesService,
  ) {}

  @Get('form-options')
  @AnyPermission('calllog.read', 'ticket.read')
  @ApiOperation({ summary: 'ตัวเลือกที่เปิดใช้ของฟอร์ม Call log และ Ticket' })
  formOptions(@CurrentPrincipal() actor: Principal) {
    return this.lookups.formOptions(actor);
  }

  @Get('assignees')
  @AnyPermission('ticket.read', 'ticket.create')
  @ApiOperation({ summary: 'คนและทีมที่รับ Ticket ได้' })
  assignees(@CurrentPrincipal() actor: Principal) {
    return this.people.choices(actor);
  }

  @Get('customers/:id')
  @Permissions('crm.customer.read')
  @SensitiveResource('customer')
  @ApiOperation({
    summary:
      'ลูกค้าที่เลือก: ผู้ติดต่อ ที่อยู่ สัญญา อุปกรณ์ Ticket ที่ยังเปิด และ Call log ล่าสุด',
  })
  customer(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentPrincipal() actor: Principal,
  ) {
    return this.lookups.customer(actor, id);
  }
}
