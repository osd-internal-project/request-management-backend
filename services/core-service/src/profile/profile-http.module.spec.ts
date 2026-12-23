import { Global, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import {
  AuditWriter,
  PrismaService,
  PrismaTransactionService,
} from '@request-management/share';
import { AvatarController } from './avatar.controller';
import { ProfileHttpModule } from './profile-http.module';

/** Stand-ins for the app's @Global() providers — only their tokens matter here. */
@Global()
@Module({
  providers: [
    { provide: PrismaService, useValue: {} },
    { provide: PrismaTransactionService, useValue: {} },
    { provide: AuditWriter, useValue: {} },
    { provide: ConfigService, useValue: new ConfigService({}) },
  ],
  exports: [PrismaService, PrismaTransactionService, AuditWriter, ConfigService],
})
class AppGlobals {}

// Unit specs build the service by hand, so only Nest itself shows a provider
// the module cannot see (the failure `line-http.module.spec.ts` was written for).
describe('ProfileHttpModule wiring', () => {
  it('resolves the controller, with storage falling back to memory when unset', async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppGlobals, ProfileHttpModule],
    }).compile();
    expect(moduleRef.get(AvatarController)).toBeInstanceOf(AvatarController);
  });
});
