import { Body, Controller, Get, Patch } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Authenticated, CurrentPrincipal } from '@request-management/share';
import type { Principal } from '@request-management/share';
import { UpdateMyProfileDto } from './dto/update-my-profile.dto';
import { MyProfileService } from './my-profile.service';

/**
 * โปรไฟล์ของฉัน — login only, no permission: both routes act on the caller's
 * own row and neither takes a user id.
 */
@ApiTags('users')
@ApiBearerAuth()
@Controller('users/me')
export class MyProfileController {
  constructor(private readonly profile: MyProfileService) {}

  @ApiOperation({ summary: 'ข้อมูลของฉันจากแถวผู้ใช้ (เบอร์ติดต่อ เบอร์ภายใน ฯลฯ)' })
  @Get()
  @Authenticated()
  read(@CurrentPrincipal() principal: Principal) {
    return this.profile.read(principal);
  }

  @ApiOperation({ summary: 'แก้เบอร์ติดต่อ / เบอร์ภายในของฉัน' })
  @Patch()
  @Authenticated()
  update(
    @Body() dto: UpdateMyProfileDto,
    @CurrentPrincipal() principal: Principal,
  ) {
    return this.profile.update(principal, dto);
  }
}
