import { IsOptional, IsString, Matches, MaxLength, MinLength } from 'class-validator';

export class CreateStudentDto {
  @IsString()
  @MaxLength(80)
  firstName: string;

  @IsString()
  @MaxLength(80)
  lastName: string;

  @IsOptional()
  @IsString()
  studentNumber?: string;

  @IsOptional()
  @IsString()
  phoneNumber?: string;

  @IsString()
  @Matches(/^\d{8,12}$/, { message: 'کد ملی نامعتبر است' })
  nationalCode: string;

  @IsOptional()
  @IsString()
  birthDate?: string;

  @IsOptional()
  @IsString()
  fatherFirstName?: string;

  @IsOptional()
  @IsString()
  fatherLastName?: string;

  @IsOptional()
  @IsString()
  fatherPhoneNumber?: string;

  @IsOptional()
  @IsString()
  motherFirstName?: string;

  @IsOptional()
  @IsString()
  motherLastName?: string;

  @IsOptional()
  @IsString()
  motherPhoneNumber?: string;

  @IsOptional()
  @IsString()
  address?: string;

  @IsOptional()
  @IsString()
  guardianName?: string;

  @IsOptional()
  @IsString()
  guardianLastName?: string;

  @IsOptional()
  @IsString()
  guardianPhone?: string;

  @IsOptional()
  @IsString()
  guardianAddress?: string;

  @IsOptional()
  @IsString()
  guardianRelation?: string;

  @IsString()
  @MinLength(1)
  gradeId: string;

  @IsOptional()
  @IsString()
  fieldId?: string;
}

export class UpdateStudentDto extends CreateStudentDto {}
