import { IsOptional, IsString } from 'class-validator';

export class CreateTeacherDto {
  @IsString()
  firstName: string;

  @IsString()
  lastName: string;

  @IsOptional()
  @IsString()
  phoneNumber?: string;

  @IsString()
  personnelNumber: string;

  @IsOptional()
  @IsString()
  teachingField?: string;
}

export class UpdateTeacherDto extends CreateTeacherDto {}
