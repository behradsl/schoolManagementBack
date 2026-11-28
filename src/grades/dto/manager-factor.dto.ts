import { Transform, Type } from 'class-transformer';
import {
  IsArray,
  IsBoolean,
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
  ValidateIf,
  ValidateNested,
} from 'class-validator';

export class ManagerSourceDto {
  @IsUUID()
  sourceId: string;

  @IsInt()
  @Min(0)
  position: number;
}

export class UpsertManagerFactorDto {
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
  @IsBoolean()
  overall?: boolean;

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
  @ValidateIf((_, value) => value != null && value !== '')
  @IsUUID()
  classId?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  courseName?: string | null;

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => ManagerSourceDto)
  sources?: ManagerSourceDto[];
}

export class OverallGradeValueDto {
  @IsUUID()
  studentId: string;

  @IsOptional()
  @Transform(({ value }) => (value === null || value === undefined || value === '' ? null : Number(value)))
  @IsNumber()
  value?: number | null;
}

export class SaveOverallGradesDto {
  @IsUUID()
  classId: string;

  @Matches(/^\d{4}\/\d{2}$/)
  month: string;

  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => OverallGradeValueDto)
  entries: OverallGradeValueDto[];
}

export class UpsertManagerOverrideDto {
  @IsOptional()
  @ValidateIf((_, value) => value != null && value !== '')
  @IsUUID()
  classId?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  courseName?: string | null;

  @IsIn(['INPUT', 'CALCULATED'])
  kind: 'INPUT' | 'CALCULATED';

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
  @Type(() => ManagerSourceDto)
  sources?: ManagerSourceDto[];
}
