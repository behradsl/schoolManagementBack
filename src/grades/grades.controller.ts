import { Body, Controller, Delete, Get, Param, Patch, Post, Put, Query, Res } from '@nestjs/common';
import { Response } from 'express';
import { FactorPeriod, Role } from '@prisma/client';
import { GradesService } from './grades.service';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { AuthUser } from '../common/types/auth-user';
import { CalculateFactorsDto, SaveFactorGradesDto, SetEventDatesDto, UpsertFactorDto } from './dto/grade.dto';

@Controller('grade-factors')
@Roles(Role.ADMIN, Role.TEACHER)
export class GradesController {
  constructor(private grades: GradesService) {}

  @Get('courses')
  courses(@CurrentUser() user: AuthUser) {
    return this.grades.listCourses(user);
  }

  @Get('daily')
  daily(
    @CurrentUser() user: AuthUser,
    @Query('classId') classId: string,
    @Query('courseName') courseName: string,
    @Query('month') month: string,
    @Query('date') date?: string,
    @Query('period') period?: string,
  ) {
    const factorPeriod = period === 'OCCASIONAL' ? FactorPeriod.OCCASIONAL : FactorPeriod.DAILY;
    return this.grades.dailySheet(user, classId, courseName, month, date, factorPeriod);
  }

  @Get('sheet')
  sheet(
    @CurrentUser() user: AuthUser,
    @Query('classId') classId: string,
    @Query('courseName') courseName: string,
    @Query('month') month: string,
  ) {
    return this.grades.sheet(user, classId, courseName, month);
  }

  @Post()
  create(@CurrentUser() user: AuthUser, @Body() dto: UpsertFactorDto) {
    return this.grades.create(user, dto);
  }

  @Patch(':id/event-dates')
  setEventDates(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: SetEventDatesDto) {
    return this.grades.setEventDates(user, id, dto.eventDates);
  }

  @Patch(':id')
  update(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: UpsertFactorDto) {
    return this.grades.update(user, id, dto);
  }

  @Delete(':id')
  remove(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.grades.remove(user, id);
  }

  @Put('entries')
  saveEntries(@CurrentUser() user: AuthUser, @Body() dto: SaveFactorGradesDto) {
    return this.grades.saveEntries(user, dto);
  }

  @Post('calculate')
  calculate(@CurrentUser() user: AuthUser, @Body() dto: CalculateFactorsDto) {
    return this.grades.calculate(user, dto);
  }

  @Get('excel')
  async excel(
    @CurrentUser() user: AuthUser,
    @Res() res: Response,
    @Query('classId') classId: string,
    @Query('courseName') courseName: string,
    @Query('month') month: string,
    @Query('period') period: string,
  ) {
    const buffer = await this.grades.exportExcel(user, classId, courseName, month, period);
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', 'attachment; filename="grade-factors.xlsx"');
    res.send(buffer);
  }

  @Get('report/excel')
  @Roles(Role.ADMIN)
  async studentExcel(
    @CurrentUser() user: AuthUser,
    @Res() res: Response,
    @Query('classId') classId: string,
    @Query('month') month: string,
    @Query('studentId') studentId?: string,
  ) {
    const buffer = await this.grades.exportStudentExcel(user, classId, month, studentId || undefined);
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', 'attachment; filename="student-grades.xlsx"');
    res.send(buffer);
  }

  @Get('report/pdf')
  @Roles(Role.ADMIN)
  async studentPdf(
    @CurrentUser() user: AuthUser,
    @Res() res: Response,
    @Query('classId') classId: string,
    @Query('month') month: string,
    @Query('studentId') studentId?: string,
  ) {
    const buffer = await this.grades.exportStudentPdf(user, classId, month, studentId || undefined);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', 'attachment; filename="student-grades.pdf"');
    res.send(buffer);
  }

  @Get('pdf')
  async pdf(
    @CurrentUser() user: AuthUser,
    @Res() res: Response,
    @Query('classId') classId: string,
    @Query('courseName') courseName: string,
    @Query('month') month: string,
    @Query('period') period: string,
  ) {
    const buffer = await this.grades.exportPdf(user, classId, courseName, month, period);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', 'attachment; filename="grade-factors.pdf"');
    res.send(buffer);
  }
}
