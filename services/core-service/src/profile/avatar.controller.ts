import {
  Controller,
  Delete,
  Get,
  HttpCode,
  Put,
  StreamableFile,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  ApiBearerAuth,
  ApiBody,
  ApiConsumes,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { Authenticated, CurrentPrincipal } from '@request-management/share';
import type { Principal } from '@request-management/share';
import { MAX_AVATAR_BYTES } from './avatar-rules';
import { AvatarService } from './avatar.service';

/**
 * โปรไฟล์ของฉัน → รูปโปรไฟล์. Login only, no permission: every route acts on
 * the caller's own picture and none takes a user id.
 */
@ApiTags('profile')
@ApiBearerAuth()
@Controller('profile/avatar')
export class AvatarController {
  constructor(private readonly avatars: AvatarService) {}

  @ApiOperation({ summary: 'มีรูปโปรไฟล์หรือยัง (updated_at = รุ่นของรูป)' })
  @Get()
  @Authenticated()
  status(@CurrentPrincipal() principal: Principal) {
    return this.avatars.status(principal);
  }

  @ApiOperation({ summary: 'เปิดรูปโปรไฟล์ของฉัน (404 เมื่อยังไม่มี)' })
  @Get('image')
  @Authenticated()
  async image(@CurrentPrincipal() principal: Principal): Promise<StreamableFile> {
    const file = await this.avatars.open(principal);
    return new StreamableFile(file.stream, {
      type: file.mimeType,
      disposition: 'inline',
    });
  }

  @ApiOperation({ summary: 'ตั้งหรือเปลี่ยนรูปโปรไฟล์ (JPG / PNG / WebP ไม่เกิน 2 MB)' })
  @Put()
  @Authenticated()
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      required: ['file'],
      properties: { file: { type: 'string', format: 'binary' } },
    },
  })
  @UseInterceptors(
    FileInterceptor('file', { limits: { fileSize: MAX_AVATAR_BYTES } }),
  )
  save(
    @UploadedFile() file: Express.Multer.File | undefined,
    @CurrentPrincipal() principal: Principal,
  ) {
    return this.avatars.save(principal, file);
  }

  @ApiOperation({ summary: 'ลบรูปโปรไฟล์' })
  @Delete()
  @HttpCode(204)
  @Authenticated()
  remove(@CurrentPrincipal() principal: Principal) {
    return this.avatars.remove(principal);
  }
}
