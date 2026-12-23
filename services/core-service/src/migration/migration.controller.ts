import { Body, Controller, Get, Param, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentPrincipal, Permissions } from '@request-management/share';
import type { Principal } from '@request-management/share';
import {
  AppendMigrationRowsDto,
  CreateMigrationJobDto,
  MigrationRowsQueryDto,
  StartMigrationJobDto,
} from './migration.dto';
import { MigrationJobsService } from './migration-jobs.service';

/** หน้า migrate ข้อมูลเดิม — ทุก route ใช้สิทธิ์เดียว `admin.migration.manage`. */
@ApiTags('migration')
@ApiBearerAuth()
@Controller('admin/migration')
export class MigrationController {
  constructor(private readonly jobs: MigrationJobsService) {}

  @ApiOperation({ summary: 'ชนิดไฟล์ ลำดับ และคอลัมน์ของแม่แบบ' })
  @Get('kinds')
  @Permissions('admin.migration.manage')
  kinds() {
    return this.jobs.kinds();
  }

  @ApiOperation({ summary: 'งานนำเข้าของบริษัท ล่าสุดก่อน' })
  @Get('jobs')
  @Permissions('admin.migration.manage')
  list(@CurrentPrincipal() principal: Principal) {
    return this.jobs.list(principal);
  }

  @ApiOperation({ summary: 'สร้างงานนำเข้าสำหรับหนึ่งไฟล์' })
  @Post('jobs')
  @Permissions('admin.migration.manage')
  create(
    @Body() dto: CreateMigrationJobDto,
    @CurrentPrincipal() principal: Principal,
  ) {
    return this.jobs.create(principal, dto);
  }

  @ApiOperation({ summary: 'สถานะและความคืบหน้าของงาน' })
  @Get('jobs/:id')
  @Permissions('admin.migration.manage')
  get(@Param('id') id: string, @CurrentPrincipal() principal: Principal) {
    return this.jobs.get(principal, id);
  }

  @ApiOperation({ summary: 'ส่งแถวของไฟล์เข้าพื้นที่พัก (ชุดละไม่เกิน 500)' })
  @Post('jobs/:id/rows')
  @Permissions('admin.migration.manage')
  appendRows(
    @Param('id') id: string,
    @Body() dto: AppendMigrationRowsDto,
    @CurrentPrincipal() principal: Principal,
  ) {
    return this.jobs.appendRows(principal, id, dto);
  }

  @ApiOperation({ summary: 'ผลรายแถวของงาน' })
  @Get('jobs/:id/rows')
  @Permissions('admin.migration.manage')
  rows(
    @Param('id') id: string,
    @Query() query: MigrationRowsQueryDto,
    @CurrentPrincipal() principal: Principal,
  ) {
    return this.jobs.rowsOf(principal, id, query);
  }

  @ApiOperation({ summary: 'เริ่มตรวจ (dry_run) หรือนำเข้าจริง (commit)' })
  @Post('jobs/:id/start')
  @Permissions('admin.migration.manage')
  start(
    @Param('id') id: string,
    @Body() dto: StartMigrationJobDto,
    @CurrentPrincipal() principal: Principal,
  ) {
    return this.jobs.start(principal, id, dto);
  }

  @ApiOperation({ summary: 'ยกเลิกงาน (หยุดที่จุดตรวจถัดไปถ้ากำลังทำ)' })
  @Post('jobs/:id/cancel')
  @Permissions('admin.migration.manage')
  cancel(@Param('id') id: string, @CurrentPrincipal() principal: Principal) {
    return this.jobs.cancel(principal, id);
  }
}
