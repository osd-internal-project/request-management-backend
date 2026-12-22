import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import {
  CurrentPrincipal,
  Permissions,
  sampleMasterValues,
  type Principal,
  type RunNumberFormat,
} from '@request-management/share';
import {
  CreateRunNumberSettingDto,
  PreviewRunNumberDto,
  UpdateRunNumberSettingDto,
} from './dto/run-number.dto';
import { RunNumberCatalogService } from './run-number-catalog.service';
import { RunNumberService } from './run-number.service';
import { RunNumberSettingsService } from './run-number-settings.service';

/** คำนำหน้าของบริษัทที่ทำงานอยู่ — principal มีให้แล้ว ไม่ต้องอ่านตารางของ service อื่น. */
function companyPrefixOf(actor: Principal): string {
  return (
    actor.companies.find((company) => company.id === actor.activeCompanyId)
      ?.docPrefix ?? ''
  );
}

@ApiTags('admin/run-numbers')
@ApiBearerAuth()
@Controller('admin/run-numbers')
export class RunNumberAdminController {
  constructor(
    private readonly settings: RunNumberSettingsService,
    private readonly numbers: RunNumberService,
    private readonly catalogs: RunNumberCatalogService,
  ) {}

  @Get()
  @Permissions('admin.run-number.manage')
  list(@CurrentPrincipal() principal: Principal) {
    return this.settings.list(principal);
  }

  /** ทุกกลุ่มที่ใช้เลขรัน พร้อมรูปแบบที่ใช้อยู่ — หน้าตั้งค่าแสดงตามนี้. */
  @Get('catalog')
  @Permissions('admin.run-number.manage')
  catalog(@CurrentPrincipal() principal: Principal) {
    return this.catalogs.catalog(principal);
  }

  @Get('tokens')
  @Permissions('admin.run-number.manage')
  tokens(@Query('doc_type') docType: string) {
    return this.settings.tokens(docType);
  }

  // ต้องประกาศก่อน route ที่มี `:id` — Nest จับคู่ตามลำดับที่ประกาศ.
  @Post('preview')
  @Permissions('admin.run-number.manage')
  preview(
    @Body() dto: PreviewRunNumberDto,
    @CurrentPrincipal() principal: Principal,
  ) {
    const override: RunNumberFormat | undefined = dto.pattern
      ? {
          pattern: dto.pattern,
          seqPadding: dto.seq_padding ?? 4,
          startNumber: dto.start_number ?? 1,
          resetPeriod: dto.reset_period ?? 'none',
        }
      : undefined;

    const prefix = companyPrefixOf(principal);
    const scopeKey = dto.scope_key?.trim() || '*';

    return this.numbers.preview(
      {
        companyId: principal.activeCompanyId,
        docType: dto.doc_type,
        scopeKey,
        companyPrefix: prefix,
        // principal ไม่มีรหัสบริษัท ใช้คำนำหน้าแทนเหมือนที่ `issue` ทำเมื่อไม่ส่งมา
        companyCode: prefix,
        at: new Date(),
        master: sampleMasterValues(dto.doc_type, scopeKey),
      },
      override,
    );
  }

  @Post()
  @Permissions('admin.run-number.manage')
  create(
    @Body() dto: CreateRunNumberSettingDto,
    @CurrentPrincipal() principal: Principal,
  ) {
    return this.settings.create(dto, principal);
  }

  @Patch(':id')
  @Permissions('admin.run-number.manage')
  update(
    @Param('id') id: string,
    @Body() dto: UpdateRunNumberSettingDto,
    @CurrentPrincipal() principal: Principal,
  ) {
    return this.settings.update(id, dto, principal);
  }

  @Delete(':id')
  @Permissions('admin.run-number.manage')
  @HttpCode(HttpStatus.NO_CONTENT)
  async remove(
    @Param('id') id: string,
    @CurrentPrincipal() principal: Principal,
  ): Promise<void> {
    await this.settings.remove(id, principal);
  }
}
