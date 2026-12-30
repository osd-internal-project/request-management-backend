import { Module } from '@nestjs/common';
import { ChatWidgetController } from './chat-widget.controller';
import { ChatWidgetSettingRepository } from './chat-widget.repository';
import { ChatWidgetService } from './chat-widget.service';
import { UserChatWidgetRepository } from './user-chat-widget.repository';
import { UserChatWidgetService } from './user-chat-widget.service';

/** The ผู้ช่วย AI panel's LibreChat host, set per company on screen, and each person's own chats. */
@Module({
  controllers: [ChatWidgetController],
  providers: [
    ChatWidgetSettingRepository,
    ChatWidgetService,
    UserChatWidgetRepository,
    UserChatWidgetService,
  ],
})
export class ChatWidgetHttpModule {}
