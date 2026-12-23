import { Module } from '@nestjs/common';
import { MigrationJobsService } from './migration-jobs.service';
import {
  MigrationJobRepository,
  MigrationJobRowRepository,
} from './migration.repositories';
import { MigrationRunnerService } from './migration-runner.service';

/**
 * หน้า migrate ข้อมูลเดิม (14 ธ.ค. 2569) — ครึ่งโดเมน. ไม่ import โมดูลธุรกิจใด:
 * ตัวรับเขียนตารางปลายทางเองใน transaction ของแถว เพื่อไม่ปลุกเลขรัน การอนุมัติ
 * การแจ้งเตือน workflow หรือ ERP ที่ทางสร้างปกติของแต่ละโมดูลทำ.
 */
@Module({
  providers: [
    MigrationJobRepository,
    MigrationJobRowRepository,
    MigrationRunnerService,
    MigrationJobsService,
  ],
  exports: [MigrationJobsService],
})
export class MigrationModule {}
