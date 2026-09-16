import { Body, Controller, Delete, Get, Param, Patch, Post } from '@nestjs/common';
import { Role } from '@prisma/client';
import { SchoolService } from './school.service';
import { CreateStudyYearDto, UpdateSchoolDto, UpdateStudyYearDto } from './dto/school.dto';
import { Public, Roles } from '../common/decorators/roles.decorator';

@Controller()
export class SchoolController {
  constructor(private schoolService: SchoolService) {}

  @Public()
  @Get('school')
  getSchool() {
    return this.schoolService.getSchool();
  }

  @Roles(Role.ADMIN)
  @Patch('school')
  updateSchool(@Body() dto: UpdateSchoolDto) {
    return this.schoolService.updateSchool(dto);
  }

  @Roles(Role.ADMIN)
  @Get('study-years')
  listStudyYears() {
    return this.schoolService.listStudyYears();
  }

  @Roles(Role.ADMIN)
  @Post('study-years')
  createStudyYear(@Body() dto: CreateStudyYearDto) {
    return this.schoolService.createStudyYear(dto);
  }

  @Roles(Role.ADMIN)
  @Patch('study-years/:id')
  updateStudyYear(@Param('id') id: string, @Body() dto: UpdateStudyYearDto) {
    return this.schoolService.updateStudyYear(id, dto);
  }

  @Roles(Role.ADMIN)
  @Delete('study-years/:id')
  removeStudyYear(@Param('id') id: string) {
    return this.schoolService.removeStudyYear(id);
  }
}
