import { Body, Controller, Get, Put, Query, Res } from '@nestjs/common';
import { Response } from 'express';
import { AttendanceStatus, Role } from '@prisma/client';
import { ReportsService } from './reports.service';
import { ReportCardsService } from './report-cards.service';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { AuthUser } from '../common/types/auth-user';
import { SaveReportCardFactorsDto } from './dto/report-card.dto';

const STATUSES = new Set<string>(Object.values(AttendanceStatus));

function reportQuery(
  user: AuthUser,
  query: {
    from?: string;
    to?: string;
    classId?: string;
    teacherId?: string;
    studentId?: string;
    courseName?: string;
    timeSlotName?: string;
    status?: string;
    justified?: string;
    informed?: string;
  },
) {
  const flag = (value?: string): 'true' | 'false' | undefined => (
    value === 'true' || value === 'false' ? value : undefined
  );
  return {
    from: query.from,
    to: query.to,
    classId: query.classId,
    teacherId: query.teacherId,
    studentId: query.studentId,
    courseName: query.courseName,
    timeSlotName: query.timeSlotName,
    status: query.status && STATUSES.has(query.status) ? (query.status as AttendanceStatus) : undefined,
    justified: flag(query.justified),
    informed: flag(query.informed),
    user,
  };
}

@Controller('reports')
export class ReportsController {
  constructor(
    private reportsService: ReportsService,
    private reportCards: ReportCardsService,
  ) {}

  @Get('cards/factors')
  @Roles(Role.ADMIN)
  cardFactors() {
    return this.reportCards.factors();
  }

  @Put('cards/factors')
  @Roles(Role.ADMIN)
  saveCardFactors(@Body() dto: SaveReportCardFactorsDto) {
    return this.reportCards.saveFactors(dto);
  }

  @Get('cards/students')
  @Roles(Role.ADMIN)
  cardStudents(@Query('month') month = '', @Query('classId') classId?: string) {
    return this.reportCards.students(month, classId || undefined);
  }

  @Get('cards/pdf')
  @Roles(Role.ADMIN)
  async cardPdf(
    @Res() res: Response,
    @Query('month') month = '',
    @Query('classId') classId?: string,
    @Query('studentId') studentId?: string,
  ) {
    const buffer = await this.reportCards.pdf(month, classId || undefined, studentId || undefined);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', 'attachment; filename="report-cards.pdf"');
    res.send(buffer);
  }

  @Get('dashboard')
  dashboard(@CurrentUser() user: AuthUser) {
    return this.reportsService.dashboard(user);
  }

  @Get('options')
  options(@CurrentUser() user: AuthUser) {
    return this.reportsService.reportOptions(user);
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
    @Query('timeSlotName') timeSlotName?: string,
    @Query('status') status?: string,
    @Query('justified') justified?: string,
    @Query('informed') informed?: string,
  ) {
    return this.reportsService.attendance(
      reportQuery(user, {
        from,
        to,
        classId,
        teacherId,
        studentId,
        courseName,
        timeSlotName,
        status,
        justified,
        informed,
      }),
    );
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
    @Query('timeSlotName') timeSlotName?: string,
    @Query('status') status?: string,
    @Query('justified') justified?: string,
    @Query('informed') informed?: string,
  ) {
    const buffer = await this.reportsService.attendanceExcel(
      reportQuery(user, {
        from,
        to,
        classId,
        teacherId,
        studentId,
        courseName,
        timeSlotName,
        status,
        justified,
        informed,
      }),
    );
    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${status === 'ABSENT' ? 'absence-report.xlsx' : 'attendance-report.xlsx'}"`,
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
    @Query('timeSlotName') timeSlotName?: string,
    @Query('status') status?: string,
    @Query('justified') justified?: string,
    @Query('informed') informed?: string,
  ) {
    const buffer = await this.reportsService.attendancePdf(
      reportQuery(user, {
        from,
        to,
        classId,
        teacherId,
        studentId,
        courseName,
        timeSlotName,
        status,
        justified,
        informed,
      }),
    );
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${status === 'ABSENT' ? 'absence-report.pdf' : 'attendance-report.pdf'}"`,
    );
    res.send(buffer);
  }
}

