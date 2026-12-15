import { Body, Controller, Get, Param, Put, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { CurrentPrincipal, Permissions } from '@request-management/share';
import type { Principal } from '@request-management/share';
import { SetNotificationEmailDto } from './dto/notification.dto';
import { NotificationEmailSwitchService } from './notification-email-switch.service';

/**
 * Which notification events send email, per company. Off until an admin
 * switches an event on; the bell and Teams never depend on it.
 */
@ApiTags('admin/notification-email')
@ApiBearerAuth()
@Controller('admin/notification-email')
export class NotificationEmailSwitchController {
  constructor(private readonly switches: NotificationEmailSwitchService) {}

  @Get()
  @Permissions('admin.notification.manage')
  view(
    @CurrentPrincipal() principal: Principal,
    @Query('company_id') companyId?: string,
  ) {
    return this.switches.view(principal, companyId);
  }

  @Put()
  @Permissions('admin.notification.manage')
  setAll(
    @Body() dto: SetNotificationEmailDto,
    @CurrentPrincipal() principal: Principal,
  ) {
    return this.switches.setAll(dto, principal);
  }

  @Put(':eventType')
  @Permissions('admin.notification.manage')
  set(
    @Param('eventType') eventType: string,
    @Body() dto: SetNotificationEmailDto,
    @CurrentPrincipal() principal: Principal,
  ) {
    return this.switches.set(eventType, dto, principal);
  }
}
