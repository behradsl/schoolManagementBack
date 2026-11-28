import { Transform, Type } from 'class-transformer';
import {
  IsArray,
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  Matches,
  IsUUID,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';

export class FactorSourceDto {
  @IsUUID()
  sourceId: string;

  @IsInt()
  @Min(0)
  position: number;
}

export class UpsertFactorDto {
  @IsUUID()
  classId: string;

  @IsOptional()
  @IsArray()
  @IsUUID('4', { each: true })
  classIds?: string[];

  @IsString()
  @MinLength(1)
  @MaxLength(120)
  courseName: string;

  @IsString()
  @MinLength(1)
  @MaxLength(120)
  name: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  description?: string;

  @IsIn(['DAILY', 'MONTHLY', 'OCCASIONAL'])
  period: 'DAILY' | 'MONTHLY' | 'OCCASIONAL';

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  @Matches(/^\d{4}\/\d{2}\/\d{2}$/, { each: true })
  eventDates?: string[];

  @IsIn(['INPUT', 'CALCULATED'])
  kind: 'INPUT' | 'CALCULATED';

  @IsOptional()
  @Transform(({ value }) => (value === null || value === undefined || value === '' ? null : Number(value)))
  @IsNumber()
  minGrade?: number | null;

  @IsOptional()
  @Transform(({ value }) => (value === null || value === undefined || value === '' ? null : Number(value)))
  @IsNumber()
  maxGrade?: number | null;

  @IsOptional()
  @IsIn(['SUM', 'SUBTRACT', 'MULTIPLY', 'DIVIDE', 'AVERAGE', 'SCALE'])
  operation?: 'SUM' | 'SUBTRACT' | 'MULTIPLY' | 'DIVIDE' | 'AVERAGE' | 'SCALE';

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  scaleToMax?: number;

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => FactorSourceDto)
  sources?: FactorSourceDto[];
}

export class SetEventDatesDto {
  @IsArray()
  @IsString({ each: true })
  @Matches(/^\d{4}\/\d{2}\/\d{2}$/, { each: true })
  eventDates: string[];
}

export class GradeValueDto {
  @IsUUID()
  studentId: string;

  @IsOptional()
  @Transform(({ value }) => (value === null || value === undefined || value === '' ? null : Number(value)))
  @IsNumber()
  value?: number | null;
}

export class SaveFactorGradesDto {
  @IsUUID()
  factorId: string;

  @IsString()
  periodKey: string;

  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => GradeValueDto)
  entries: GradeValueDto[];
}

export class CalculateFactorsDto {
  @IsUUID()
  classId: string;

  @IsString()
  @MinLength(1)
  courseName: string;

  @IsString()
  month: string;
}

export class DailyGradeDto {
  @IsUUID()
  factorId: string;

  @IsUUID()
  studentId: string;

  @IsOptional()
  @Transform(({ value }) => (value === null || value === undefined || value === '' ? null : Number(value)))
  @IsNumber()
  value?: number | null;
}
