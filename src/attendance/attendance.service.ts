import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { AttendanceStatus, Role } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { SmsService } from '../sms/sms.service';
import { AuthUser } from '../common/types/auth-user';
import { CyclesService } from '../cycles/cycles.service';
import { cycleDayForDate, formatJalali, parseJalali } from '../common/utils/jalali';
import { serializeStudent } from '../common/utils/serializers';
import { compareByLastName } from '../common/utils/persian-name';
import { JustificationDto, SaveAttendanceDto } from './dto/attendance.dto';
import { GradesService } from '../grades/grades.service';

@Injectable()
export class AttendanceService {
  constructor(
    private prisma: PrismaService,
    private sms: SmsService,
    private cyclesService: CyclesService,
    private grades: GradesService,
  ) {}

  async getSession(lessonId: string, dateStr: string, user: AuthUser) {
    const lesson = await this.prisma.lesson.findUnique({
      where: { id: lessonId },
      include: {
        teacher: true,
        timeSlot: true,
        classCycle: { include: { class: true, cycle: true } },
      },
    });
    if (!lesson) throw new NotFoundException('جلسه آموزشی یافت نشد');
    this.assertTeacherAccess(user, lesson.teacherId);
    const date = parseJalali(dateStr);
    await this.assertOpenSchoolDay(date, lesson);
    const enrollments = await this.prisma.classStudent.findMany({
      where: {
        classId: lesson.classCycle.classId,
        startDate: { lte: date },
        endDate: { gte: date },
      },
      include: { student: true },
    });
    enrollments.sort((a, b) => compareByLastName(a.student, b.student));
    const records = await this.prisma.attendanceRecord.findMany({
      where: { lessonId, date },
      include: { justification: true },
    });
    const byStudent = new Map(records.map((r) => [r.studentId, r]));
    const factors = await this.grades.dailyInputsForLesson(lessonId, dateStr);
    return {
      lesson: {
        id: lesson.id,
        courseName: lesson.courseName,
        teacher: lesson.teacher,
        timeSlot: lesson.timeSlot,
        class: lesson.classCycle.class,
      },
      date: formatJalali(date),
      students: enrollments.map((item) => {
        const record = byStudent.get(item.studentId);
        return {
          student: serializeStudent(item.student),
          attendance: record
            ? {
                id: record.id,
                status: record.status,
                smsNotifiedAt: record.smsNotifiedAt,
                justification: record.justification,
              }
            : null,
        };
      }),
      dailyFactors: factors.factors,
      factorGrades: factors.grades,
    };
  }

  async save(dto: SaveAttendanceDto, user: AuthUser) {
    const lesson = await this.prisma.lesson.findUnique({
      where: { id: dto.lessonId },
      include: { classCycle: { include: { cycle: true } }, timeSlot: true },
    });
    if (!lesson) throw new NotFoundException('جلسه آموزشی یافت نشد');
    this.assertTeacherAccess(user, lesson.teacherId);
    const date = parseJalali(dto.date);
    await this.assertOpenSchoolDay(date, lesson);
    await this.grades.saveDailyForLesson(user, dto.lessonId, dto.date, dto.factorGrades ?? []);
    const savedIds: string[] = [];
    for (const item of dto.records) {
      const record = await this.prisma.attendanceRecord.upsert({
        where: {
          studentId_lessonId_date: {
            studentId: item.studentId,
            lessonId: dto.lessonId,
            date,
          },
        },
        update: { status: item.status },
        create: {
          studentId: item.studentId,
          lessonId: dto.lessonId,
          classCycleId: lesson.classCycleId,
          date,
          status: item.status,
        },
      });
      savedIds.push(record.id);
      if (item.status === AttendanceStatus.PRESENT) {
        await this.prisma.justification.deleteMany({
          where: { attendanceRecordId: record.id },
        });
        await this.prisma.attendanceRecord.update({
          where: { id: record.id },
          data: { smsNotifiedAt: null, informedAt: null, informedChannel: null, informedNote: null },
        });
      }
    }
    return { success: true, count: savedIds.length };
  }

  async setJustification(attendanceId: string, dto: JustificationDto, user: AuthUser) {
    const record = await this.prisma.attendanceRecord.findUnique({
      where: { id: attendanceId },
      include: { lesson: true },
    });
    if (!record) throw new NotFoundException('رکورد حضور و غیاب یافت نشد');
    this.assertManager(user);
    if (record.status === AttendanceStatus.PRESENT) {
      throw new ForbiddenException('برای وضعیت حاضر نیاز به توجیه نیست');
    }
    return this.prisma.justification.upsert({
      where: { attendanceRecordId: attendanceId },
      update: { type: dto.type, note: dto.note?.trim() || null },
      create: {
        attendanceRecordId: attendanceId,
        type: dto.type,
        note: dto.note?.trim() || null,
      },
    });
  }

