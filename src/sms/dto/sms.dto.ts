import { Type } from 'class-transformer';
import { IsArray, IsIn, IsOptional, IsString, IsUUID, MaxLength, ValidateNested } from 'class-validator';

export class SmsFilterDto {
  @IsString()
  @MaxLength(160)
  path: string;

  @IsIn(['eq', 'contains', 'gte', 'lte'])
  op: 'eq' | 'contains' | 'gte' | 'lte';

  @IsString()
  @MaxLength(200)
  value: string;
}

export class SaveSmsTemplateDto {
  @IsString()
  @MaxLength(120)
  name: string;

  @IsString()
  @MaxLength(80)
  rootModel: string;

  @IsString()
  @MaxLength(160)
  phonePath: string;

  @IsString()
  @MaxLength(600)
  body: string;
}

export class PreviewSmsDto {
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => SmsFilterDto)
  filters?: SmsFilterDto[];

  @IsOptional()
  @IsArray()
  @IsUUID('4', { each: true })
  recordIds?: string[];
}

export class SendSmsDto {
  @IsString()
  @MaxLength(20)
  phone: string;

  @IsString()
  @MaxLength(600)
  text: string;
}
