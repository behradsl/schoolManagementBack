import { Type } from 'class-transformer';
import {
  ArrayMinSize,
  IsArray,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';

const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

export class TimeSlotDto {
  @IsOptional()
  @IsString()
  id?: string;

  @IsInt()
  @Min(1)
  cycleDay: number;

  @IsString()
  @MinLength(1)
  @MaxLength(64)
  name: string;

  @IsInt()
  @Min(1)
  order: number;

  @IsString()
  @Matches(TIME_RE, { message: 'ساعت شروع نامعتبر است' })
  startTime: string;

  @IsString()
  @Matches(TIME_RE, { message: 'ساعت پایان نامعتبر است' })
  endTime: string;
}

export class CreateCycleDto {
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  name: string;

  @IsInt()
  @Min(1)
  dayCount: number;

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => TimeSlotDto)
  timeSlots?: TimeSlotDto[];
}

export class UpdateCycleDto extends CreateCycleDto {}

export class CreateClassCycleDto {
  @IsString()
  classId: string;

  @IsString()
  cycleId: string;

  @IsString()
  startDate: string;

  @IsString()
  endDate: string;

  @IsInt()
  @Min(1)
  startCycleDay: number;
}

export class UpdateClassCycleDto {
  @IsOptional()
  @IsString()
  startDate?: string;

  @IsOptional()
  @IsString()
  endDate?: string;

  @IsOptional()
  @IsInt()
  @Min(1)
  startCycleDay?: number;
}

export class LessonCellDto {
  @IsOptional()
  @IsUUID()
  id?: string;

  @IsInt()
  @Min(1)
  cycleDay: number;

  @IsString()
  timeSlotId: string;

  @IsString()
  @MinLength(1)
  courseName: string;

  @IsString()
  teacherId: string;

  @IsString()
  startDate: string;

  @IsString()
  endDate: string;
}

export class SetLessonsDto {
  @IsArray()
  @ArrayMinSize(0)
  @ValidateNested({ each: true })
  @Type(() => LessonCellDto)
  lessons: LessonCellDto[];
}

export class CreateCalendarExceptionDto {
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  title: string;

  @IsIn(['HOLIDAY', 'CLOSURE'])
  type: 'HOLIDAY' | 'CLOSURE';

  @IsString()
  startDate: string;

  @IsString()
  endDate: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;
}

export class UpdateCalendarExceptionDto {
  @IsOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  title?: string;

  @IsOptional()
  @IsIn(['HOLIDAY', 'CLOSURE'])
  type?: 'HOLIDAY' | 'CLOSURE';

  @IsOptional()
  @IsString()
  startDate?: string;

  @IsOptional()
  @IsString()
  endDate?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;
}
