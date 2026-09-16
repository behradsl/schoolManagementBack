import { Type } from 'class-transformer';
import {
  ArrayMinSize,
  IsArray,
  IsInt,
  IsOptional,
  IsString,
  Min,
  ValidateNested,
} from 'class-validator';

export class TimeSlotDto {
  @IsOptional()
  @IsString()
  id?: string;

  @IsString()
  name: string;

  @IsInt()
  @Min(1)
  order: number;

  @IsString()
  startTime: string;

  @IsString()
  endTime: string;
}

export class CreateCycleDto {
  @IsString()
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
  @IsInt()
  @Min(1)
  cycleDay: number;

  @IsString()
  timeSlotId: string;

  @IsString()
  courseName: string;

  @IsString()
  teacherId: string;
}

export class SetLessonsDto {
  @IsArray()
  @ArrayMinSize(0)
  @ValidateNested({ each: true })
  @Type(() => LessonCellDto)
  lessons: LessonCellDto[];
}