  async clearJustification(attendanceId: string, user: AuthUser) {
    this.assertManager(user);
    const record = await this.prisma.attendanceRecord.findUnique({ where: { id: attendanceId } });
    if (!record) throw new NotFoundException('رکورد حضور و غیاب یافت نشد');
    await this.prisma.justification.deleteMany({ where: { attendanceRecordId: attendanceId } });
    return { success: true };
  }

  async markCalled(attendanceId: string, note: string | undefined, user: AuthUser) {
    this.assertManager(user);
    const record = await this.findAbsence(attendanceId);
    return this.prisma.attendanceRecord.update({
      where: { id: record.id },
      data: {
        informedAt: new Date(),
        informedChannel: 'CALL',
        informedNote: note?.trim() || null,
      },
    });
  }

  async clearInformed(attendanceId: string, user: AuthUser) {
    this.assertManager(user);
    const record = await this.findAbsence(attendanceId);
    return this.prisma.attendanceRecord.update({
      where: { id: record.id },
      data: { smsNotifiedAt: null, informedAt: null, informedChannel: null, informedNote: null },
    });
  }

  private async findAbsence(attendanceId: string) {
    const record = await this.prisma.attendanceRecord.findUnique({ where: { id: attendanceId } });
    if (!record) throw new NotFoundException('رکورد حضور و غیاب یافت نشد');
    if (record.status !== AttendanceStatus.ABSENT) {
      throw new BadRequestException('فقط غیبت را می‌توان به ولی اطلاع داد');
    }
    return record;
  }

  async notifyUnjustifiedAbsences(lessonId: string, date: Date) {
    const records = await this.prisma.attendanceRecord.findMany({
      where: {
        lessonId,
        date,
        status: AttendanceStatus.ABSENT,
        justification: null,
        smsNotifiedAt: null,
      },
      include: {
        student: true,
        lesson: { include: { timeSlot: true, classCycle: { include: { class: true } } } },
      },
    });
    const results: Array<{ studentId: string; sent: boolean; reason?: string }> = [];
    for (const record of records) {
      const phone =
        record.student.fatherPhoneNumber ||
        record.student.motherPhoneNumber ||
        record.student.guardianPhone ||
        record.student.phoneNumber;
      const message = `ولی محترم، دانش‌آموز ${record.student.firstName} ${record.student.lastName} در تاریخ ${formatJalali(date)} در درس ${record.lesson.courseName} (${record.lesson.classCycle.class.name}) غایب بوده است.`;
      const result = await this.sms.send(phone, message);
      if (result.sent) {
        await this.prisma.attendanceRecord.update({
          where: { id: record.id },
          data: { smsNotifiedAt: new Date(), informedAt: new Date(), informedChannel: 'SMS' },
        });
      }
      results.push({ studentId: record.studentId, ...result });
    }
    return results;
  }

  private async assertOpenSchoolDay(
    date: Date,
    lesson: {
      cycleDay: number;
      startDate: Date;
      endDate: Date;
      timeSlot: { cycleDay: number };
      classCycle: { startDate: Date; startCycleDay: number; cycle: { dayCount: number } };
    },
  ) {
    const closed = await this.cyclesService.findExceptionForDate(date);
    if (closed) {
      throw new BadRequestException(
        `این تاریخ به دلیل «${closed.title}» تعطیل است و امکان ثبت حضور وجود ندارد`,
      );
    }
    const cycleDay = cycleDayForDate(
      lesson.classCycle.startDate,
      lesson.classCycle.startCycleDay,
      lesson.classCycle.cycle.dayCount,
      date,
    );
    if (cycleDay !== lesson.cycleDay || lesson.timeSlot.cycleDay !== cycleDay) {
      throw new BadRequestException('این درس در تاریخ انتخاب‌شده برگزار نمی‌شود');
    }
    if (
      date.getTime() < lesson.startDate.getTime() ||
      date.getTime() > lesson.endDate.getTime()
    ) {
      throw new BadRequestException(
        `این درس فقط از ${formatJalali(lesson.startDate)} تا ${formatJalali(lesson.endDate)} برگزار می‌شود`,
      );
    }
  }

  private assertManager(user: AuthUser) {
    if (user.role !== Role.ADMIN) {
      throw new ForbiddenException('فقط مدیر می‌تواند توجیه ثبت کند');
    }
  }

  private assertTeacherAccess(user: AuthUser, teacherId: string) {
    if (user.role === Role.TEACHER && user.teacherId !== teacherId) {
      throw new ForbiddenException('دسترسی به این جلسه برای شما مجاز نیست');
    }
  }
}
