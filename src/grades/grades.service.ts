import {
  BadRequestException,
  ForbiddenException,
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
import { AuthUser } from '../common/types/auth-user';
import {
  formatJalali,
  jalaliMonthBounds,
  parseJalali,
  previousJalaliMonth,
} from '../common/utils/jalali';
import { compareByLastName } from '../common/utils/persian-name';
import { createWorkbookBuffer } from '../common/utils/excel';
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

type FactorRecord = Prisma.GradeFactorGetPayload<{
  include: { sources: { include: { source: true }; orderBy: { position: 'asc' } } };
}>;

@Injectable()
export class GradesService implements OnModuleInit, OnModuleDestroy {
  private timer: NodeJS.Timeout | null = null;

  constructor(private prisma: PrismaService) {}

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
          if (factor.period === FactorPeriod.DAILY) {
            const values = mine.map((entry) => this.num(entry.value));
            const average = values.length
              ? this.round2(values.reduce((sum, value) => sum + value, 0) / values.length)
              : null;
            return [factor.id, { value: average, count: values.length, calculated: true, editable: false }];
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

  async create(user: AuthUser, dto: UpsertFactorDto) {
    await this.assertCourseAccess(user, dto.classId, dto.courseName);
    if (user.role === Role.TEACHER && dto.name.trim() === DEFAULT_FACTOR_NAME) {
      throw new ForbiddenException('عامل پیش‌فرض ماهانه فقط توسط مدیر تعریف می‌شود');
    }
    const sources = await this.validatedSources(dto, null);
    const created = await this.prisma.gradeFactor.create({
      data: {
        classId: dto.classId,
        courseName: dto.courseName.trim(),
        name: dto.name.trim(),
        description: dto.description?.trim() || null,
        period: dto.period,
        kind: dto.kind,
        minGrade: dto.minGrade,
        maxGrade: dto.maxGrade,
        operation: dto.kind === FactorKind.CALCULATED ? dto.operation : null,
        scaleToMax: dto.operation === FactorOperation.SCALE ? dto.scaleToMax : null,
        definedBy: user.role,
        isDefault: false,
        sources: { create: sources },
      },
      include: { sources: { include: { source: true }, orderBy: { position: 'asc' } } },
    });
    return this.serializeFactor(created, user);
  }

  async update(user: AuthUser, id: string, dto: UpsertFactorDto) {
    const current = await this.factorOrThrow(id);
    await this.assertCourseAccess(user, current.classId, current.courseName);
    this.assertCanEdit(user, current);
    if (current.classId !== dto.classId || current.courseName !== dto.courseName.trim()) {
      throw new BadRequestException('کلاس یا درس عامل قابل تغییر نیست');
    }
    if (current.isDefault && dto.name.trim() !== current.name) {
      throw new BadRequestException('نام عامل پیش‌فرض قابل تغییر نیست');
    }
    const sources = await this.validatedSources(dto, id);
    await this.prisma.$transaction(async (tx) => {
      await tx.gradeFactorSource.deleteMany({ where: { factorId: id } });
      await tx.gradeFactor.update({
        where: { id },
        data: {
          name: current.isDefault ? current.name : dto.name.trim(),
          description: dto.description?.trim() || null,
          period: current.isDefault ? FactorPeriod.MONTHLY : dto.period,
          kind: dto.kind,
          minGrade: dto.minGrade,
          maxGrade: dto.maxGrade,
          operation: dto.kind === FactorKind.CALCULATED ? dto.operation : null,
          scaleToMax: dto.operation === FactorOperation.SCALE ? dto.scaleToMax : null,
          sources: { create: sources },
        },
      });
    });
    const updated = await this.factorOrThrow(id);
    return this.serializeFactor(updated, user);
  }

  async remove(user: AuthUser, id: string) {
    const current = await this.factorOrThrow(id);
    await this.assertCourseAccess(user, current.classId, current.courseName);
    this.assertCanEdit(user, current);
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
    if (factor.kind !== FactorKind.INPUT) {
      throw new BadRequestException('نمره عامل محاسباتی فقط با دکمه محاسبه ثبت می‌شود');
    }
    this.assertPeriodKey(factor.period, dto.periodKey);
    await this.writeInputGrades(factor, dto.periodKey, dto.entries);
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
        kind: FactorKind.INPUT,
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
      await this.writeInputGrades(byId.get(factorId)!, periodKey, entries);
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
        kind: FactorKind.INPUT,
      },
      orderBy: { name: 'asc' },
    });
    const periodKey = formatJalali(parseJalali(dateStr)) as string;
    const grades = factors.length
      ? await this.prisma.gradeEntry.findMany({
        where: { factorId: { in: factors.map((factor) => factor.id) }, periodKey },
      })
      : [];
    return {
      factors: factors.map((factor) => ({
        id: factor.id,
        name: factor.name,
        description: factor.description,
        minGrade: this.num(factor.minGrade),
        maxGrade: this.num(factor.maxGrade),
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

  async exportExcel(user: AuthUser, classId: string, courseName: string, month: string) {
    const grid = await this.sheet(user, classId, courseName, month);
    const headers = ['نام', 'نام خانوادگی', 'کد ملی', ...grid.factors.map((factor) => factor.name)];
    const rows = grid.students.map((student) => [
      student.firstName,
      student.lastName,
      student.nationalCode,
      ...grid.factors.map((factor) => {
        const grade = student.grades[factor.id];
        if (grade?.value == null) return '';
        return factor.period === 'DAILY' ? `${grade.value} (${grade.count})` : grade.value;
      }),
    ]);
    return createWorkbookBuffer('عوامل نمره', headers, rows);
  }

  async exportPdf(user: AuthUser, classId: string, courseName: string, month: string) {
    const grid = await this.sheet(user, classId, courseName, month);
    const course = (await this.listCourses(user)).find((item) => item.classId === classId && item.courseName === courseName);
    return buildPersianPdf({
      title: `عوامل نمره ${courseName}`,
      subtitle: `${course?.className ?? ''} · ${month}`,
      headers: ['نام', 'نام خانوادگی', ...grid.factors.map((factor) => factor.name)],
      rows: grid.students.map((student) => [
        student.firstName,
        student.lastName,
        ...grid.factors.map((factor) => {
          const grade = student.grades[factor.id];
          if (grade?.value == null) return '-';
          return factor.period === 'DAILY' ? `${grade.value} (${grade.count})` : String(grade.value);
        }),
      ]),
    });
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
        include: { sources: { include: { source: true }, orderBy: { position: 'asc' } } },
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
      for (const factor of order) {
        for (const student of students) {
          try {
            const value = this.evaluate(factor, student.id, bounds.key, factors, memory);
            memory.set(keyOf(factor.id, student.id, bounds.key), value);
            await tx.gradeEntry.upsert({
              where: {
                factorId_studentId_periodKey: {
                  factorId: factor.id,
                  studentId: student.id,
                  periodKey: bounds.key,
                },
              },
              update: { value, calculated: true },
              create: {
                factorId: factor.id,
                studentId: student.id,
                periodKey: bounds.key,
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
  ) {
    if (!factor.operation) throw new MissingValue('فرمول عامل مشخص نیست');
    const samples = factor.sources.map((link) => {
      const source = factors.find((item) => item.id === link.sourceId) ?? link.source;
      return this.sourceSamples(source as FactorRecord, studentId, month, factor.operation!, memory);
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
      const fromMax = source ? this.num(source.maxGrade) : 0;
      if (!fromMax) throw new MissingValue('سقف نمره مبدأ صفر است');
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
    const rounded = this.round2(value);
    if (rounded < this.num(factor.minGrade) || rounded > this.num(factor.maxGrade)) {
      throw new MissingValue(`نتیجه ${rounded} خارج از بازه ${this.num(factor.minGrade)} تا ${this.num(factor.maxGrade)} است`);
    }
    return rounded;
  }

  private sourceSamples(
    source: FactorRecord,
    studentId: string,
    month: string,
    operation: FactorOperation,
    memory: Map<string, number>,
  ) {
    if (source.period === FactorPeriod.MONTHLY) {
      const value = memory.get(`${source.id}:${studentId}:${month}`);
      if (value == null) throw new MissingValue(`نمره «${source.name}» برای این ماه ثبت نشده است`);
      return [value];
    }
    const prefix = `${source.id}:${studentId}:${month}/`;
    const values: number[] = [];
    for (const [key, value] of memory) {
      if (key.startsWith(prefix)) values.push(value);
    }
    if (!values.length) throw new MissingValue(`نمره روزانه «${source.name}» در این ماه ثبت نشده است`);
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

  private async writeInputGrades(
    factor: { id: string; minGrade: Prisma.Decimal; maxGrade: Prisma.Decimal; kind: FactorKind },
    periodKey: string,
    entries: Array<{ studentId: string; value?: number | null }>,
  ) {
    const min = this.num(factor.minGrade);
    const max = this.num(factor.maxGrade);
    await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`grade-input:${factor.id}:${periodKey}`}))`;
      for (const entry of entries) {
        if (entry.value == null || Number.isNaN(entry.value)) {
          await tx.gradeEntry.deleteMany({
            where: { factorId: factor.id, studentId: entry.studentId, periodKey, calculated: false },
          });
          continue;
        }
        if (entry.value < min || entry.value > max) {
          throw new BadRequestException(`نمره باید بین ${min} و ${max} باشد`);
        }
        await tx.gradeEntry.upsert({
          where: {
            factorId_studentId_periodKey: {
              factorId: factor.id,
              studentId: entry.studentId,
              periodKey,
            },
          },
          update: { value: entry.value, calculated: false },
          create: {
            factorId: factor.id,
            studentId: entry.studentId,
            periodKey,
            value: entry.value,
            calculated: false,
          },
        });
      }
    });
  }

  private async validatedSources(dto: UpsertFactorDto, factorId: string | null) {
    if (dto.minGrade >= dto.maxGrade) {
      throw new BadRequestException('کمینه نمره باید از بیشینه کمتر باشد');
    }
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
    if (dto.period === FactorPeriod.DAILY && rows.some((row) => row.period === FactorPeriod.MONTHLY)) {
      throw new BadRequestException('عامل روزانه نمی‌تواند از عامل ماهانه محاسبه شود');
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

  private async ensureDefault(classId: string, courseName: string) {
    const existing = await this.prisma.gradeFactor.findFirst({
      where: { classId, courseName, isDefault: true },
    });
    if (existing) return existing;
    try {
      return await this.prisma.gradeFactor.create({
      data: {
        classId,
        courseName,
        name: DEFAULT_FACTOR_NAME,
        description: 'نمره ماهانه درس که دبیر وارد می‌کند، مگر اینکه مدیر برای آن فرمول بگذارد.',
        period: FactorPeriod.MONTHLY,
        kind: FactorKind.INPUT,
        minGrade: 0,
        maxGrade: 20,
        definedBy: Role.ADMIN,
        isDefault: true,
      },
    });
    } catch {
      return this.prisma.gradeFactor.findFirst({
        where: { classId, courseName, isDefault: true },
      });
    }
  }

  private async factorsOf(classId: string, courseName: string) {
    return this.prisma.gradeFactor.findMany({
      where: { classId, courseName },
      include: { sources: { include: { source: true }, orderBy: { position: 'asc' } } },
      orderBy: [{ period: 'asc' }, { name: 'asc' }],
    });
  }

  private async factorOrThrow(id: string) {
    const factor = await this.prisma.gradeFactor.findUnique({
      where: { id },
      include: { sources: { include: { source: true }, orderBy: { position: 'asc' } } },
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

  private serializeFactor(factor: FactorRecord, user: AuthUser) {
    return {
      id: factor.id,
      classId: factor.classId,
      courseName: factor.courseName,
      name: factor.name,
      description: factor.description,
      period: factor.period,
      kind: factor.kind,
      minGrade: this.num(factor.minGrade),
      maxGrade: this.num(factor.maxGrade),
      operation: factor.operation,
      scaleToMax: factor.scaleToMax == null ? null : this.num(factor.scaleToMax),
      definedBy: factor.definedBy,
      isDefault: factor.isDefault,
      editable: user.role === Role.ADMIN || factor.definedBy === Role.TEACHER,
      sources: factor.sources.map((source) => ({
        sourceId: source.sourceId,
        position: source.position,
        name: source.source.name,
      })),
    };
  }

  private num(value: Prisma.Decimal | number) {
    return typeof value === 'number' ? value : Number(value);
  }

  private round2(value: number) {
    return Math.round((value + Number.EPSILON) * 100) / 100;
  }
}

class MissingValue extends Error {}
