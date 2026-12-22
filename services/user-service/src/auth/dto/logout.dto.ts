import { IsOptional, IsString } from 'class-validator';
import { RefreshTokenDto } from './refresh-token.dto';

export class LogoutDto extends RefreshTokenDto {
  /** IAM only — tells it which session to end without asking the person. */
  @IsOptional()
  @IsString()
  idToken?: string;
}
