import { Module } from '@nestjs/common';
import { CallLogsController } from './call-logs.controller';
import { CoordinationLookupsController } from './coordination-lookups.controller';
import { CoordinationSettingsController } from './coordination-settings.controller';
import { CoordinationModule } from './coordination.module';

/** The screen-facing routes of {@link CoordinationModule}. */
@Module({
  imports: [CoordinationModule],
  controllers: [
    CallLogsController,
    CoordinationLookupsController,
    CoordinationSettingsController,
  ],
})
export class CoordinationHttpModule {}
