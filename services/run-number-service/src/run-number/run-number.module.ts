import { Module } from '@nestjs/common';
import {
  AuditLogRepository,
  RunNumberCounterRepository,
  RunNumberSettingRepository,
} from './run-number.repository';
import { RunNumberCatalogService } from './run-number-catalog.service';
import { RunNumberService } from './run-number.service';
import { RunNumberSettingsService } from './run-number-settings.service';

/** providers เท่านั้น — controller อยู่ใน `RunNumberHttpModule` ตามกฎของ repo. */
@Module({
  providers: [
    RunNumberSettingRepository,
    RunNumberCounterRepository,
    AuditLogRepository,
    RunNumberService,
    RunNumberSettingsService,
    RunNumberCatalogService,
  ],
  exports: [
    RunNumberService,
    RunNumberSettingsService,
    RunNumberCatalogService,
  ],
})
export class RunNumberModule {}
