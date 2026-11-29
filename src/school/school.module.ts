import { Module } from '@nestjs/common';
import { SchoolService } from './school.service';
import { SchoolController } from './school.controller';
import { EducationModule } from '../education/education.module';

@Module({
  imports: [EducationModule],
  controllers: [SchoolController],
  providers: [SchoolService],
  exports: [SchoolService, EducationModule],
})
export class SchoolModule {}
