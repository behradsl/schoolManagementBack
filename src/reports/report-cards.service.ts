import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { FactorPeriod, Prisma, Role } from '@prisma/client';
import { jalaliMonthBounds } from '../common/utils/jalali';
import { compareByLastName } from '../common/utils/persian-name';
import { buildReportCards } from '../common/utils/persian-pdf';
import { ManagerFactorsService } from '../grades/manager-factors.service';
import { PrismaService } from '../prisma/prisma.service';
import { SaveReportCardFactorsDto } from './dto/report-card.dto';

const PERSIAN_DIGITS = '۰۱۲۳۴۵۶۷۸۹';

function persianDigits(value: string) {
  return value.replace(/\d/g, (digit) => PERSIAN_DIGITS[Number(digit)] ?? digit);
}

function monthOrThrow(month: string) {
  try {
    return jalaliMonthBounds(month);
  } catch {
    throw new BadRequestException('ماه شمسی نامعتبر است');
  }
}

@Injectable()
export class ReportCardsService {
  constructor(
    private prisma: PrismaService,
    private managerFactors: ManagerFactorsService,
  ) {}

  async factors() {
    const [managers, teacherFactors] = await Promise.all([
      this.prisma.managerFactor.findMany({
        where: { period: FactorPeriod.MONTHLY },
        orderBy: [{ isDefault: 'desc' }, { name: 'asc' }],
      }),
      this.prisma.gradeFactor.findMany({
        where: { managerFactorId: null, period: FactorPeriod.MONTHLY, definedBy: Role.TEACHER },
        select: { name: true, onReportCard: true },
        orderBy: { name: 'asc' },
      }),
    ]);
    const teacherNames = new Map<string, { name: string; onReportCard: boolean; courses: number }>();
    for (const factor of teacherFactors) {
      const current = teacherNames.get(factor.name);
      if (current) {
        current.courses += 1;
        current.onReportCard = current.onReportCard || factor.onReportCard;
      } else {
        teacherNames.set(factor.name, { name: factor.name, onReportCard: factor.onReportCard, courses: 1 });
      }
    }
    return {
      managers: managers.map((factor) => ({
        id: factor.id,
        name: factor.name,
        overall: factor.overall,
        onReportCard: factor.onReportCard,
      })),
      teachers: [...teacherNames.values()],
    };
  }

  async saveFactors(dto: SaveReportCardFactorsDto) {
    const managerIds = [...new Set(dto.managerFactorIds)];
    const teacherNames = [...new Set(dto.teacherNames.map((name) => name.trim()).filter(Boolean))];
    const managers = managerIds.length
      ? await this.prisma.managerFactor.findMany({ where: { id: { in: managerIds } } })
      : [];
    if (managers.length !== managerIds.length) throw new NotFoundException('عامل مدیر یافت نشد');
    if (managers.some((factor) => factor.period !== FactorPeriod.MONTHLY)) {
      throw new BadRequestException('فقط عامل ماهانه در کارنامه می‌آید');
    }
    if (teacherNames.length) {
      const found = await this.prisma.gradeFactor.findMany({
        where: { managerFactorId: null, period: FactorPeriod.MONTHLY, definedBy: Role.TEACHER, name: { in: teacherNames } },
        distinct: ['name'],
        select: { name: true },
      });
      if (found.length !== teacherNames.length) throw new NotFoundException('عامل ماهانه دبیر یافت نشد');
    }
    await this.prisma.$transaction([
      this.prisma.managerFactor.updateMany({ where: { period: FactorPeriod.MONTHLY }, data: { onReportCard: false } }),
      ...(managerIds.length
        ? [this.prisma.managerFactor.updateMany({ where: { id: { in: managerIds } }, data: { onReportCard: true } })]
        : []),
      this.prisma.gradeFactor.updateMany({
        where: { managerFactorId: null, period: FactorPeriod.MONTHLY, definedBy: Role.TEACHER },
        data: { onReportCard: false },
      }),
      ...(teacherNames.length
        ? [this.prisma.gradeFactor.updateMany({
          where: { managerFactorId: null, period: FactorPeriod.MONTHLY, definedBy: Role.TEACHER, name: { in: teacherNames } },
          data: { onReportCard: true },
        })]
        : []),
    ]);
    return this.factors();
  }

  async students(month: string, classId?: string) {
    const bounds = monthOrThrow(month);
    const rows = await this.prisma.classStudent.findMany({
      where: {
        ...(classId ? { classId } : {}),
        startDate: { lte: bounds.end },
        endDate: { gte: bounds.start },
      },
      include: { student: true, class: { select: { id: true, name: true } } },
    });
    const unique = new Map<string, { id: string; firstName: string; lastName: string; className: string }>();
    for (const row of rows) {
      if (!unique.has(row.student.id)) {
        unique.set(row.student.id, {
          id: row.student.id,
          firstName: row.student.firstName,
          lastName: row.student.lastName,
          className: row.class.name,
        });
      }
    }
    return [...unique.values()].sort(compareByLastName);
  }

