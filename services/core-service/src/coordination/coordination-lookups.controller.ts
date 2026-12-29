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

/** ข้อมูลที่ฟอร์ม Call log และ Ticket ใช้ร่วมกัน. */
@ApiTags('coordination')
@ApiBearerAuth()
@Controller('coordination')
export class CoordinationLookupsController {
  constructor(private readonly lookups: CoordinationLookupsService) {}

  @Get('form-options')
  @AnyPermission('calllog.read', 'ticket.read')
  @ApiOperation({ summary: 'ประเภท ช่องทาง และสินค้า/บริการที่เปิดใช้' })
  formOptions(@CurrentPrincipal() actor: Principal) {
    return this.lookups.formOptions(actor);
  }

  @Get('customers/:id')
  @Permissions('crm.customer.read')
  @SensitiveResource('customer')
  @ApiOperation({
    summary:
      'ลูกค้าที่เลือก: ผู้ติดต่อ ที่อยู่ สัญญา อุปกรณ์ และ Call log ล่าสุด',
  })
  customer(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentPrincipal() actor: Principal,
  ) {
    return this.lookups.customer(actor, id);
  }
}
