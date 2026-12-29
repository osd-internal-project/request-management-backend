import { Module } from '@nestjs/common';
import { CallLogsController } from './call-logs.controller';
import { CoordinationLookupsController } from './coordination-lookups.controller';
import { CoordinationSettingsController } from './coordination-settings.controller';
import { CoordinationModule } from './coordination.module';
import { TicketsController } from './tickets.controller';

/** The screen-facing routes of {@link CoordinationModule}. */
@Module({
  imports: [CoordinationModule],
  controllers: [
    CallLogsController,
    CoordinationLookupsController,
    CoordinationSettingsController,
    TicketsController,
  ],
})
export class CoordinationHttpModule {}
