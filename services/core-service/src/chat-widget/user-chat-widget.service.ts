import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { UserChatWidget } from '@prisma/client';
import {
  AppError,
  AuditWriter,
  auditActor,
  PrismaTransactionService,
} from '@request-management/share';
import type { Principal, TxOption } from '@request-management/share';
import {
  MY_CHAT_LIMIT,
  personalHost,
  PUBLIC_ID_PATTERN,
} from './chat-widget-rules';
import type { SaveMyChatWidgetDto } from './chat-widget.dto';
import { ChatWidgetSettingRepository } from './chat-widget.repository';
import { UserChatWidgetRepository } from './user-chat-widget.repository';

function toView(row: UserChatWidget) {
  return { id: row.id, name: row.name, public_id: row.publicId };
}

const duplicate = () =>
  new AppError('CONFLICT', 'เพิ่ม chat นี้ไว้แล้ว', [
    { field: 'public_id', reason: 'เพิ่ม chat นี้ไว้แล้ว' },
  ]);

/**
 * The chats a person adds for themselves in the active company. Any signed-in
 * person may; every row is read and written by its owner only, and the owner is
 * always the caller, never a value from the request.
 */
@Injectable()
export class UserChatWidgetService {
  constructor(
    private readonly mine: UserChatWidgetRepository,
    private readonly widgets: ChatWidgetSettingRepository,
    private readonly transactions: PrismaTransactionService,
    private readonly audit: AuditWriter,
  ) {}

  async create(actor: Principal, dto: SaveMyChatWidgetDto) {
    const rows = await this.rowsOf(actor);
    if (rows.length >= MY_CHAT_LIMIT) {
      throw new AppError('CONFLICT', `เพิ่มได้ไม่เกิน ${MY_CHAT_LIMIT} chat`);
    }
    const data = await this.validated(actor, dto, rows);
    const row = await this.write(async (option) => {
      const created = await this.mine.create(
        {
          data: {
            ...data,
            companyId: actor.activeCompanyId,
            userId: actor.userId,
          },
        },
        option,
      );
      await this.record(actor, 'created', created.id, null, created, option);
      return created;
    });
    return toView(row);
  }

  async update(actor: Principal, id: string, dto: SaveMyChatWidgetDto) {
    const rows = await this.rowsOf(actor);
    const before = this.require(rows, id);
    const data = await this.validated(
      actor,
      dto,
      rows.filter((row) => row.id !== id),
    );
    const row = await this.write(async (option) => {
      const updated = await this.mine.update({ where: { id }, data }, option);
      await this.record(actor, 'updated', id, before, updated, option);
      return updated;
    });
    return toView(row);
  }

  async remove(actor: Principal, id: string) {
    const before = this.require(await this.rowsOf(actor), id);
    await this.write(async (option) => {
      await this.mine.delete({ where: { id } }, option);
      await this.record(actor, 'deleted', id, before, null, option);
    });
  }

  private rowsOf(actor: Principal) {
    // A service account has no `users` row to own a chat.
    if (actor.isServiceAccount) {
      throw new AppError('FORBIDDEN', 'ใช้ได้เฉพาะบัญชีผู้ใช้');
    }
    return this.mine.findMine(actor.activeCompanyId, actor.userId);
  }

  /** Someone else's chat, or one in another company, answers 404 (SCOPE-03). */
  private require(rows: readonly UserChatWidget[], id: string) {
    const row = rows.find((item) => item.id === id);
    if (!row) throw new AppError('NOT_FOUND', 'ไม่พบ chat นี้');
    return row;
  }

  private async validated(
    actor: Principal,
    dto: SaveMyChatWidgetDto,
    others: readonly UserChatWidget[],
  ) {
    const name = dto.name.trim();
    const publicId = dto.public_id.trim();
    const problems = [
      ...(name ? [] : [{ field: 'name', reason: 'ต้องระบุชื่อ' }]),
      ...(!publicId
        ? [{ field: 'public_id', reason: 'ต้องระบุ Public ID' }]
        : PUBLIC_ID_PATTERN.test(publicId)
          ? []
          : [
              {
                field: 'public_id',
                reason: 'ใช้ได้เฉพาะตัวอักษรอังกฤษ ตัวเลข _ และ -',
              },
            ]),
    ];
    if (problems.length) {
      throw new AppError(
        'VALIDATION_FAILED',
        problems.length > 1 ? 'ข้อมูลยังไม่ถูกต้อง' : problems[0].reason,
        problems,
      );
    }
    if (others.some((row) => row.publicId === publicId)) throw duplicate();

    const depthOf = await this.widgets.ancestorDepths(actor.orgUnitId);
    const visible = await this.widgets.findVisible(actor.activeCompanyId, [
      ...depthOf.keys(),
    ]);
    if (!personalHost(visible)) {
      throw new AppError(
        'CONFLICT',
        'บริษัทยังไม่ได้ตั้งที่อยู่ Aiyara ติดต่อผู้ดูแลระบบ',
      );
    }
    if (visible.some((widget) => widget.publicId === publicId)) {
      const reason = 'chat นี้มีในรายการของบริษัทแล้ว';
      throw new AppError('CONFLICT', reason, [{ field: 'public_id', reason }]);
    }
    return { name, publicId };
  }

  /** One transaction; two saves of the same id at once end in the same 409. */
  private async write<T>(work: (option: TxOption) => Promise<T>): Promise<T> {
    try {
      return await this.transactions.execute((prisma) => work({ prisma }));
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        throw duplicate();
      }
      throw error;
    }
  }

  private record(
    actor: Principal,
    action: 'created' | 'updated' | 'deleted',
    id: string,
    before: UserChatWidget | null,
    after: UserChatWidget | null,
    option: TxOption,
  ) {
    const snapshot = (row: UserChatWidget | null) =>
      row ? { name: row.name, publicId: row.publicId } : undefined;
    return this.audit.record(
      {
        eventType: `chat_widget.personal.${action}`,
        companyId: actor.activeCompanyId,
        ...auditActor(actor),
        resourceType: 'user_chat_widget',
        resourceId: id,
        before: snapshot(before),
        after: snapshot(after),
      },
      option,
    );
  }
}
