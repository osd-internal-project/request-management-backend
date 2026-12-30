import { Controller, Get, Param, ParseUUIDPipe, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  CurrentPrincipal,
  Permissions,
  type Principal,
} from '@request-management/share';
import { IsIn, IsOptional } from 'class-validator';
import { CustomerCoordinationService } from './customer-coordination.service';

export class CustomerCoordinationQueryDto {
  /** รวมสาขาในเครือ ใช้ได้เมื่อมี `c360.branches.read` */
  @IsOptional()
  @IsIn(['true', 'false'])
  branches?: 'true' | 'false';
}

@ApiTags('coordination')
@ApiBearerAuth()
@Controller('customers')
export class CustomerCoordinationController {
  constructor(private readonly coordination: CustomerCoordinationService) {}

  @Get(':id/coordination')
  @Permissions('crm.customer.read', 'c360.coordination.read')
  @ApiOperation({
    summary:
      'Ticket และ Call log ของลูกค้าตามสถานะ 5 รายการล่าสุด และสินค้า/บริการที่ใช้อยู่',
  })
  summary(
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: CustomerCoordinationQueryDto,
    @CurrentPrincipal() actor: Principal,
  ) {
    return this.coordination.summary(actor, id, query.branches === 'true');
  }
}
