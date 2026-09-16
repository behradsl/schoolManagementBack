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
import { TeachersService } from './teachers.service';
import { CreateTeacherDto, UpdateTeacherDto } from './dto/teacher.dto';
import { Roles } from '../common/decorators/roles.decorator';
import { excelBuffer, excelMulterOptions } from '../common/utils/upload';

@Controller('teachers')
@Roles(Role.ADMIN)
export class TeachersController {
  constructor(private teachersService: TeachersService) {}

  @Get()
  findAll(@Query('search') search?: string) {
    return this.teachersService.findAll(search);
  }

  @Roles(Role.ADMIN)
  @Get('excel/template')
  async template(@Res() res: Response) {
    const buffer = await this.teachersService.template();
    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    res.setHeader(
      'Content-Disposition',
      'attachment; filename="teacher-template.xlsx"',
    );
    res.send(buffer);
  }

  @Roles(Role.ADMIN)
  @Get('excel/export')
  async exportExcel(@Res() res: Response) {
    const buffer = await this.teachersService.exportExcel();
    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    res.setHeader(
      'Content-Disposition',
      'attachment; filename="teachers.xlsx"',
    );
    res.send(buffer);
  }

  @Get(':id')
  findOne(@Param('id') id: string) {
    return this.teachersService.findOne(id);
  }

  @Roles(Role.ADMIN)
  @Post()
  create(@Body() dto: CreateTeacherDto) {
    return this.teachersService.create(dto);
  }

  @Roles(Role.ADMIN)
  @Patch(':id')
  update(@Param('id') id: string, @Body() dto: UpdateTeacherDto) {
    return this.teachersService.update(id, dto);
  }

  @Roles(Role.ADMIN)
  @Delete(':id')
  remove(@Param('id') id: string) {
    return this.teachersService.remove(id);
  }

  @Roles(Role.ADMIN)
  @Post('excel/import')
  @UseInterceptors(FileInterceptor('file', excelMulterOptions))
  importExcel(@UploadedFile() file: Express.Multer.File) {
    return this.teachersService.importExcel(excelBuffer(file));
  }
}
