import { IsOptional, IsString } from 'class-validator';

export class CreateClassDto {
  @IsString()
  name: string;

  @IsString()
  fieldOfStudy: string;

  @IsString()
  level: string;

  @IsString()
  studyYearId: string;
}

export class UpdateClassDto extends CreateClassDto {}

export class AddStudentDto {
  @IsOptional()
  @IsString()
  studentId?: string;

  @IsOptional()
  @IsString()
  nationalCode?: string;

  @IsOptional()
  @IsString()
  startDate?: string;

  @IsOptional()
  @IsString()
  endDate?: string;
}
