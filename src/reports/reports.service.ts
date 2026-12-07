import { Injectable } from '@nestjs/common';
import { AttendanceStatus, Prisma, Role } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { AuthUser } from '../common/types/auth-user';
import * as jalaali from 'jalaali-js';
import { formatJalali, parseJalali } from '../common/utils/jalali';
import { classDateKey, firstStartByClassDate } from '../common/utils/first-course';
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
      const todayAbsences = await this.absentStudents({
        status: AttendanceStatus.ABSENT,
        date: this.todayUtc(),
        lesson: { teacherId: user.teacherId ?? '__none__' },
      });
      return { students: 0, teachers: 0, classes: 0, todayAbsences };
    }
    const [students, teachers, classes, todayAbsences] = await Promise.all([
      this.prisma.student.count(),
      this.prisma.teacher.count(),
      this.prisma.schoolClass.count(),
      this.absentStudents({ status: AttendanceStatus.ABSENT, date: this.todayUtc() }),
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
    const figures = params.status === AttendanceStatus.ABSENT ? await this.absenceFigures(where) : null;
    const mapped = rows.map((row) => ({
      id: row.id,
      date: formatJalali(row.date) ?? '',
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
      ids: [row.id],
      missedFirst: figures?.firstIds.has(row.id) ?? false,
    }));
    const listed = params.status === AttendanceStatus.ABSENT ? this.byStudentDay(mapped) : mapped;
    const absentRows = mapped.filter((row) => row.status === 'ABSENT');
    const summary = figures
      ? {
          total: listed.length,
          present: 0,
          absent: figures.absentStudents,
          delay: 0,
          rush: 0,
          justified: figures.justified,
          informed: figures.informed,
          absentStudents: figures.absentStudents,
          missedFirst: figures.missedFirst,
          courseAbsences: figures.courseAbsences,
        }
      : {
          total: listed.length,
          present: listed.filter((row) => row.status === 'PRESENT').length,
          absent: absentRows.length,
          delay: listed.filter((row) => row.status === 'DELAY').length,
          rush: listed.filter((row) => row.status === 'RUSH').length,
          justified: listed.filter((row) => row.justification).length,
          informed: listed.filter((row) => row.informed).length,
          absentStudents: new Set(absentRows.map((row) => row.student.id)).size,
          missedFirst: 0,
          courseAbsences: absentRows.length,
        };
    return { summary, rows: listed };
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
      'زنگ اول',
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
      `${r.teacher.firstName} ${r.teacher.lastName}`.trim(),
      r.timeSlot.startTime
        ? `${r.timeSlot.name} (${r.timeSlot.startTime}-${r.timeSlot.endTime})`
        : r.timeSlot.name,
      r.statusLabel,
      r.missedFirst ? 'نیامده' : '',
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
    const unjustified = data.summary.courseAbsences - data.summary.justified;
    const uninformed = data.summary.missedFirst - data.summary.informed;
    return buildPersianPdf({
      title: absence ? 'گزارش غیبت دانش‌آموزان' : 'گزارش حضور و غیاب دانش‌آموزان',
      subtitle: absence
        ? `بازه: ${range}${slot} | دانش‌آموز غایب: ${data.summary.absentStudents} | زنگ اول: ${data.summary.missedFirst} | تعداد غیبت: ${data.summary.courseAbsences} | توجیه‌شده: ${data.summary.justified} | توجیه‌نشده: ${unjustified} | اطلاع زنگ اول: ${data.summary.informed} | بدون اطلاع: ${uninformed}`
        : `بازه: ${range}${slot} | کل: ${data.summary.total} | حاضر: ${data.summary.present} | غایب: ${data.summary.absent} | تأخیر: ${data.summary.delay} | تعجیل: ${data.summary.rush}`,
      headers: ['تاریخ', 'دانش‌آموز', 'کلاس', 'درس', 'دبیر', 'ساعت', 'وضعیت', 'زنگ اول', 'توجیه', 'اطلاع'],
      rows: data.rows.map((r) => [
        r.date ?? '',
        `${r.student.firstName} ${r.student.lastName}`,
        r.class.name,
        r.courseName,
        `${r.teacher.firstName} ${r.teacher.lastName}`.trim(),
        r.timeSlot.startTime
          ? `${r.timeSlot.name} (${r.timeSlot.startTime}-${r.timeSlot.endTime})`
          : r.timeSlot.name,
        r.statusLabel,
        r.missedFirst ? 'نیامده' : '',
        r.justificationLabel,
        r.informedLabel,
      ]),
    });
  }

  private async absenceFigures(where: Prisma.AttendanceRecordWhereInput) {
    const rows = await this.prisma.attendanceRecord.findMany({
      where,
      select: {
        id: true,
        studentId: true,
        date: true,
        informedAt: true,
        justification: { select: { id: true } },
        classCycle: { select: { classId: true } },
        lesson: { select: { timeSlot: { select: { startTime: true } } } },
      },
    });
    const first = await firstStartByClassDate(
      this.prisma,
      rows.map((row) => row.classCycle.classId),
      rows.map((row) => row.date),
    );
    const students = new Set<string>();
    const firstDays = new Set<string>();
    const informedDays = new Set<string>();
    const firstIds = new Set<string>();
    let justified = 0;
    for (const row of rows) {
      students.add(row.studentId);
      if (row.justification) justified += 1;
      const start = first.get(classDateKey(row.classCycle.classId, row.date));
      if (!start || row.lesson.timeSlot.startTime !== start) continue;
      firstIds.add(row.id);
      const day = `${row.studentId}|${row.date.toISOString()}`;
      firstDays.add(day);
      if (row.informedAt) informedDays.add(day);
    }
    return {
      absentStudents: students.size,
      missedFirst: firstDays.size,
      courseAbsences: rows.length,
      justified,
      informed: informedDays.size,
      firstIds,
    };
  }

  private absentStudents(where: Prisma.AttendanceRecordWhereInput) {
    return this.prisma.attendanceRecord.groupBy({
      by: ['studentId'],
      where,
    }).then((groups) => groups.length);
  }

  private byStudentDay<T extends {
    id: string;
    date: string;
    student: { id: string };
    class: { name: string };
    courseName: string;
    teacher: { firstName: string; lastName: string };
    timeSlot: { name: string; startTime: string; endTime: string };
    justification: { type: string } | null;
    justificationLabel: string;
    informed: { channel: string | null } | null;
    informedLabel: string;
    ids: string[];
    missedFirst: boolean;
  }>(rows: T[]): T[] {
    const groups = new Map<string, T[]>();
    const order: string[] = [];
    for (const row of rows) {
      const key = `${row.student.id}|${row.date}`;
      const list = groups.get(key);
      if (!list) {
        groups.set(key, [row]);
        order.push(key);
      } else {
        list.push(row);
      }
    }
    return order.map((key) => this.mergeStudentDay(groups.get(key)!));
  }

  private mergeStudentDay<T extends {
    id: string;
    date: string;
    student: { id: string };
    class: { name: string };
    courseName: string;
    teacher: { firstName: string; lastName: string };
    timeSlot: { name: string; startTime: string; endTime: string };
    justification: { type: string } | null;
    justificationLabel: string;
    informed: { channel: string | null } | null;
    informedLabel: string;
    ids: string[];
    missedFirst: boolean;
  }>(rows: T[]): T {
    const first = rows[0];
    const courses = this.unique(rows.map((row) => row.courseName));
    const teachers = this.unique(rows.map((row) => `${row.teacher.firstName} ${row.teacher.lastName}`.trim()));
    const slots = this.unique(rows.map((row) => `${row.timeSlot.name} (${row.timeSlot.startTime}-${row.timeSlot.endTime})`));
    const classes = this.unique(rows.map((row) => row.class.name));
    const justified = rows.filter((row) => row.justification);
    const informed = rows.filter((row) => row.informed);
    const allInformed = informed.length === rows.length;
    const channels = this.unique(informed.map((row) => row.informedLabel));
    return {
      ...first,
      ids: rows.flatMap((row) => row.ids),
      class: { ...first.class, name: classes.join('، ') },
      courseName: courses.join('، '),
      teacher: teachers.length === 1
        ? first.teacher
        : { ...first.teacher, firstName: teachers.join('، '), lastName: '' },
      timeSlot: slots.length === 1
        ? first.timeSlot
        : { ...first.timeSlot, name: slots.join('، '), startTime: '', endTime: '' },
      justification: justified.length === rows.length ? first.justification : null,
      justificationLabel: justified.length === 0
        ? 'توجیه‌نشده'
        : justified.length === rows.length
          ? (this.unique(justified.map((row) => row.justificationLabel)).length === 1
            ? justified[0].justificationLabel
            : 'توجیه‌شده')
          : 'برخی دروس توجیه‌نشده',
      informed: allInformed ? first.informed : null,
      missedFirst: rows.some((row) => row.missedFirst),
      informedLabel: informed.length === 0
        ? 'اطلاع داده نشده'
        : allInformed
          ? (channels.length === 1 ? channels[0] : 'اطلاع داده شده')
          : 'برخی دروس اطلاع داده نشده',
    };
  }

  private unique(values: string[]) {
    return [...new Set(values.filter(Boolean))];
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
