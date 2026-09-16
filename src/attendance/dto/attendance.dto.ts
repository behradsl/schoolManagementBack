import { Type } from 'class-transformer';
import {
  IsArray,
  IsBoolean,
  IsEnum,
  IsOptional,
  IsString,
  ValidateNested,
} from 'class-validator';
import { AttendanceStatus, JustificationType } from '@prisma/client';

export class AttendanceItemDto {
  @IsString()
  studentId: string;

  @IsEnum(AttendanceStatus)
  status: AttendanceStatus;

  @IsOptional()
  @IsEnum(JustificationType)
  justificationType?: JustificationType;

  @IsOptional()
  @IsString()
  justificationNote?: string;
}

export class SaveAttendanceDto {
  @IsString()
  lessonId: string;

  @IsString()
  date: string;

  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => AttendanceItemDto)
  records: AttendanceItemDto[];

  @IsOptional()
  @IsBoolean()
  notifySms?: boolean;
}

export class JustificationDto {
  @IsEnum(JustificationType)
  type: JustificationType;

  @IsOptional()
  @IsString()
  note?: string;
}
