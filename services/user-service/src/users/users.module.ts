import { Module } from '@nestjs/common';
import { PrismaTransactionService } from '@request-management/share';
import { KeycloakAdminModule } from '../keycloak-admin/keycloak-admin.module';
import { MyProfileController } from './my-profile.controller';
import { MyProfileService } from './my-profile.service';
import { UsersController } from './users.controller';
import { UsersRepository } from './users.repository';
import { UsersService } from './users.service';

@Module({
  imports: [KeycloakAdminModule],
  // `users/me` before `users`: neither has a param route today, and this order
  // keeps `me` from ever being read as an id if one is added.
  controllers: [MyProfileController, UsersController],
  providers: [
    UsersService,
    UsersRepository,
    MyProfileService,
    PrismaTransactionService,
  ],
  exports: [UsersService, UsersRepository],
})
export class UsersModule {}
