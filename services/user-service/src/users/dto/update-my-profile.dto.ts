import { IsOptional, Matches, ValidateIf } from 'class-validator';

/**
 * โปรไฟล์ของฉัน — the two numbers a person may change themselves. A field left
 * out is untouched; `null` or an empty string clears it. Nothing else on the
 * row is reachable from here: `whitelist` drops any other key before this DTO
 * is read.
 */
export class UpdateMyProfileDto {
  @IsOptional()
  @ValidateIf((_, value) => value !== null && value !== '')
  @Matches(/^\+?[\d\s-]{9,17}$/, {
    message: 'เบอร์ติดต่อต้องเป็นตัวเลขอย่างน้อย 9 หลัก',
  })
  phone?: string | null;

  @IsOptional()
  @ValidateIf((_, value) => value !== null && value !== '')
  @Matches(/^\d{4}$/, { message: 'เบอร์ภายในต้องเป็นตัวเลข 4 หลัก' })
  extension?: string | null;
}
