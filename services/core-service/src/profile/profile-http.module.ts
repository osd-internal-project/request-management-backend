import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { StorageModule, type StorageOptions } from '@request-management/share';
import { AvatarController } from './avatar.controller';
import { AvatarService } from './avatar.service';
import { UserAvatarRepository } from './user-avatar.repository';

/**
 * โปรไฟล์ของฉัน — screen routes only. There is no domain half: nothing here is
 * for external-service, which has no object storage.
 */
@Module({
  imports: [
    StorageModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService) =>
        config.get<StorageOptions>('storage'),
    }),
  ],
  providers: [UserAvatarRepository, AvatarService],
  controllers: [AvatarController],
})
export class ProfileHttpModule {}
