import { Controller, Get, Query, Res } from '@nestjs/common';
import { Response } from 'express';
import { ReportsService } from './reports.service';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { AuthUser } from '../common/types/auth-user';

@Controller('reports')
export class ReportsController {
  constructor(private reportsService: ReportsService) {}

  @Get('dashboard')
  dashboard(@CurrentUser() user: AuthUser) {
    return this.reportsService.dashboard(user);
  }

  @Get('attendance')
  attendance(
    @CurrentUser() user: AuthUser,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('classId') classId?: string,
    @Query('teacherId') teacherId?: string,
    @Query('studentId') studentId?: string,
    @Query('courseName') courseName?: string,
  ) {
    return this.reportsService.attendance({
      from,
      to,
      classId,
      teacherId,
      studentId,
      courseName,
      user,
    });
  }

  @Get('attendance/excel')
  async attendanceExcel(
    @CurrentUser() user: AuthUser,
    @Res() res: Response,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('classId') classId?: string,
    @Query('teacherId') teacherId?: string,
    @Query('studentId') studentId?: string,
    @Query('courseName') courseName?: string,
  ) {
    const buffer = await this.reportsService.attendanceExcel({
      from,
      to,
      classId,
      teacherId,
      studentId,
      courseName,
      user,
    });
    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    res.setHeader(
      'Content-Disposition',
      'attachment; filename="attendance-report.xlsx"',
    );
    res.send(buffer);
  }

  @Get('attendance/pdf')
  async attendancePdf(
    @CurrentUser() user: AuthUser,
    @Res() res: Response,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('classId') classId?: string,
    @Query('teacherId') teacherId?: string,
    @Query('studentId') studentId?: string,
    @Query('courseName') courseName?: string,
  ) {
    const buffer = await this.reportsService.attendancePdf({
      from,
      to,
      classId,
      teacherId,
      studentId,
      courseName,
      user,
    });
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader(
      'Content-Disposition',
      'attachment; filename="attendance-report.pdf"',
    );
    res.send(buffer);
  }
}
