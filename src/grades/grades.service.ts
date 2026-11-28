import {
  BadRequestException,
  ForbiddenException,
  HttpException,
  Injectable,
  NotFoundException,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import {
  FactorKind,
  FactorOperation,
  FactorPeriod,
  Prisma,
  Role,
} from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { ManagerFactorsService } from './manager-factors.service';
import { AuthUser } from '../common/types/auth-user';
import {
  cycleDayForDate,
  diffUtcDays,
  formatJalali,
  jalaliMonthBounds,
  parseJalali,
  previousJalaliMonth,
} from '../common/utils/jalali';
import { compareByLastName } from '../common/utils/persian-name';
import { createWorkbookBuffer, createWorkbookSheets } from '../common/utils/excel';
import { buildPersianPdf } from '../common/utils/persian-pdf';
import {
  CalculateFactorsDto,
  DailyGradeDto,
  SaveFactorGradesDto,
  UpsertFactorDto,
} from './dto/grade.dto';

const DEFAULT_FACTOR_NAME = 'نمره ی ماهانه';
const OPS_TWO = new Set<FactorOperation>([
  FactorOperation.SUBTRACT,
  FactorOperation.MULTIPLY,
  FactorOperation.DIVIDE,
]);
const OPS_BATCH = new Set<FactorOperation>([FactorOperation.SUM, FactorOperation.AVERAGE]);

type FactorRecord = Prisma.GradeFactorGetPayload<{
  include: {
    sources: { include: { source: true }; orderBy: { position: 'asc' } };
    dates: { orderBy: { date: 'asc' } };
  };
}>;

@Injectable()
export class GradesService implements OnModuleInit, OnModuleDestroy {
  private timer: NodeJS.Timeout | null = null;

  constructor(private prisma: PrismaService, private managerFactors: ManagerFactorsService) {}

  onModuleInit() {
    this.closePreviousMonthIfNeeded().catch(() => undefined);
    this.timer = setInterval(() => {
      this.closePreviousMonthIfNeeded().catch(() => undefined);
    }, 60 * 60 * 1000);
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  async listCourses(user: AuthUser) {
    await this.assertTeacherLinked(user);
    const lessons = await this.prisma.lesson.findMany({
      where: user.role === Role.TEACHER ? { teacherId: user.teacherId ?? '__none__' } : {},
      include: { classCycle: { include: { class: true } } },
      orderBy: { courseName: 'asc' },
    });
    const seen = new Set<string>();
    const courses: Array<{ classId: string; className: string; courseName: string }> = [];
    for (const lesson of lessons) {
      const classId = lesson.classCycle.classId;
      const key = `${classId}:${lesson.courseName}`;
      if (seen.has(key)) continue;
      seen.add(key);
      courses.push({
        classId,
        className: lesson.classCycle.class.name,
        courseName: lesson.courseName,
      });
    }
    courses.sort((a, b) => a.className.localeCompare(b.className, 'fa') || a.courseName.localeCompare(b.courseName, 'fa'));
    return courses;
  }

  async sheet(user: AuthUser, classId: string, courseName: string, month: string) {
    await this.assertCourseAccess(user, classId, courseName);
    const bounds = this.month(month);
    await this.ensureDefault(classId, courseName);
    const factors = await this.factorsOf(classId, courseName);
    const students = await this.studentsOf(classId, bounds.start, bounds.end);
    const entries = await this.prisma.gradeEntry.findMany({
      where: {
        factorId: { in: factors.map((factor) => factor.id) },
        studentId: { in: students.map((student) => student.id) },
        OR: [{ periodKey: bounds.key }, { periodKey: { startsWith: `${bounds.key}/` } }],
      },
    });
    return {
      month: bounds.key,
      factors: factors.map((factor) => this.serializeFactor(factor, user)),
      students: students.map((student) => ({
        id: student.id,
        firstName: student.firstName,
        lastName: student.lastName,
        nationalCode: student.nationalCode,
        grades: Object.fromEntries(factors.map((factor) => {
          const mine = entries.filter((entry) => entry.factorId === factor.id && entry.studentId === student.id);
          if (factor.period !== FactorPeriod.MONTHLY) {
            const samples = mine
              .filter((entry) => entry.periodKey.startsWith(`${bounds.key}/`))
              .map((entry) => ({ periodKey: entry.periodKey, value: this.num(entry.value) }));
            const values = samples.map((sample) => sample.value);
            const average = values.length
              ? this.round2(values.reduce((sum, value) => sum + value, 0) / values.length)
              : null;
            return [factor.id, { value: average, count: values.length, samples, calculated: true, editable: false }];
          }
          const entry = mine.find((item) => item.periodKey === bounds.key);
          return [factor.id, {
            value: entry ? this.num(entry.value) : null,
            count: entry ? 1 : 0,
            calculated: entry?.calculated ?? factor.kind === FactorKind.CALCULATED,
            editable: factor.kind === FactorKind.INPUT,
          }];
        })),
      })),
    };
  }

  async dailySheet(user: AuthUser, classId: string, courseName: string, month: string, date?: string, period: FactorPeriod = FactorPeriod.DAILY) {
    await this.assertCourseAccess(user, classId, courseName);
    if (period === FactorPeriod.MONTHLY) throw new BadRequestException('دوره نمره نامعتبر است');
    const bounds = this.month(month);
    const factors = (await this.factorsOf(classId, courseName)).filter((factor) => factor.period === period);
    const inputs = factors.filter((factor) => factor.kind === FactorKind.INPUT);
    const lessons = await this.prisma.lesson.findMany({
      where: {
        courseName,
        classCycle: { classId },
        ...(user.role === Role.TEACHER ? { teacherId: user.teacherId ?? '__none__' } : {}),
      },
      include: { classCycle: { include: { cycle: true } }, timeSlot: true },
    });
    const closed = await this.prisma.calendarException.findMany({
      where: { startDate: { lte: bounds.end }, endDate: { gte: bounds.start } },
      select: { startDate: true, endDate: true },
    });
    const dates: string[] = [];
    if (period === FactorPeriod.OCCASIONAL) {
      dates.push(...new Set(factors.flatMap((factor) => factor.dates.map((item) => item.date)).filter((item) => item.startsWith(`${bounds.key}/`))));
      dates.sort();
    } else {
      const length = diffUtcDays(bounds.start, bounds.end) + 1;
      for (let offset = 0; offset < length; offset += 1) {
        const day = new Date(bounds.start.getTime() + offset * 86400000);
        const time = day.getTime();
        if (closed.some((row) => row.startDate.getTime() <= time && row.endDate.getTime() >= time)) continue;
        const held = lessons.some((lesson) => {
          if (time < lesson.startDate.getTime() || time > lesson.endDate.getTime()) return false;
          if (time < lesson.classCycle.startDate.getTime() || time > lesson.classCycle.endDate.getTime()) return false;
          const cycleDay = cycleDayForDate(
            lesson.classCycle.startDate,
            lesson.classCycle.startCycleDay,
            lesson.classCycle.cycle.dayCount,
            day,
          );
          return lesson.cycleDay === cycleDay && lesson.timeSlot.cycleDay === cycleDay;
        });
        if (held) dates.push(formatJalali(day) as string);
      }
    }
    if (period === FactorPeriod.OCCASIONAL && date && !dates.includes(date)) {
      throw new BadRequestException('این تاریخ برای عامل‌های موردی این کلاس و درس ثبت نشده است');
    }
    const selected = date && dates.includes(date) ? date : dates[0] ?? null;
    const day = selected ? parseJalali(selected) : null;
    const students = day ? await this.studentsOf(classId, day, day) : [];
    const entries = selected && inputs.length && students.length
      ? await this.prisma.gradeEntry.findMany({
        where: {
          factorId: { in: inputs.map((factor) => factor.id) },
          studentId: { in: students.map((student) => student.id) },
          periodKey: selected,
        },
      })
      : [];
    return {
      month: bounds.key,
      dates,
      date: selected,
      factors: factors.map((factor) => this.serializeFactor(factor, user)),
      students: students.map((student) => ({
        id: student.id,
        firstName: student.firstName,
        lastName: student.lastName,
        nationalCode: student.nationalCode,
        grades: Object.fromEntries(factors.map((factor) => {
          const entry = entries.find((item) => item.factorId === factor.id && item.studentId === student.id);
          return [factor.id, entry ? this.num(entry.value) : null];
        })),
      })),
    };
  }

  async create(user: AuthUser, dto: UpsertFactorDto) {
    const classIds = this.targetClassIds(user, dto);
    const courseName = dto.courseName.trim();
    const name = dto.name.trim();
    if (user.role === Role.TEACHER && name === DEFAULT_FACTOR_NAME) {
      throw new ForbiddenException('نمره ماهانه عامل مدیر است و فقط مدیر آن را تعریف می‌کند');
    }
    if (name === DEFAULT_FACTOR_NAME && dto.period !== FactorPeriod.MONTHLY) {
      throw new BadRequestException('نمره ماهانه مدیر فقط به‌صورت ماهانه تعریف می‌شود');
    }
    const sourceNames = await this.sourceNames(dto);
    const prepared: Array<{ classId: string; className: string; sources: Array<{ sourceId: string; position: number }>; existingId: string | null }> = [];
    for (const classId of classIds) {
      const className = await this.classLabel(classId);
      try {
        await this.assertCourseAccess(user, classId, courseName);
        const existing = await this.prisma.gradeFactor.findFirst({
          where: { classId, courseName, name },
        });
        if (existing && name !== DEFAULT_FACTOR_NAME) {
          throw new BadRequestException('عاملی با این نام در این کلاس وجود دارد');
        }
        const sources = await this.sourcesForClass(classId, courseName, sourceNames);
        await this.validatedSources({ ...dto, classId, courseName, sources }, existing?.id ?? null);
        prepared.push({ classId, className, sources, existingId: existing?.id ?? null });
      } catch (error) {
        if (classIds.length === 1) throw error;
        throw new BadRequestException(`کلاس ${className}: ${this.errorText(error)}`);
      }
    }
    const ids = await this.prisma.$transaction(async (tx) => {
      const written: string[] = [];
      for (const item of prepared) {
        written.push(await this.writeFactor(tx, user, { ...dto, classId: item.classId }, item.sources, item.existingId));
      }
      return written;
    });
    const created = await this.factorOrThrow(ids[0]);
    return {
      ...this.serializeFactor(created, user),
      appliedClasses: prepared.map((item) => item.className),
    };
  }

  async update(user: AuthUser, id: string, dto: UpsertFactorDto) {
    const current = await this.factorOrThrow(id);
    await this.assertCourseAccess(user, current.classId, current.courseName);
    if (current.managerFactorId && user.role === Role.ADMIN) {
      throw new BadRequestException('عامل مدیر از صفحه عوامل مدیر ویرایش می‌شود');
    }
    const converting = user.role === Role.TEACHER && current.definedBy === Role.ADMIN;
    if (converting) this.assertTeacherCalculates(current, dto);
    else this.assertCanEdit(user, current);
    if (current.classId !== dto.classId || current.courseName !== dto.courseName.trim()) {
      throw new BadRequestException('کلاس یا درس عامل قابل تغییر نیست');
    }
    if (current.isDefault && dto.name.trim() !== current.name) {
      throw new BadRequestException('نام عامل پیش‌فرض قابل تغییر نیست');
    }
    const sources = await this.validatedSources(converting ? { ...dto, period: current.period, name: current.name, eventDates: current.dates.map((item) => item.date), minGrade: this.optionalNum(current.minGrade), maxGrade: this.optionalNum(current.maxGrade) } : dto, id);
    const nextDates = (converting ? current.period : dto.period) === FactorPeriod.OCCASIONAL
      ? (converting ? current.dates.map((item) => item.date) : this.normalizeDates(dto.eventDates))
      : [];
    await this.prisma.$transaction(async (tx) => {
      await this.replaceGradeDates(tx, id, nextDates);
      await tx.gradeFactorSource.deleteMany({ where: { factorId: id } });
      await tx.gradeFactor.update({
        where: { id },
        data: {
          name: converting || current.isDefault ? current.name : dto.name.trim(),
          description: converting ? current.description : dto.description?.trim() || null,
          period: converting || current.isDefault ? current.period : dto.period,
          kind: dto.kind,
          minGrade: converting ? current.minGrade : dto.minGrade ?? null,
          maxGrade: converting ? current.maxGrade : dto.maxGrade ?? null,
          operation: dto.kind === FactorKind.CALCULATED ? dto.operation : null,
          scaleToMax: dto.operation === FactorOperation.SCALE ? dto.scaleToMax : null,
          ...(converting ? { teacherCalculated: dto.kind === FactorKind.CALCULATED } : {}),
          sources: { create: sources },
        },
      });
    });
    const updated = await this.factorOrThrow(id);
    return this.serializeFactor(updated, user);
  }

  async setEventDates(user: AuthUser, id: string, eventDates: string[]) {
    const current = await this.factorOrThrow(id);
    await this.assertCourseAccess(user, current.classId, current.courseName);
    if (current.period !== FactorPeriod.OCCASIONAL) {
      throw new BadRequestException('فقط عامل موردی برای این کلاس و درس تاریخ دارد');
    }
    if (current.managerFactor?.classId && current.managerFactor.courseName) {
      throw new BadRequestException('تاریخ‌های این عامل از صفحه عوامل مدیر ثبت می‌شود');
    }
    const dates = this.normalizeDates(eventDates);
    if (!dates.length) throw new BadRequestException('حداقل یک تاریخ برای عامل موردی این کلاس و درس لازم است');
    await this.prisma.$transaction(async (tx) => {
      await this.replaceGradeDates(tx, id, dates);
    });
    return this.serializeFactor(await this.factorOrThrow(id), user);
  }

  async remove(user: AuthUser, id: string) {
    const current = await this.factorOrThrow(id);
    await this.assertCourseAccess(user, current.classId, current.courseName);
    this.assertCanEdit(user, current);
    if (current.managerFactorId) {
      throw new BadRequestException('عامل مدیر از صفحه عوامل مدیر حذف می‌شود');
    }
    if (current.isDefault) {
      throw new BadRequestException('عامل پیش‌فرض ماهانه قابل حذف نیست');
    }
    const [grades, used] = await Promise.all([
      this.prisma.gradeEntry.count({ where: { factorId: id } }),
      this.prisma.gradeFactorSource.count({ where: { sourceId: id } }),
    ]);
    if (grades > 0) {
      throw new BadRequestException('برای این عامل نمره ثبت شده و قابل حذف نیست');
    }
    if (used > 0) {
      throw new BadRequestException('این عامل در فرمول عامل دیگری استفاده شده و قابل حذف نیست');
    }
    await this.prisma.gradeFactor.delete({ where: { id } });
    return { success: true };
  }

  async saveEntries(user: AuthUser, dto: SaveFactorGradesDto) {
    const factor = await this.factorOrThrow(dto.factorId);
    await this.assertCourseAccess(user, factor.classId, factor.courseName);
    this.assertPeriodKey(factor.period, dto.periodKey);
    await this.writeGrades(factor, dto.periodKey, dto.entries, factor.kind === FactorKind.CALCULATED);
    return { success: true };
  }

  async saveDailyForLesson(user: AuthUser, lessonId: string, dateStr: string, grades: DailyGradeDto[]) {
    if (!grades?.length) return;
    const lesson = await this.prisma.lesson.findUnique({
      where: { id: lessonId },
      include: { classCycle: true },
    });
    if (!lesson) throw new NotFoundException('جلسه آموزشی یافت نشد');
    if (user.role === Role.TEACHER && user.teacherId !== lesson.teacherId) {
      throw new ForbiddenException('دسترسی به این جلسه برای شما مجاز نیست');
    }
    const date = parseJalali(dateStr);
    await this.ensureDefault(lesson.classCycle.classId, lesson.courseName);
    const factors = await this.prisma.gradeFactor.findMany({
      where: {
        classId: lesson.classCycle.classId,
        courseName: lesson.courseName,
        period: FactorPeriod.DAILY,
      },
    });
    const byId = new Map(factors.map((factor) => [factor.id, factor]));
    const grouped = new Map<string, DailyGradeDto[]>();
    for (const grade of grades) {
      const factor = byId.get(grade.factorId);
      if (!factor) throw new BadRequestException('عامل روزانه این درس یافت نشد');
      const list = grouped.get(grade.factorId) ?? [];
      list.push(grade);
      grouped.set(grade.factorId, list);
    }
    const periodKey = formatJalali(date) as string;
    for (const [factorId, entries] of grouped) {
      const factor = byId.get(factorId)!;
      await this.writeGrades(factor, periodKey, entries, factor.kind === FactorKind.CALCULATED);
    }
  }

  async dailyInputsForLesson(lessonId: string, dateStr: string) {
    const lesson = await this.prisma.lesson.findUnique({
      where: { id: lessonId },
      include: { classCycle: true },
    });
    if (!lesson) return { factors: [], grades: [] };
    await this.ensureDefault(lesson.classCycle.classId, lesson.courseName);
    const factors = await this.prisma.gradeFactor.findMany({
      where: {
        classId: lesson.classCycle.classId,
        courseName: lesson.courseName,
        period: FactorPeriod.DAILY,
      },
      include: { sources: { orderBy: { position: 'asc' } } },
      orderBy: { name: 'asc' },
    });
    const inputs = factors.filter((factor) => factor.kind === FactorKind.INPUT);
    const periodKey = formatJalali(parseJalali(dateStr)) as string;
    const grades = inputs.length
      ? await this.prisma.gradeEntry.findMany({
        where: { factorId: { in: inputs.map((factor) => factor.id) }, periodKey },
      })
      : [];
    return {
      factors: factors.map((factor) => ({
        id: factor.id,
        name: factor.name,
        description: factor.description,
        minGrade: this.optionalNum(factor.minGrade),
        maxGrade: this.optionalNum(factor.maxGrade),
        period: factor.period,
        kind: factor.kind,
        operation: factor.operation,
        scaleToMax: factor.scaleToMax == null ? null : this.num(factor.scaleToMax),
        sources: factor.sources.map((source) => ({ sourceId: source.sourceId, position: source.position })),
      })),
      grades: grades.map((grade) => ({
        factorId: grade.factorId,
        studentId: grade.studentId,
        value: this.num(grade.value),
      })),
    };
  }

  async calculate(user: AuthUser, dto: CalculateFactorsDto) {
    await this.assertCourseAccess(user, dto.classId, dto.courseName);
    const bounds = this.month(dto.month);
    return this.calculateCourse(dto.classId, dto.courseName, bounds.key);
  }

  async exportExcel(user: AuthUser, classId: string, courseName: string, month: string, period: string) {
    const table = await this.periodExport(user, classId, courseName, month, this.exportPeriod(period), false);
    const title = period === FactorPeriod.DAILY ? 'عوامل روزانه' : period === FactorPeriod.OCCASIONAL ? 'عوامل موردی' : 'عوامل ماهانه';
    return createWorkbookBuffer(title, table.headers, table.rows);
  }

  async exportStudentExcel(user: AuthUser, classId: string, month: string, studentId?: string) {
    const report = await this.studentReport(user, classId, month, studentId);
    return createWorkbookSheets(report.students.map((student) => ({
      name: `${student.lastName} ${student.firstName}`,
      headers: ['کلاس', 'ماه', 'درس', 'عامل', 'تعریف', 'نمره'],
      rows: student.rows.map((row) => [report.className, report.month, row.courseName, row.factorName, row.owner, row.value]),
    })));
  }

  async exportStudentPdf(user: AuthUser, classId: string, month: string, studentId?: string) {
    const report = await this.studentReport(user, classId, month, studentId);
    const single = report.students.length === 1 ? report.students[0] : null;
    return buildPersianPdf({
      title: single ? `کارنامه ${single.firstName} ${single.lastName}` : 'کارنامه دانش‌آموزان',
      subtitle: `${report.className} · ${report.month}`,
      headers: single ? ['درس', 'عامل', 'تعریف', 'نمره'] : ['دانش‌آموز', 'درس', 'عامل', 'تعریف', 'نمره'],
      rows: single
        ? single.rows.map((row) => [row.courseName, row.factorName, row.owner, row.value])
        : report.students.flatMap((student) => student.rows.map((row) => [
          `${student.firstName} ${student.lastName}`,
          row.courseName,
          row.factorName,
          row.owner,
          row.value,
        ])),
    });
  }

  async exportPdf(user: AuthUser, classId: string, courseName: string, month: string, period: string) {
    const selected = this.exportPeriod(period);
    const table = await this.periodExport(user, classId, courseName, month, selected, true);
    const course = (await this.listCourses(user)).find((item) => item.classId === classId && item.courseName === courseName);
    const title = selected === FactorPeriod.DAILY ? 'عوامل روزانه' : selected === FactorPeriod.OCCASIONAL ? 'عوامل موردی' : 'عوامل ماهانه';
    return buildPersianPdf({
      title: `${title} ${courseName}`,
      subtitle: `${course?.className ?? ''} · ${month}`,
      headers: table.headers,
      rows: table.rows,
    });
  }

  private exportPeriod(period: string): FactorPeriod {
    if (period === FactorPeriod.DAILY || period === FactorPeriod.OCCASIONAL || period === FactorPeriod.MONTHLY) return period;
    throw new BadRequestException('دوره خروجی را مشخص کنید');
  }

  private async periodExport(user: AuthUser, classId: string, courseName: string, month: string, period: FactorPeriod, blank: boolean) {
    const bounds = this.month(month);
    await this.ensureDefault(classId, courseName);
    const factors = (await this.factorsOf(classId, courseName)).filter((factor) => factor.period === period);
    const students = await this.studentsOf(classId, bounds.start, bounds.end);
    const empty = blank ? '-' : '';
    if (period === FactorPeriod.MONTHLY) {
      const entries = factors.length
        ? await this.prisma.gradeEntry.findMany({
          where: { factorId: { in: factors.map((factor) => factor.id) }, studentId: { in: students.map((student) => student.id) }, periodKey: bounds.key },
        })
        : [];
      return {
        headers: ['نام', 'نام خانوادگی', ...factors.map((factor) => factor.name)],
        rows: students.map((student) => [
          student.firstName,
          student.lastName,
          ...factors.map((factor) => {
            const entry = entries.find((item) => item.factorId === factor.id && item.studentId === student.id);
            return entry ? String(this.num(entry.value)) : empty;
          }),
        ]),
      };
    }
    const dates = (await this.dailySheet(user, classId, courseName, bounds.key, undefined, period)).dates;
    const entries = factors.length && dates.length
      ? await this.prisma.gradeEntry.findMany({
        where: { factorId: { in: factors.map((factor) => factor.id) }, studentId: { in: students.map((student) => student.id) }, periodKey: { in: dates } },
      })
      : [];
    const rows: string[][] = [];
    for (const student of students) {
      for (const date of dates) {
        rows.push([
          student.firstName,
          student.lastName,
          date,
          ...factors.map((factor) => {
            if (period === FactorPeriod.OCCASIONAL && !factor.dates.some((item) => item.date === date)) return empty;
            const entry = entries.find((item) => item.factorId === factor.id && item.studentId === student.id && item.periodKey === date);
            return entry ? String(this.num(entry.value)) : empty;
          }),
        ]);
      }
    }
    return { headers: ['نام', 'نام خانوادگی', 'تاریخ', ...factors.map((factor) => factor.name)], rows };
  }

  async closePreviousMonthIfNeeded() {
    const month = previousJalaliMonth(new Date());
    const closed = await this.prisma.factorMonthClose.findUnique({ where: { month } });
    if (closed) return;
    await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`grade-month:${month}`}))`;
      const again = await tx.factorMonthClose.findUnique({ where: { month } });
      if (again) return;
      const courses = await tx.gradeFactor.findMany({
        distinct: ['classId', 'courseName'],
        select: { classId: true, courseName: true },
      });
      for (const course of courses) {
        await this.calculateCourse(course.classId, course.courseName, month, tx);
      }
      await tx.factorMonthClose.create({ data: { month } });
    }, { timeout: 60_000 });
  }

  private async calculateCourse(
    classId: string,
    courseName: string,
    month: string,
    outer?: Prisma.TransactionClient,
  ) {
    const bounds = this.month(month);
    await this.ensureDefault(classId, courseName);
    const run = async (tx: Prisma.TransactionClient) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`grade:${classId}:${courseName}:${bounds.key}`}))`;
      const factors = await tx.gradeFactor.findMany({
        where: { classId, courseName },
        include: { sources: { include: { source: true }, orderBy: { position: 'asc' } }, dates: { orderBy: { date: 'asc' } } },
      });
      if (!factors.length) return { month: bounds.key, written: 0, skipped: [] as Array<{ student: string; factor: string; reason: string }> };
      const order = this.calculationOrder(factors);
      const students = await this.studentsOf(classId, bounds.start, bounds.end, tx);
      const entries = await tx.gradeEntry.findMany({
        where: {
          factorId: { in: factors.map((factor) => factor.id) },
          studentId: { in: students.map((student) => student.id) },
          OR: [{ periodKey: bounds.key }, { periodKey: { startsWith: `${bounds.key}/` } }],
        },
      });
      await tx.$queryRaw`SELECT id FROM "GradeEntry" WHERE "factorId" IN (${Prisma.join(factors.map((factor) => factor.id))}) AND ("periodKey" = ${bounds.key} OR "periodKey" LIKE ${`${bounds.key}/%`}) FOR UPDATE`;
      const skipped: Array<{ student: string; factor: string; reason: string }> = [];
      let written = 0;
      const memory = new Map<string, number>();
      const keyOf = (factorId: string, studentId: string, periodKey: string) => `${factorId}:${studentId}:${periodKey}`;
      for (const entry of entries) {
        memory.set(keyOf(entry.factorId, entry.studentId, entry.periodKey), this.num(entry.value));
      }
      const dailyDates = new Set<string>();
      const byId = new Map(factors.map((factor) => [factor.id, factor]));
      for (const entry of entries) {
        const owner = byId.get(entry.factorId);
        if (owner?.period === FactorPeriod.DAILY && entry.periodKey.startsWith(`${bounds.key}/`)) {
          dailyDates.add(entry.periodKey);
        }
      }
      for (const factor of order) {
        const periodKeys = factor.period === FactorPeriod.MONTHLY
          ? [bounds.key]
          : factor.period === FactorPeriod.OCCASIONAL
            ? factor.dates.map((item) => item.date).filter((item) => item.startsWith(`${bounds.key}/`))
            : [...dailyDates];
        for (const periodKey of periodKeys) {
          for (const student of students) {
            try {
              const value = this.evaluate(
                factor,
                student.id,
                bounds.key,
                factors,
                memory,
                factor.period === FactorPeriod.MONTHLY ? undefined : periodKey,
              );
              memory.set(keyOf(factor.id, student.id, periodKey), value);
              await tx.gradeEntry.upsert({
                where: {
                  factorId_studentId_periodKey: {
                    factorId: factor.id,
                    studentId: student.id,
                    periodKey,
                  },
                },
                update: { value, calculated: true },
                create: {
                  factorId: factor.id,
                  studentId: student.id,
                  periodKey,
                  value,
                  calculated: true,
                },
              });
              written += 1;
            } catch (error) {
              if (error instanceof MissingValue) {
                skipped.push({
                  student: `${student.firstName} ${student.lastName}`,
                  factor: factor.name,
                  reason: error.message,
                });
                continue;
              }
              throw error;
            }
          }
        }
      }
      await this.managerFactors.recalculateOverall(students.map((student) => student.id), bounds.key, tx);
      return { month: bounds.key, written, skipped };
    };
    if (outer) return run(outer);
    return this.prisma.$transaction(run, { timeout: 30_000 });
  }

  private evaluate(
    factor: FactorRecord,
    studentId: string,
    month: string,
    factors: FactorRecord[],
    memory: Map<string, number>,
    date?: string,
  ) {
    if (!factor.operation) throw new MissingValue('فرمول عامل مشخص نیست');
    const samples = factor.sources.map((link) => {
      const source = factors.find((item) => item.id === link.sourceId) ?? link.source;
      return this.sourceSamples(source as FactorRecord, studentId, month, factor.operation!, memory, date);
    });
    let value: number;
    if (factor.operation === FactorOperation.AVERAGE) {
      const flat = samples.flat();
      if (!flat.length) throw new MissingValue('نمره‌ای برای میانگین وجود ندارد');
      value = flat.reduce((sum, item) => sum + item, 0) / flat.length;
    } else if (factor.operation === FactorOperation.SUM) {
      const numbers = samples.map((sample) => this.oneNumber(sample, 'جمع'));
      value = numbers.reduce((sum, item) => sum + item, 0);
    } else if (factor.operation === FactorOperation.SCALE) {
      const number = this.oneNumber(samples[0] ?? [], 'تبدیل سقف');
      const source = factors.find((item) => item.id === factor.sources[0]?.sourceId);
      const fromMax = source?.maxGrade == null ? 0 : this.num(source.maxGrade);
      if (!fromMax) throw new MissingValue('سقف نمره مبدأ مشخص نیست');
      value = number * this.num(factor.scaleToMax ?? 0) / fromMax;
    } else {
      const left = this.oneNumber(samples[0] ?? [], 'عملگر');
      const right = this.oneNumber(samples[1] ?? [], 'عملگر');
      if (factor.operation === FactorOperation.SUBTRACT) value = left - right;
      else if (factor.operation === FactorOperation.MULTIPLY) value = left * right;
      else {
        if (right === 0) throw new MissingValue('تقسیم بر صفر ممکن نیست');
        value = left / right;
      }
    }
    return this.round2(value);
  }

  private sourceSamples(
    source: FactorRecord,
    studentId: string,
    month: string,
    operation: FactorOperation,
    memory: Map<string, number>,
    date?: string,
  ) {
    if (source.period === FactorPeriod.MONTHLY) {
      const value = memory.get(`${source.id}:${studentId}:${month}`);
      if (value == null) throw new MissingValue(`نمره «${source.name}» برای این ماه ثبت نشده است`);
      return [value];
    }
    if (date) {
      const value = memory.get(`${source.id}:${studentId}:${date}`);
      if (value == null) throw new MissingValue(`نمره «${source.name}» در ${date} ثبت نشده است`);
      return [value];
    }
    const prefix = `${source.id}:${studentId}:${month}/`;
    const values: number[] = [];
    for (const [key, value] of memory) {
      if (key.startsWith(prefix)) values.push(value);
    }
    if (!values.length) throw new MissingValue(`نمره «${source.name}» در این ماه ثبت نشده است`);
    if (operation === FactorOperation.SUM) return [values.reduce((sum, value) => sum + value, 0)];
    if (operation === FactorOperation.AVERAGE) return values;
    const average = values.reduce((sum, value) => sum + value, 0) / values.length;
    return [average];
  }

  private oneNumber(values: number[], label: string) {
    if (!values.length) throw new MissingValue(`مقدار لازم برای ${label} وجود ندارد`);
    return values.reduce((sum, value) => sum + value, 0) / values.length;
  }

  private calculationOrder(factors: FactorRecord[]) {
    const calculated = factors.filter((factor) => factor.kind === FactorKind.CALCULATED);
    const pending = new Map(calculated.map((factor) => [
      factor.id,
      factor.sources
        .map((link) => link.sourceId)
        .filter((sourceId) => calculated.some((item) => item.id === sourceId)),
    ]));
    const ready = calculated.filter((factor) => (pending.get(factor.id) ?? []).length === 0);
    const ordered: FactorRecord[] = [];
    while (ready.length) {
      const next = ready.shift()!;
      ordered.push(next);
      for (const [id, deps] of pending) {
        const left = deps.filter((dep) => dep !== next.id);
        pending.set(id, left);
        if (!left.length && !ordered.some((item) => item.id === id) && !ready.some((item) => item.id === id)) {
          const factor = calculated.find((item) => item.id === id);
          if (factor) ready.push(factor);
        }
      }
    }
    if (ordered.length !== calculated.length) {
      throw new BadRequestException('فرمول عوامل حلقه دارد و قابل محاسبه نیست');
    }
    return ordered;
  }

  private async writeGrades(
    factor: { id: string; minGrade: Prisma.Decimal | null; maxGrade: Prisma.Decimal | null },
    periodKey: string,
    entries: Array<{ studentId: string; value?: number | null }>,
    calculated: boolean,
  ) {
    await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`grade-input:${factor.id}:${periodKey}`}))`;
      for (const entry of entries) {
        if (entry.value == null || Number.isNaN(entry.value)) {
          await tx.gradeEntry.deleteMany({
            where: { factorId: factor.id, studentId: entry.studentId, periodKey },
          });
          continue;
        }
        await tx.gradeEntry.upsert({
          where: {
            factorId_studentId_periodKey: {
              factorId: factor.id,
              studentId: entry.studentId,
              periodKey,
            },
          },
          update: { value: entry.value, calculated },
          create: {
            factorId: factor.id,
            studentId: entry.studentId,
            periodKey,
            value: entry.value,
            calculated,
          },
        });
      }
    });
    if (/^\d{4}\/\d{2}$/.test(periodKey)) {
      await this.managerFactors.recalculateOverall(entries.map((entry) => entry.studentId), periodKey);
    }
  }

  private async validatedSources(dto: UpsertFactorDto, factorId: string | null) {
    this.assertBounds(dto);
    this.assertEventDates(dto);
    const sources = [...(dto.sources ?? [])].sort((a, b) => a.position - b.position);
    if (dto.kind === FactorKind.INPUT) {
      if (sources.length || dto.operation) {
        throw new BadRequestException('عامل ورودی فرمول ندارد');
      }
      return [];
    }
    if (!dto.operation) throw new BadRequestException('عملگر فرمول را انتخاب کنید');
    if (dto.operation === FactorOperation.SCALE) {
      if (sources.length !== 1 || dto.scaleToMax == null || dto.scaleToMax <= 0) {
        throw new BadRequestException('تبدیل سقف به یک عامل و سقف جدید بزرگ‌تر از صفر نیاز دارد');
      }
    } else if (OPS_TWO.has(dto.operation)) {
      if (sources.length !== 2) throw new BadRequestException('این عملگر دقیقاً دو عامل می‌خواهد');
    } else if (sources.length < 1) {
      throw new BadRequestException('حداقل یک عامل برای فرمول لازم است');
    }
    const ids = sources.map((source) => source.sourceId);
    if (new Set(ids).size !== ids.length) {
      throw new BadRequestException('یک عامل نباید دو بار در فرمول بیاید');
    }
    if (factorId && ids.includes(factorId)) {
      throw new BadRequestException('عامل نمی‌تواند در فرمول خودش استفاده شود');
    }
    const rows = await this.prisma.gradeFactor.findMany({
      where: { id: { in: ids }, classId: dto.classId, courseName: dto.courseName.trim() },
      include: { sources: true },
    });
    if (rows.length !== ids.length) {
      throw new BadRequestException('عامل‌های فرمول باید از همین درس باشند');
    }
    if (dto.period === FactorPeriod.DAILY && rows.some((row) => row.period !== FactorPeriod.DAILY)) {
      throw new BadRequestException('عامل روزانه فقط از عوامل روزانه محاسبه می‌شود');
    }
    if (dto.period === FactorPeriod.OCCASIONAL && rows.some((row) => row.period !== FactorPeriod.OCCASIONAL)) {
      throw new BadRequestException('عامل موردی فقط از عوامل موردی همان تاریخ محاسبه می‌شود');
    }
    const dated = rows.filter((row) => row.period !== FactorPeriod.MONTHLY);
    if (dto.period === FactorPeriod.MONTHLY && dated.length) {
      if (!OPS_BATCH.has(dto.operation) || sources.length !== 1 || dated.length !== 1) {
        throw new BadRequestException('نمره ماهانه فقط با جمع یا میانگین یک عامل روزانه یا موردی در کل ماه از نمره‌های تاریخ‌دار محاسبه می‌شود');
      }
    }
    const graph = new Map<string, string[]>();
    if (factorId) {
      const siblings = await this.prisma.gradeFactor.findMany({
        where: { classId: dto.classId, courseName: dto.courseName.trim(), kind: FactorKind.CALCULATED },
        include: { sources: true },
      });
      for (const sibling of siblings) {
        graph.set(
          sibling.id,
          sibling.id === factorId ? ids : sibling.sources.map((source) => source.sourceId),
        );
      }
      graph.set(factorId, ids);
      const visiting = new Set<string>();
      const visit = (id: string) => {
        if (visiting.has(id)) throw new BadRequestException('فرمول عوامل حلقه دارد');
        visiting.add(id);
        for (const next of graph.get(id) ?? []) visit(next);
        visiting.delete(id);
      };
      visit(factorId);
    }
    return sources.map((source, index) => ({ sourceId: source.sourceId, position: index }));
  }

  private targetClassIds(user: AuthUser, dto: UpsertFactorDto) {
    const extra = dto.classIds ?? [];
    if (user.role !== Role.ADMIN) {
      if (extra.some((id) => id !== dto.classId)) {
        throw new ForbiddenException('دبیر فقط برای کلاس خودش عامل تعریف می‌کند');
      }
      return [dto.classId];
    }
    return [...new Set([dto.classId, ...extra])];
  }

  private async sourceNames(dto: UpsertFactorDto) {
    const ordered = [...(dto.sources ?? [])].sort((a, b) => a.position - b.position);
    if (!ordered.length) return [];
    const rows = await this.prisma.gradeFactor.findMany({
      where: {
        id: { in: ordered.map((source) => source.sourceId) },
        classId: dto.classId,
        courseName: dto.courseName.trim(),
      },
    });
    return ordered.map((source) => {
      const row = rows.find((item) => item.id === source.sourceId);
      if (!row) throw new BadRequestException('عامل انتخاب‌شده برای فرمول یافت نشد');
      return { name: row.name, period: row.period };
    });
  }

  private async sourcesForClass(
    classId: string,
    courseName: string,
    names: Array<{ name: string; period: FactorPeriod }>,
  ) {
    const sources: Array<{ sourceId: string; position: number }> = [];
    for (const [position, source] of names.entries()) {
      const row = await this.prisma.gradeFactor.findFirst({
        where: { classId, courseName, name: source.name, period: source.period },
      });
      if (!row) throw new BadRequestException(`عامل «${source.name}» در این کلاس تعریف نشده است`);
      sources.push({ sourceId: row.id, position });
    }
    return sources;
  }

  private async writeFactor(
    tx: Prisma.TransactionClient,
    user: AuthUser,
    dto: UpsertFactorDto,
    sources: Array<{ sourceId: string; position: number }>,
    existingId: string | null,
  ) {
    const name = dto.name.trim();
    const monthlyDefault = name === DEFAULT_FACTOR_NAME;
    const data = {
      name,
      description: dto.description?.trim() || null,
      period: monthlyDefault ? FactorPeriod.MONTHLY : dto.period,
      kind: dto.kind,
      minGrade: dto.minGrade ?? null,
      maxGrade: dto.maxGrade ?? null,
      operation: dto.kind === FactorKind.CALCULATED ? dto.operation ?? null : null,
      scaleToMax: dto.kind === FactorKind.CALCULATED && dto.operation === FactorOperation.SCALE ? dto.scaleToMax ?? null : null,
      definedBy: monthlyDefault ? Role.ADMIN : user.role,
      isDefault: monthlyDefault,
      sources: { create: sources },
    };
    const id = existingId ?? (await tx.gradeFactor.create({
      data: { ...data, classId: dto.classId, courseName: dto.courseName.trim() },
    })).id;
    if (existingId) {
      await tx.gradeFactorSource.deleteMany({ where: { factorId: existingId } });
      await tx.gradeFactor.update({ where: { id: existingId }, data });
    }
    await this.replaceGradeDates(tx, id, dto.period === FactorPeriod.OCCASIONAL ? this.normalizeDates(dto.eventDates) : []);
    return id;
  }

  private async classLabel(classId: string) {
    const row = await this.prisma.schoolClass.findUnique({ where: { id: classId }, select: { name: true } });
    return row?.name ?? 'کلاس';
  }

  private errorText(error: unknown) {
    if (error instanceof HttpException) {
      const body = error.getResponse();
      if (typeof body === 'string') return body;
      if (body && typeof body === 'object' && 'message' in body) {
        const message = (body as { message?: string | string[] }).message;
        if (Array.isArray(message)) return message.join('، ');
        if (message) return message;
      }
    }
    return 'ذخیره عامل انجام نشد';
  }

  private async studentReport(user: AuthUser, classId: string, month: string, studentId?: string) {
    if (user.role !== Role.ADMIN) throw new ForbiddenException('کارنامه دانش‌آموز فقط برای مدیر است');
    const bounds = this.month(month);
    const courses = (await this.listCourses(user)).filter((item) => item.classId === classId);
    if (!courses.length) throw new NotFoundException('این کلاس درسی ندارد');
    const students = await this.studentsOf(classId, bounds.start, bounds.end);
    const selected = studentId ? students.filter((student) => student.id === studentId) : students;
    if (!selected.length) throw new NotFoundException('دانش‌آموز این کلاس در این ماه یافت نشد');
    const pages: Array<{
      id: string;
      firstName: string;
      lastName: string;
      rows: Array<{ courseName: string; factorName: string; owner: string; value: string }>;
    }> = [];
    await this.managerFactors.recalculateOverall(selected.map((student) => student.id), bounds.key);
    const overalls = await this.prisma.managerFactor.findMany({
      where: { overall: true, period: FactorPeriod.MONTHLY },
      orderBy: { name: 'asc' },
    });
    const overallGrades = overalls.length
      ? await this.prisma.managerFactorGrade.findMany({
        where: { factorId: { in: overalls.map((factor) => factor.id) }, studentId: { in: selected.map((student) => student.id) }, periodKey: bounds.key },
      })
      : [];
    for (const student of selected) {
      const rows: Array<{ courseName: string; factorName: string; owner: string; value: string }> = [];
      for (const course of courses) {
        await this.ensureDefault(classId, course.courseName);
        const factors = (await this.factorsOf(classId, course.courseName))
          .filter((factor) => factor.period === FactorPeriod.MONTHLY)
          .sort((a, b) => Number(b.isDefault) - Number(a.isDefault) || a.name.localeCompare(b.name, 'fa'));
        const entries = factors.length
          ? await this.prisma.gradeEntry.findMany({
            where: {
              factorId: { in: factors.map((factor) => factor.id) },
              studentId: student.id,
              periodKey: bounds.key,
            },
          })
          : [];
        for (const factor of factors) {
          const entry = entries.find((item) => item.factorId === factor.id);
          rows.push({
            courseName: course.courseName,
            factorName: factor.name,
            owner: factor.definedBy === Role.ADMIN ? 'مدیر' : 'دبیر',
            value: entry ? String(this.num(entry.value)) : '-',
          });
        }
      }
      for (const factor of overalls) {
        const entry = overallGrades.find((item) => item.factorId === factor.id && item.studentId === student.id);
        rows.push({
          courseName: 'کلی',
          factorName: factor.name,
          owner: 'مدیر',
          value: entry ? String(this.num(entry.value)) : '-',
        });
      }
      pages.push({
        id: student.id,
        firstName: student.firstName,
        lastName: student.lastName,
        rows,
      });
    }
    return { className: courses[0].className, month: bounds.key, students: pages };
  }

  private async ensureDefault(classId: string, courseName: string) {
    await this.managerFactors.syncCourse(classId, courseName);
  }

  private async factorsOf(classId: string, courseName: string) {
    return this.prisma.gradeFactor.findMany({
      where: { classId, courseName },
      include: {
        sources: { include: { source: true }, orderBy: { position: 'asc' } },
        dates: { orderBy: { date: 'asc' } },
        managerFactor: { select: { classId: true, courseName: true } },
      },
      orderBy: [{ period: 'asc' }, { name: 'asc' }],
    });
  }

  private async factorOrThrow(id: string) {
    const factor = await this.prisma.gradeFactor.findUnique({
      where: { id },
      include: {
        sources: { include: { source: true }, orderBy: { position: 'asc' } },
        dates: { orderBy: { date: 'asc' } },
        managerFactor: { select: { classId: true, courseName: true } },
      },
    });
    if (!factor) throw new NotFoundException('عامل نمره یافت نشد');
    return factor;
  }

  private async studentsOf(classId: string, start: Date, end: Date, tx: Prisma.TransactionClient | PrismaService = this.prisma) {
    const rows = await tx.classStudent.findMany({
      where: { classId, startDate: { lte: end }, endDate: { gte: start } },
      include: { student: true },
    });
    return rows
      .map((row) => row.student)
      .sort(compareByLastName);
  }

  private async assertCourseAccess(user: AuthUser, classId: string, courseName: string) {
    await this.assertTeacherLinked(user);
    if (user.role === Role.ADMIN) {
      const lesson = await this.prisma.lesson.findFirst({
        where: { courseName, classCycle: { classId } },
      });
      if (!lesson) throw new NotFoundException('این درس برای کلاس یافت نشد');
      return;
    }
    const lesson = await this.prisma.lesson.findFirst({
      where: { courseName, teacherId: user.teacherId ?? '__none__', classCycle: { classId } },
    });
    if (!lesson) throw new ForbiddenException('این درس برای شما نیست');
  }

  private assertCanEdit(user: AuthUser, factor: { definedBy: Role; classId: string; courseName: string }) {
    if (user.role === Role.TEACHER && factor.definedBy === Role.ADMIN) {
      throw new ForbiddenException('عامل تعریف‌شده توسط مدیر برای دبیر قابل ویرایش نیست');
    }
  }

  private assertTeacherCalculates(current: { kind: FactorKind; teacherCalculated: boolean; name: string; period: FactorPeriod; minGrade: Prisma.Decimal | number | null; maxGrade: Prisma.Decimal | number | null }, dto: UpsertFactorDto) {
    if (current.kind === FactorKind.CALCULATED && !current.teacherCalculated) {
      throw new ForbiddenException('فرمول عامل محاسباتی مدیر برای دبیر قابل تغییر نیست');
    }
    if (current.kind === FactorKind.INPUT && dto.kind !== FactorKind.CALCULATED) {
      throw new ForbiddenException('دبیر فقط می‌تواند عامل ورودی مدیر را محاسباتی کند');
    }
    if (dto.kind === FactorKind.INPUT && !current.teacherCalculated) {
      throw new ForbiddenException('دبیر فقط می‌تواند عامل ورودی مدیر را محاسباتی کند');
    }
    if (dto.name.trim() !== current.name || dto.period !== current.period) {
      throw new BadRequestException('نام و دوره عامل مدیر قابل تغییر نیست');
    }
    if (dto.minGrade !== this.optionalNum(current.minGrade) || dto.maxGrade !== this.optionalNum(current.maxGrade)) {
      throw new BadRequestException('بازه نمره عامل مدیر قابل تغییر نیست');
    }
  }

  private dateInMonth(bounds: { start: Date; end: Date }, date: string) {
    const day = parseJalali(date);
    return day.getTime() >= bounds.start.getTime() && day.getTime() <= bounds.end.getTime();
  }

  private assertTeacherLinked(user: AuthUser) {
    if (user.role === Role.TEACHER && !user.teacherId) {
      throw new ForbiddenException('حساب دبیر به پرسنل متصل نیست');
    }
  }

  private assertPeriodKey(period: FactorPeriod, periodKey: string) {
    if (period === FactorPeriod.MONTHLY) {
      this.month(periodKey);
      return;
    }
    parseJalali(periodKey);
  }

  private month(value: string) {
    try {
      return jalaliMonthBounds(value);
    } catch {
      throw new BadRequestException('ماه شمسی نامعتبر است');
    }
  }

  private serializeFactor(factor: FactorRecord & { managerFactor?: { classId: string | null; courseName: string | null } | null }, user: AuthUser) {
    return {
      id: factor.id,
      classId: factor.classId,
      courseName: factor.courseName,
      name: factor.name,
      description: factor.description,
      period: factor.period,
      kind: factor.kind,
      eventDates: factor.dates.map((item) => item.date),
      eventDateLocked: factor.period === FactorPeriod.OCCASIONAL && Boolean(factor.managerFactor?.classId && factor.managerFactor?.courseName),
      minGrade: this.optionalNum(factor.minGrade),
      maxGrade: this.optionalNum(factor.maxGrade),
      operation: factor.operation,
      scaleToMax: factor.scaleToMax == null ? null : this.num(factor.scaleToMax),
      definedBy: factor.definedBy,
      isDefault: factor.isDefault,
      managerFactorId: factor.managerFactorId,
      teacherCalculated: factor.teacherCalculated,
      editable: (user.role === Role.ADMIN && !factor.managerFactorId) || (user.role === Role.TEACHER && factor.definedBy === Role.TEACHER),
      canCalculate: user.role === Role.TEACHER && factor.definedBy === Role.ADMIN && (factor.kind === FactorKind.INPUT || factor.teacherCalculated),
      sources: factor.sources.map((source) => ({
        sourceId: source.sourceId,
        position: source.position,
        name: source.source.name,
      })),
    };
  }

  private assertEventDates(dto: { period: string; eventDates?: string[] }) {
    if (dto.period !== FactorPeriod.OCCASIONAL) return;
    const dates = this.normalizeDates(dto.eventDates);
    if (!dates.length) throw new BadRequestException('حداقل یک تاریخ برای عامل موردی این کلاس و درس لازم است');
  }

  private normalizeDates(values?: string[]) {
    const dates = [...new Set(values ?? [])];
    for (const date of dates) this.assertJalali(date);
    return dates.sort();
  }

  private assertJalali(value: string) {
    try {
      parseJalali(value);
    } catch {
      throw new BadRequestException('تاریخ شمسی نامعتبر است');
    }
  }

  private async replaceGradeDates(tx: Prisma.TransactionClient, factorId: string, dates: string[]) {
    const next = [...new Set(dates)].sort();
    const current = await tx.factorEventDate.findMany({ where: { factorId } });
    const removed = current.map((item) => item.date).filter((date) => !next.includes(date));
    if (removed.length) {
      const graded = await tx.gradeEntry.findFirst({ where: { factorId, periodKey: { in: removed } } });
      if (graded) throw new BadRequestException(`برای تاریخ ${graded.periodKey} نمره ثبت شده و قابل حذف نیست`);
    }
    await tx.factorEventDate.deleteMany({ where: { factorId, ...(next.length ? { date: { notIn: next } } : {}) } });
    const existing = new Set(current.map((item) => item.date));
    const added = next.filter((date) => !existing.has(date));
    if (added.length) {
      await tx.factorEventDate.createMany({ data: added.map((date) => ({ factorId, date })) });
    }
  }

  private assertBounds(dto: { kind: string; minGrade?: number | null; maxGrade?: number | null }) {
    if (dto.kind === FactorKind.INPUT && (dto.minGrade == null || dto.maxGrade == null)) {
      throw new BadRequestException('کمینه و بیشینه نمره را وارد کنید');
    }
    if (dto.minGrade != null && dto.maxGrade != null && dto.minGrade >= dto.maxGrade) {
      throw new BadRequestException('کمینه نمره باید از بیشینه کمتر باشد');
    }
  }

  private num(value: Prisma.Decimal | number) {
    return typeof value === 'number' ? value : Number(value);
  }

  private optionalNum(value: Prisma.Decimal | number | null | undefined) {
    if (value == null) return null;
    return this.num(value);
  }

  private round2(value: number) {
    return Math.round((value + Number.EPSILON) * 100) / 100;
  }
}

class MissingValue extends Error {}
