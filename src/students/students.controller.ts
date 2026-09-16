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
import { StudentsService } from './students.service';
import { CreateStudentDto, UpdateStudentDto } from './dto/student.dto';
import { Roles } from '../common/decorators/roles.decorator';
import { excelBuffer, excelMulterOptions } from '../common/utils/upload';

@Controller('students')
@Roles(Role.ADMIN)
export class StudentsController {
  constructor(private studentsService: StudentsService) {}

  @Get()
  findAll(@Query('search') search?: string) {
    return this.studentsService.findAll(search);
  }

  @Roles(Role.ADMIN)
  @Get('excel/template')
  async template(@Res() res: Response) {
    const buffer = await this.studentsService.template();
    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    res.setHeader(
      'Content-Disposition',
      'attachment; filename="student-template.xlsx"',
    );
    res.send(buffer);
  }

  @Roles(Role.ADMIN)
  @Get('excel/export')
  async exportExcel(@Res() res: Response) {
    const buffer = await this.studentsService.exportExcel();
    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    res.setHeader(
      'Content-Disposition',
      'attachment; filename="students.xlsx"',
    );
    res.send(buffer);
  }

  @Get(':id')
  findOne(@Param('id') id: string) {
    return this.studentsService.findOne(id);
  }

  @Roles(Role.ADMIN)
  @Post()
  create(@Body() dto: CreateStudentDto) {
    return this.studentsService.create(dto);
  }

  @Roles(Role.ADMIN)
  @Patch(':id')
  update(@Param('id') id: string, @Body() dto: UpdateStudentDto) {
    return this.studentsService.update(id, dto);
  }

  @Roles(Role.ADMIN)
  @Delete(':id')
  remove(@Param('id') id: string) {
    return this.studentsService.remove(id);
  }

  @Roles(Role.ADMIN)
  @Post('excel/import')
  @UseInterceptors(FileInterceptor('file', excelMulterOptions))
  importExcel(@UploadedFile() file: Express.Multer.File) {
    return this.studentsService.importExcel(excelBuffer(file));
  }
}
