import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { StorageModule, type StorageOptions } from '@request-management/share';
import { PmModule } from '../pm/pm.module';
import { PmHttpModule } from '../pm/pm-http.module';
import { InstallConfirmationsService } from './install-confirmations.service';
import { AcceptanceCertificatesService } from './acceptance-certificates.service';
import { EsignModule } from '../esign/esign.module';
import { DeliveryModule } from './delivery.module';
import { DeliveryController } from './delivery.controller';
import { DeliveryDocsService } from './delivery-docs.service';
import { TechPackageService } from './tech-package.service';
import { RunNumberClientModule } from '../run-number/run-number-client.module';
import { FilesModule } from '../files/files.module';

/** The screen-facing routes of {@link DeliveryModule}. */
@Module({
  imports: [
    FilesModule,
    RunNumberClientModule,
    DeliveryModule,
    // CD-251 — milestones of the project
    PmModule,
    // CD-254 — the readiness check the confirmation rests on
    PmHttpModule,
    // CD-252 — certificates are signed through the central e-sign service
    EsignModule,
    // CD-251 delivery documents — storage for the HTTP half only
    StorageModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService) =>
        config.get<StorageOptions>('storage'),
    }),
  ],
  controllers: [DeliveryController],
  providers: [
    DeliveryDocsService,
    InstallConfirmationsService,
    AcceptanceCertificatesService,
    // CD-227 — reads the as-built through PmHttpModule
    TechPackageService,
  ],
})
export class DeliveryHttpModule {}
