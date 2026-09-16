import { Module } from '@nestjs/common';
import { ClassesService } from './classes.service';
import { ClassesController } from './classes.controller';
import { StudentsModule } from '../students/students.module';
import { SchoolModule } from '../school/school.module';

@Module({
  imports: [StudentsModule, SchoolModule],
  controllers: [ClassesController],
  providers: [ClassesService],
})
export class ClassesModule {}
