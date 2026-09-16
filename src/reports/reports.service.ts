import { Injectable } from '@nestjs/common';
import { AttendanceStatus, Prisma, Role } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { AuthUser } from '../common/types/auth-user';
import * as jalaali from 'jalaali-js';
import { formatJalali, parseJalali } from '../common/utils/jalali';
import { createWorkbookBuffer } from '../common/utils/excel';
import { buildPersianPdf } from '../common/utils/persian-pdf';

const STATUS_FA: Record<AttendanceStatus, string> = {
  PRESENT: 'حاضر',
  ABSENT: 'غایب',
  DELAY: 'تأخیر',
  RUSH: 'تعجیل',
};

const JUST_FA = {
  SICKNESS: 'استعلاجی',
  PARENT_REQUEST: 'هماهنگی والدین',
  MANAGER_REQUEST: 'درخواست مدیریت',
  OTHER: 'سایر',
};

@Injectable()
export class ReportsService {
  constructor(private prisma: PrismaService) {}

  async dashboard(user: AuthUser) {
    const [students, teachers, classes, today] = await Promise.all([
      this.prisma.student.count(),
      this.prisma.teacher.count(),
      this.prisma.schoolClass.count(),
      this.prisma.attendanceRecord.count({
        where: {
          status: AttendanceStatus.ABSENT,
          date: this.todayUtc(),
          ...(user.role === Role.TEACHER && user.teacherId
            ? { lesson: { teacherId: user.teacherId } }
            : {}),
        },
      }),
    ]);
    return {
      students,
      teachers,
      classes,
      todayAbsences: today,
    };
  }

  async attendance(params: {
    from?: string;
    to?: string;
    classId?: string;
    teacherId?: string;
    studentId?: string;
    courseName?: string;
    user: AuthUser;
  }) {
    const where: Prisma.AttendanceRecordWhereInput = {};
    if (params.from || params.to) {
      where.date = {};
      if (params.from) where.date.gte = parseJalali(params.from);
      if (params.to) where.date.lte = parseJalali(params.to);
    }
    if (params.studentId) where.studentId = params.studentId;
    where.lesson = {};
    if (params.courseName) {
      where.lesson.courseName = { contains: params.courseName, mode: 'insensitive' };
    }
    if (params.user.role === Role.TEACHER) {
      where.lesson.teacherId = params.user.teacherId ?? '__none__';
    } else if (params.teacherId) {
      where.lesson.teacherId = params.teacherId;
    }
    if (params.classId) {
      where.classCycle = { classId: params.classId };
    }
    const rows = await this.prisma.attendanceRecord.findMany({
      where,
      include: {
        student: true,
        justification: true,
        lesson: { include: { teacher: true, timeSlot: true } },
        classCycle: { include: { class: true } },
      },
      orderBy: [{ date: 'desc' }, { student: { lastName: 'asc' } }],
    });
    const mapped = rows.map((row) => ({
      id: row.id,
      date: formatJalali(row.date),
      status: row.status,
      statusLabel: STATUS_FA[row.status],
      student: {
        id: row.student.id,
        firstName: row.student.firstName,
        lastName: row.student.lastName,
        nationalCode: row.student.nationalCode,
        studentNumber: row.student.studentNumber,
      },
      class: row.classCycle.class,
      courseName: row.lesson.courseName,
      teacher: row.lesson.teacher,
      timeSlot: row.lesson.timeSlot,
      justification: row.justification
        ? {
            ...row.justification,
            typeLabel: JUST_FA[row.justification.type],
          }
        : null,
    }));
    const summary = {
      total: mapped.length,
      present: mapped.filter((r) => r.status === 'PRESENT').length,
      absent: mapped.filter((r) => r.status === 'ABSENT').length,
      delay: mapped.filter((r) => r.status === 'DELAY').length,
      rush: mapped.filter((r) => r.status === 'RUSH').length,
      justified: mapped.filter((r) => r.justification).length,
    };
    return { summary, rows: mapped };
  }

  async attendanceExcel(params: Parameters<ReportsService['attendance']>[0]) {
    const data = await this.attendance(params);
    const headers = [
      'تاریخ',
      'نام',
      'نام خانوادگی',
      'کد ملی',
      'کلاس',
      'درس',
      'دبیر',
      'ساعت آموزشی',
      'وضعیت',
      'توجیه',
    ];
    const rows = data.rows.map((r) => [
      r.date,
      r.student.firstName,
      r.student.lastName,
      r.student.nationalCode,
      r.class.name,
      r.courseName,
      `${r.teacher.firstName} ${r.teacher.lastName}`,
      `${r.timeSlot.name} (${r.timeSlot.startTime}-${r.timeSlot.endTime})`,
      r.statusLabel,
      r.justification?.typeLabel ?? '',
    ]);
    return createWorkbookBuffer('گزارش حضور و غیاب', headers, rows);
  }

  async attendancePdf(params: Parameters<ReportsService['attendance']>[0]) {
    const data = await this.attendance(params);
    return buildPersianPdf({
      title: 'گزارش حضور و غیاب دانش‌آموزان',
      subtitle: `تعداد کل: ${data.summary.total} | حاضر: ${data.summary.present} | غایب: ${data.summary.absent} | تأخیر: ${data.summary.delay} | تعجیل: ${data.summary.rush}`,
      headers: ['تاریخ', 'دانش‌آموز', 'کلاس', 'درس', 'دبیر', 'ساعت', 'وضعیت', 'توجیه'],
      rows: data.rows.map((r) => [
        r.date ?? '',
        `${r.student.firstName} ${r.student.lastName}`,
        r.class.name,
        r.courseName,
        `${r.teacher.firstName} ${r.teacher.lastName}`,
        r.timeSlot.name,
        r.statusLabel,
        r.justification?.typeLabel ?? '-',
      ]),
    });
  }

  private todayUtc() {
    const iran = new Date(Date.now() + 3.5 * 3600 * 1000);
    const j = jalaali.toJalaali(
      iran.getUTCFullYear(),
      iran.getUTCMonth() + 1,
      iran.getUTCDate(),
    );
    const g = jalaali.toGregorian(j.jy, j.jm, j.jd);
    return new Date(Date.UTC(g.gy, g.gm - 1, g.gd));
  }
}
