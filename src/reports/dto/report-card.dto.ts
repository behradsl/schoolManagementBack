import { IsArray, IsString, IsUUID, MaxLength } from 'class-validator';

export class SaveReportCardFactorsDto {
  @IsArray()
  @IsUUID('4', { each: true })
  managerFactorIds: string[];

  @IsArray()
  @IsString({ each: true })
  @MaxLength(120, { each: true })
  teacherNames: string[];
}
