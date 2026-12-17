import { Injectable } from '@nestjs/common';
import { AppError, PrismaTransactionService } from '@request-management/share';
import type { Principal } from '@request-management/share';
import type { User } from '@prisma/client';
import { AuditEvent } from '../audit/audit-events';
import { AuditService } from '../audit/audit.service';
import { UpdateMyProfileDto } from './dto/update-my-profile.dto';
import { UsersRepository } from './users.repository';

/** What the profile screen shows from the caller's own `users` row. */
export interface MyProfile {
  id: string;
  username: string;
  displayName: string;
  email: string | null;
  phone: string | null;
  extension: string | null;
  position: string | null;
  employeeId: string | null;
  startWork: Date | null;
  lastLoginAt: Date | null;
}

/**
 * โปรไฟล์ของฉัน — the caller's own row. Both methods take the id from the
 * principal and never from the request, so there is no other person to reach.
 */
@Injectable()
export class MyProfileService {
  constructor(
    private readonly users: UsersRepository,
    private readonly audit: AuditService,
    private readonly transactions: PrismaTransactionService,
  ) {}

  async read(principal: Principal): Promise<MyProfile> {
    return present(await this.require(principal.userId));
  }

  async update(
    principal: Principal,
    dto: UpdateMyProfileDto,
  ): Promise<MyProfile> {
    return this.transactions.execute(async (prisma) => {
      const option = { prisma };
      const before = await this.require(principal.userId, option);
      const data = {
        ...(dto.phone !== undefined ? { phone: blankToNull(dto.phone) } : {}),
        ...(dto.extension !== undefined
          ? { extension: blankToNull(dto.extension) }
          : {}),
      };
      const changed = (Object.keys(data) as (keyof typeof data)[]).some(
        (key) => data[key] !== before[key],
      );
      // Saving the form untouched is not a change, and must not read as one in the log.
      if (!changed) return present(before);

      const after = await this.users.update(
        { where: { id: before.id }, data },
        option,
      );
      await this.audit.record(
        {
          eventType: AuditEvent.USER_PROFILE_UPDATED,
          companyId: principal.activeCompanyId || null,
          actorId: principal.userId,
          actorUsername: principal.username,
          resourceType: 'user',
          resourceId: before.id,
          before: { phone: before.phone, extension: before.extension },
          after: { phone: after.phone, extension: after.extension },
        },
        option,
      );
      return present(after);
    });
  }

  private async require(
    userId: string,
    option?: Parameters<UsersRepository['findById']>[1],
  ): Promise<User> {
    const user = await this.users.findById(userId, option);
    if (!user) throw new AppError('NOT_FOUND', 'ไม่พบผู้ใช้');
    return user;
  }
}

function blankToNull(value: string | null): string | null {
  const trimmed = value?.trim() ?? '';
  return trimmed === '' ? null : trimmed;
}

function present(user: User): MyProfile {
  return {
    id: user.id,
    username: user.username,
    displayName: user.displayName,
    email: user.email,
    phone: user.phone,
    extension: user.extension,
    position: user.position,
    employeeId: user.employeeId,
    startWork: user.startWork,
    lastLoginAt: user.lastLoginAt,
  };
}
