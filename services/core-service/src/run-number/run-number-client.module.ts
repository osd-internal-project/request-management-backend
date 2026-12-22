import { Module } from '@nestjs/common';
import { NotificationsModule } from '../notifications/notifications.module';
import { PrincipalModule } from '../principal/principal.module';
import { CompanyPrefixRepository } from './company-prefix.repository';
import { DocumentNumberRepository } from './document-number.repository';
import { DocumentNumbersService } from './document-numbers.service';
import { RunNumberOutageService } from './run-number-outage.service';
import { RunNumberClient } from './run-number.client';

/**
 * ทางเดียวที่ core-service ขอเลขรัน.
 * import `PrincipalModule` เพื่อใช้ `ApiKeyService` แลก token ไม่ตั้ง logic ใหม่.
 */
@Module({
  imports: [PrincipalModule, NotificationsModule],
  providers: [
    RunNumberClient,
    CompanyPrefixRepository,
    DocumentNumberRepository,
    RunNumberOutageService,
    DocumentNumbersService,
  ],
  exports: [RunNumberClient, DocumentNumbersService],
})
export class RunNumberClientModule {}
