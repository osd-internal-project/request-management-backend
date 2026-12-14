import { Module } from '@nestjs/common';
import { MigrationController } from './migration.controller';
import { MigrationModule } from './migration.module';

/** หน้าจอเท่านั้น — external-service ไม่ import โมดูลนี้. */
@Module({
  imports: [MigrationModule],
  controllers: [MigrationController],
})
export class MigrationHttpModule {}
