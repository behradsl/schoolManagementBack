import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
  Res,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { Response } from 'express';
import { Role } from '@prisma/client';
import { ClassesService } from './classes.service';
import { AddStudentDto, CreateClassDto, UpdateClassDto } from './dto/class.dto';
import { Roles } from '../common/decorators/roles.decorator';
import { excelBuffer, excelMulterOptions } from '../common/utils/upload';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { AuthUser } from '../common/types/auth-user';

@Controller('classes')
export class ClassesController {
  constructor(private classesService: ClassesService) {}

  @Get()
  findAll(@CurrentUser() user: AuthUser, @Query('search') search?: string) {
    return this.classesService.findAll(search, user);
  }

  @Roles(Role.ADMIN)
  @Get(':id')
  findOne(@Param('id') id: string) {
    return this.classesService.findOne(id);
  }

  @Roles(Role.ADMIN)
  @Post()
  create(@Body() dto: CreateClassDto) {
    return this.classesService.create(dto);
  }

  @Roles(Role.ADMIN)
  @Patch(':id')
  update(@Param('id') id: string, @Body() dto: UpdateClassDto) {
    return this.classesService.update(id, dto);
  }

  @Roles(Role.ADMIN)
  @Delete(':id')
  remove(@Param('id') id: string) {
    return this.classesService.remove(id);
  }

  @Roles(Role.ADMIN)
  @Post(':id/students')
  addStudent(@Param('id') id: string, @Body() dto: AddStudentDto) {
    return this.classesService.addStudent(id, dto);
  }

  @Roles(Role.ADMIN)
  @Delete(':id/students/:studentId')
  removeStudent(
    @Param('id') id: string,
    @Param('studentId') studentId: string,
  ) {
    return this.classesService.removeStudent(id, studentId);
  }

  @Roles(Role.ADMIN)
  @Get(':id/students/excel/template')
  async studentsTemplate(@Res() res: Response) {
    const buffer = await this.classesService.studentsTemplate();
    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    res.setHeader(
      'Content-Disposition',
      'attachment; filename="class-students-template.xlsx"',
    );
    res.send(buffer);
  }

  @Roles(Role.ADMIN)
  @Post(':id/students/excel/import')
  @UseInterceptors(FileInterceptor('file', excelMulterOptions))
  importStudents(
    @Param('id') id: string,
    @UploadedFile() file: Express.Multer.File,
  ) {
    return this.classesService.importStudents(id, excelBuffer(file));
  }
}
