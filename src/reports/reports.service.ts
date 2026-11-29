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
    if (user.role === Role.TEACHER) {
      const todayAbsences = await this.prisma.attendanceRecord.count({
        where: {
          status: AttendanceStatus.ABSENT,
          date: this.todayUtc(),
          lesson: { teacherId: user.teacherId ?? '__none__' },
        },
      });
      return { students: 0, teachers: 0, classes: 0, todayAbsences };
    }
    const [students, teachers, classes, todayAbsences] = await Promise.all([
      this.prisma.student.count(),
      this.prisma.teacher.count(),
      this.prisma.schoolClass.count(),
      this.prisma.attendanceRecord.count({
        where: { status: AttendanceStatus.ABSENT, date: this.todayUtc() },
      }),
    ]);
    return { students, teachers, classes, todayAbsences };
  }

  async reportOptions(user: AuthUser) {
    const teacherLesson =
      user.role === Role.TEACHER
        ? { teacherId: user.teacherId ?? '__none__' }
        : undefined;
    const [students, slots] = await Promise.all([
      this.prisma.student.findMany({
        where: teacherLesson
          ? {
              classes: {
                some: {
                  class: {
                    classCycles: {
                      some: { lessons: { some: teacherLesson } },
                    },
                  },
                },
              },
            }
          : {},
        orderBy: [{ lastName: 'asc' }, { firstName: 'asc' }],
        select: {
          id: true,
          firstName: true,
          lastName: true,
          nationalCode: true,
          studentNumber: true,
        },
        take: 3000,
      }),
      this.prisma.timeSlot.findMany({
        where: teacherLesson ? { lessons: { some: teacherLesson } } : {},
        orderBy: [{ order: 'asc' }, { name: 'asc' }],
        select: { name: true, startTime: true, endTime: true, order: true },
      }),
    ]);
    const seen = new Set<string>();
    const timeSlots: Array<{ name: string; startTime: string; endTime: string; order: number }> = [];
    for (const slot of slots) {
      const key = `${slot.name}|${slot.startTime}|${slot.endTime}`;
      if (seen.has(key)) continue;
      seen.add(key);
      timeSlots.push(slot);
    }
    return { students, timeSlots };
  }

  async attendance(params: {
    from?: string;
    to?: string;
    classId?: string;
    teacherId?: string;
    studentId?: string;
    courseName?: string;
    timeSlotName?: string;
    status?: AttendanceStatus;
    justified?: 'true' | 'false';
    informed?: 'true' | 'false';
    user: AuthUser;
  }) {
    const where: Prisma.AttendanceRecordWhereInput = {};
    if (params.from || params.to) {
      where.date = {};
      if (params.from) where.date.gte = parseJalali(params.from);
      if (params.to) where.date.lte = parseJalali(params.to);
    }
    if (params.studentId) where.studentId = params.studentId;
    if (params.status) where.status = params.status;
    if (params.justified === 'false' && !params.status) where.status = { not: AttendanceStatus.PRESENT };
    if (params.justified === 'true') where.justification = { isNot: null };
    if (params.justified === 'false') where.justification = { is: null };
    if (params.informed === 'true') where.informedAt = { not: null };
    if (params.informed === 'false') where.informedAt = null;
    where.lesson = {};
    if (params.courseName) {
      where.lesson.courseName = { contains: params.courseName, mode: 'insensitive' };
    }
    if (params.timeSlotName) {
      where.lesson.timeSlot = { name: params.timeSlotName };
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
      take: 2000,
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
      justificationLabel: row.status === 'PRESENT'
        ? '—'
        : row.justification ? JUST_FA[row.justification.type] : 'توجیه‌نشده',
      informed: row.informedAt
        ? { channel: row.informedChannel, note: row.informedNote }
        : null,
      informedLabel: row.status !== 'ABSENT'
        ? '—'
        : row.informedChannel === 'CALL'
          ? 'تماس'
          : row.informedChannel === 'SMS'
            ? 'پیامک'
            : 'اطلاع داده نشده',
    }));
    const summary = {
      total: mapped.length,
      present: mapped.filter((r) => r.status === 'PRESENT').length,
      absent: mapped.filter((r) => r.status === 'ABSENT').length,
      delay: mapped.filter((r) => r.status === 'DELAY').length,
      rush: mapped.filter((r) => r.status === 'RUSH').length,
      justified: mapped.filter((r) => r.justification).length,
      informed: mapped.filter((r) => r.informed).length,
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
      'اطلاع به ولی',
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
      r.justificationLabel,
      r.informedLabel,
    ]);
    const absence = params.status === AttendanceStatus.ABSENT;
    return createWorkbookBuffer(
      absence ? 'گزارش غیبت' : 'گزارش حضور و غیاب',
      headers,
      rows,
    );
  }

  async attendancePdf(params: Parameters<ReportsService['attendance']>[0]) {
    const data = await this.attendance(params);
    const range = [params.from, params.to].filter(Boolean).join(' تا ') || 'همه تاریخ‌ها';
    const slot = params.timeSlotName ? ` | ساعت: ${params.timeSlotName}` : '';
    const absence = params.status === AttendanceStatus.ABSENT;
    const unjustified = data.rows.filter((r) => r.status === 'ABSENT' && !r.justification).length;
    const uninformed = data.rows.filter((r) => r.status === 'ABSENT' && !r.informed).length;
    return buildPersianPdf({
      title: absence ? 'گزارش غیبت دانش‌آموزان' : 'گزارش حضور و غیاب دانش‌آموزان',
      subtitle: absence
        ? `بازه: ${range}${slot} | غایب: ${data.summary.absent} | توجیه‌شده: ${data.summary.justified} | توجیه‌نشده: ${unjustified} | اطلاع داده شده: ${data.summary.informed} | اطلاع داده نشده: ${uninformed}`
        : `بازه: ${range}${slot} | کل: ${data.summary.total} | حاضر: ${data.summary.present} | غایب: ${data.summary.absent} | تأخیر: ${data.summary.delay} | تعجیل: ${data.summary.rush}`,
      headers: ['تاریخ', 'دانش‌آموز', 'کلاس', 'درس', 'دبیر', 'ساعت', 'وضعیت', 'توجیه', 'اطلاع'],
      rows: data.rows.map((r) => [
        r.date ?? '',
        `${r.student.firstName} ${r.student.lastName}`,
        r.class.name,
        r.courseName,
        `${r.teacher.firstName} ${r.teacher.lastName}`,
        `${r.timeSlot.name} (${r.timeSlot.startTime}-${r.timeSlot.endTime})`,
        r.statusLabel,
        r.justificationLabel,
        r.informedLabel,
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
