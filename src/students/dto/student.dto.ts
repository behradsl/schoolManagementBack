import { IsOptional, IsString } from 'class-validator';

export class CreateStudentDto {
  @IsString()
  firstName: string;

  @IsString()
  lastName: string;

  @IsOptional()
  @IsString()
  studentNumber?: string;

  @IsOptional()
  @IsString()
  phoneNumber?: string;

  @IsString()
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
}

export class UpdateStudentDto extends CreateStudentDto {}
