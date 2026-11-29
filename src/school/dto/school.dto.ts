import { ArrayMaxSize, IsArray, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';

export class UpdateSchoolDto {
  @IsString()
  @MinLength(2)
  @MaxLength(160)
  name: string;

  @IsOptional()
  @IsString()
  @MaxLength(300)
  address?: string;
}

export class CreateStudyYearDto {
  @IsString()
  @MinLength(2)
  @MaxLength(64)
  name: string;

  @IsString()
  startDate: string;

  @IsString()
  endDate: string;
}

export class UpdateStudyYearDto extends CreateStudyYearDto {}

export class UpdateEducationOfferingsDto {
  @IsArray()
  @ArrayMaxSize(20)
  @IsString({ each: true })
  gradeIds: string[];

  @IsArray()
  @ArrayMaxSize(80)
  @IsString({ each: true })
  fieldIds: string[];
}
