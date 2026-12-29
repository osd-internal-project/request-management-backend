import { Module } from '@nestjs/common';
import { CoordinationSettingsController } from './coordination-settings.controller';
import { CoordinationModule } from './coordination.module';

/** The screen-facing routes of {@link CoordinationModule}. */
@Module({
  imports: [CoordinationModule],
  controllers: [CoordinationSettingsController],
})
export class CoordinationHttpModule {}