  async pdf(month: string, classId?: string, studentId?: string) {
    const bounds = monthOrThrow(month);
    const catalog = await this.factors();
    const managerColumns = catalog.managers.filter((factor) => factor.onReportCard && !factor.overall);
    const overalls = catalog.managers.filter((factor) => factor.onReportCard && factor.overall);
    const teacherColumns = catalog.teachers.filter((factor) => factor.onReportCard);
    if (!managerColumns.length && !overalls.length && !teacherColumns.length) {
      throw new BadRequestException('برای کارنامه عاملی انتخاب نشده است');
    }
    const classes = classId
      ? [await this.classOrThrow(classId)]
      : await this.prisma.schoolClass.findMany({ orderBy: { name: 'asc' } });
    const school = await this.prisma.school.findFirst({ select: { name: true } });
    const schoolName = school?.name || 'مدرسه';
    const cards: Parameters<typeof buildReportCards>[0] = [];
    const seenStudents = new Set<string>();
    for (const schoolClass of classes) {
      const enrolled = await this.prisma.classStudent.findMany({
        where: { classId: schoolClass.id, startDate: { lte: bounds.end }, endDate: { gte: bounds.start } },
        include: { student: true },
      });
      const students = enrolled
        .map((row) => row.student)
        .filter((student) => !studentId || student.id === studentId)
        .sort(compareByLastName);
      if (!students.length) continue;
      students.forEach((student) => seenStudents.add(student.id));
      await this.managerFactors.recalculateOverall(students.map((student) => student.id), bounds.key);
      const lessons = await this.prisma.lesson.findMany({
        where: { classCycle: { classId: schoolClass.id } },
        distinct: ['courseName'],
        select: { courseName: true },
      });
      const courses = [...new Set(lessons.map((lesson) => lesson.courseName))].sort((a, b) => a.localeCompare(b, 'fa'));
      const instanceFilters = [
        ...(managerColumns.length ? [{ managerFactorId: { in: managerColumns.map((factor) => factor.id) } }] : []),
        ...(teacherColumns.length ? [{ managerFactorId: null, period: FactorPeriod.MONTHLY, definedBy: Role.TEACHER, onReportCard: true }] : []),
      ];
      const instances = instanceFilters.length
        ? await this.prisma.gradeFactor.findMany({
          where: { classId: schoolClass.id, OR: instanceFilters },
          select: { id: true, name: true, courseName: true, managerFactorId: true },
        })
        : [];
      const entries = instances.length
        ? await this.prisma.gradeEntry.findMany({
          where: {
            factorId: { in: instances.map((factor) => factor.id) },
            studentId: { in: students.map((student) => student.id) },
            periodKey: bounds.key,
          },
        })
        : [];
      const overallGrades = overalls.length
        ? await this.prisma.managerFactorGrade.findMany({
          where: {
            factorId: { in: overalls.map((factor) => factor.id) },
            studentId: { in: students.map((student) => student.id) },
            periodKey: bounds.key,
          },
        })
        : [];
      const headers = ['درس', ...managerColumns.map((factor) => factor.name), ...teacherColumns.map((factor) => factor.name)];
      for (const student of students) {
        const rows = courses.map((courseName) => [
          courseName,
          ...managerColumns.map((factor) => this.cell(instances, entries, student.id, courseName, factor.id, null)),
          ...teacherColumns.map((factor) => this.cell(instances, entries, student.id, courseName, null, factor.name)),
        ]);
        const overall = overalls.map((factor) => {
          const grade = overallGrades.find((item) => item.factorId === factor.id && item.studentId === student.id);
          return { name: factor.name, value: grade ? String(this.num(grade.value)) : '-' };
        });
        cards.push({
          schoolName,
          month: persianDigits(bounds.key),
          className: schoolClass.name,
          studentName: `${student.firstName} ${student.lastName}`.trim(),
          headers: headers.length > 1 ? headers : ['عنوان', 'نمره'],
          rows: headers.length > 1 ? rows : overall.map((item) => [item.name, item.value]),
          overall: headers.length > 1 ? overall : [],
        });
      }
    }
    if (studentId && !seenStudents.has(studentId)) throw new NotFoundException('دانش‌آموز این ماه در کلاس انتخاب‌شده نیست');
    if (!cards.length) throw new NotFoundException('دانش‌آموزی برای این ماه یافت نشد');
    return buildReportCards(cards);
  }

  private cell(
    instances: Array<{ id: string; name: string; courseName: string; managerFactorId: string | null }>,
    entries: Array<{ factorId: string; studentId: string; value: Prisma.Decimal }>,
    studentId: string,
    courseName: string,
    managerFactorId: string | null,
    teacherName: string | null,
  ) {
    const factor = instances.find((item) => item.courseName === courseName && (managerFactorId ? item.managerFactorId === managerFactorId : item.managerFactorId == null && item.name === teacherName));
    if (!factor) return '-';
    const entry = entries.find((item) => item.factorId === factor.id && item.studentId === studentId);
    return entry ? String(this.num(entry.value)) : '-';
  }

  private num(value: Prisma.Decimal | number) {
    return typeof value === 'number' ? value : Number(value);
  }

  private async classOrThrow(classId: string) {
    const schoolClass = await this.prisma.schoolClass.findUnique({ where: { id: classId } });
    if (!schoolClass) throw new NotFoundException('کلاس یافت نشد');
    return schoolClass;
  }
}
