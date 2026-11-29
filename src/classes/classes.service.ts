import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { AddStudentDto, CreateClassDto, UpdateClassDto } from './dto/class.dto';
import { StudentsService } from '../students/students.service';
import { SchoolService } from '../school/school.service';
import { EducationService } from '../education/education.service';
import { serializeStudent, STUDENT_FIELD_ALIASES } from '../common/utils/serializers';
import {
  createWorkbookBuffer,
  pick,
  readSheetRows,
  STUDENT_EXCEL_HEADERS,
} from '../common/utils/excel';
import { AuthUser } from '../common/types/auth-user';
import { formatJalali, parseJalali } from '../common/utils/jalali';
import {
  assertStudentClassWindowFree,
  assertValidRange,
  assertWindowCoversAttendance,
  assertWithinWindow,
} from '../common/utils/date-window';

@Injectable()
export class ClassesService {
  constructor(
    private prisma: PrismaService,
    private studentsService: StudentsService,
    private schoolService: SchoolService,
    private education: EducationService,
  ) {}

  async findAll(search: string | undefined, user: AuthUser) {
    const where: Prisma.SchoolClassWhereInput = {
      ...(search
        ? {
            OR: [
              { name: { contains: search, mode: 'insensitive' } },
              { fieldOfStudy: { contains: search, mode: 'insensitive' } },
              { level: { contains: search, mode: 'insensitive' } },
              { studyYear: { name: { contains: search, mode: 'insensitive' } } },
            ],
          }
        : {}),
      ...(user.role === 'TEACHER'
        ? {
            classCycles: {
              some: { lessons: { some: { teacherId: user.teacherId ?? '__none__' } } },
            },
          }
        : {}),
    };
    const rows = await this.prisma.schoolClass.findMany({
      where,
      include: {
        _count: { select: { students: true } },
        studyYear: true,
        grade: { include: { stage: true } },
        field: { include: { branch: true } },
      },
      orderBy: [{ studyYear: { startDate: 'desc' } }, { name: 'asc' }],
    });
    return rows.map((row) => this.serializeClass(row));
  }

  async findOne(id: string) {
    const schoolClass = await this.prisma.schoolClass.findUnique({
      where: { id },
      include: {
        students: { include: { student: true } },
        classCycles: {
          include: { cycle: true },
          orderBy: { startDate: 'desc' },
        },
        studyYear: true,
        grade: { include: { stage: true } },
        field: { include: { branch: true } },
        _count: { select: { students: true } },
      },
    });
    if (!schoolClass) throw new NotFoundException('کلاس یافت نشد');
    return {
      ...this.serializeClass(schoolClass),
      students: schoolClass.students.map((item) => ({
        ...serializeStudent(item.student),
        enrollmentStart: formatJalali(item.startDate),
        enrollmentEnd: formatJalali(item.endDate),
      })),
      classCycles: schoolClass.classCycles.map((item) => ({
        ...item,
        startDate: formatJalali(item.startDate),
        endDate: formatJalali(item.endDate),
      })),
    };
  }

  async create(dto: CreateClassDto) {
    const school = await this.schoolService.ensureSchool();
    const studyYear = await this.ensureStudyYear(dto.studyYearId);
    const placement = await this.education.placementFor(dto.gradeId, dto.fieldId);
    return this.serializeClass(
      await this.prisma.schoolClass.create({
        data: {
          schoolId: school.id,
          studyYearId: studyYear.id,
          name: dto.name.trim(),
          gradeId: placement.gradeId,
          fieldId: placement.fieldId,
          fieldOfStudy: placement.fieldOfStudy,
          level: placement.level,
        },
        include: this.classInclude(),
      }),
    );
  }

  async update(id: string, dto: UpdateClassDto) {
    const current = await this.prisma.schoolClass.findUnique({
      where: { id },
      include: { classCycles: true, students: true },
    });
    if (!current) throw new NotFoundException('کلاس یافت نشد');
    const studyYear = await this.ensureStudyYear(dto.studyYearId);
    if (dto.studyYearId !== current.studyYearId) {
      const cycleOutside = current.classCycles.find(
        (item) =>
          item.startDate.getTime() < studyYear.startDate.getTime() ||
          item.endDate.getTime() > studyYear.endDate.getTime(),
      );
      if (cycleOutside) {
        throw new BadRequestException(
          'سال تحصیلی جدید بازه سیکل‌های این کلاس را پوشش نمی‌دهد',
        );
      }
      const enrollmentOutside = current.students.find(
        (item) =>
          item.startDate.getTime() < studyYear.startDate.getTime() ||
          item.endDate.getTime() > studyYear.endDate.getTime(),
      );
      if (enrollmentOutside) {
        throw new BadRequestException(
          'سال تحصیلی جدید بازه عضویت دانش‌آموزان این کلاس را پوشش نمی‌دهد',
        );
      }
    }
    const placement = await this.education.placementFor(dto.gradeId, dto.fieldId);
    return this.serializeClass(
      await this.prisma.schoolClass.update({
        where: { id },
        data: {
          studyYearId: studyYear.id,
          name: dto.name.trim(),
          gradeId: placement.gradeId,
          fieldId: placement.fieldId,
          fieldOfStudy: placement.fieldOfStudy,
          level: placement.level,
        },
        include: this.classInclude(),
      }),
    );
  }

  async remove(id: string) {
    const schoolClass = await this.prisma.schoolClass.findUnique({
      where: { id },
      include: { _count: { select: { students: true, classCycles: true } } },
    });
    if (!schoolClass) throw new NotFoundException('کلاس یافت نشد');
    if (schoolClass._count.classCycles > 0) {
      throw new BadRequestException(
        'برای این کلاس سیکل آموزشی تعریف شده است. ابتدا اختصاص سیکل را حذف کنید',
      );
    }
    if (schoolClass._count.students > 0) {
      throw new BadRequestException(
        'این کلاس دانش‌آموز دارد. ابتدا عضویت دانش‌آموزان را حذف کنید',
      );
    }
    await this.prisma.schoolClass.delete({ where: { id } });
    return { success: true };
  }

  async addStudent(classId: string, dto: AddStudentDto) {
    const schoolClass = await this.ensureExists(classId);
    let studentId = dto.studentId;
    if (!studentId && dto.nationalCode) {
      const student = await this.prisma.student.findUnique({
        where: { nationalCode: dto.nationalCode.trim() },
      });
      if (!student) throw new NotFoundException('دانش‌آموز با این کد ملی یافت نشد');
      studentId = student.id;
    }
    if (!studentId) {
      throw new BadRequestException('شناسه یا کد ملی دانش‌آموز الزامی است');
    }
    const studyYear = await this.ensureStudyYear(schoolClass.studyYearId);
    const startDate = dto.startDate ? parseJalali(dto.startDate) : studyYear.startDate;
    const endDate = dto.endDate ? parseJalali(dto.endDate) : studyYear.endDate;
    assertValidRange(startDate, endDate);
    assertWithinWindow(
      startDate,
      endDate,
      studyYear.startDate,
      studyYear.endDate,
      'بازه عضویت باید داخل سال تحصیلی کلاس باشد',
    );
    await assertStudentClassWindowFree(this.prisma, studentId, startDate, endDate, classId);
    await this.assertEnrollmentCoversAttendance(classId, studentId, startDate, endDate);
    await this.prisma.classStudent.upsert({
      where: { classId_studentId: { classId, studentId } },
      update: { startDate, endDate },
      create: { classId, studentId, startDate, endDate },
    });
    return this.findOne(classId);
  }

  async removeStudent(classId: string, studentId: string) {
    await this.ensureExists(classId);
    const attendance = await this.prisma.attendanceRecord.count({
      where: { studentId, classCycle: { classId } },
    });
    if (attendance > 0) {
      throw new BadRequestException(
        'برای این دانش‌آموز در این کلاس حضور و غیاب ثبت شده و حذف عضویت ممکن نیست',
      );
    }
    await this.prisma.classStudent.delete({
      where: { classId_studentId: { classId, studentId } },
    });
    return { success: true };
  }

  studentsTemplate() {
    return createWorkbookBuffer('دانش‌آموزان کلاس', STUDENT_EXCEL_HEADERS);
  }

  async importStudents(classId: string, buffer: Buffer) {
    const schoolClass = await this.ensureExists(classId);
    const studyYear = await this.ensureStudyYear(schoolClass.studyYearId);
    const result = await this.studentsService.importExcel(buffer);
    const rows = await readSheetRows(buffer);
    const importedCodes = new Set<string>();
    for (const row of rows) {
      const code = pick(row, STUDENT_FIELD_ALIASES.nationalCode);
      if (code) importedCodes.add(code);
    }
    const students = await this.prisma.student.findMany({
      where: { nationalCode: { in: [...importedCodes] } },
      select: { id: true, nationalCode: true },
    });
    let enrolled = 0;
    for (const student of students) {
      await assertStudentClassWindowFree(
        this.prisma,
        student.id,
        studyYear.startDate,
        studyYear.endDate,
        classId,
      );
      await this.prisma.classStudent.upsert({
        where: { classId_studentId: { classId, studentId: student.id } },
        update: { startDate: studyYear.startDate, endDate: studyYear.endDate },
        create: {
          classId,
          studentId: student.id,
          startDate: studyYear.startDate,
          endDate: studyYear.endDate,
        },
      });
      enrolled += 1;
    }
    return { ...result, enrolled };
  }

  private classInclude() {
    return {
      studyYear: true,
      grade: { include: { stage: true } },
      field: { include: { branch: true } },
      _count: { select: { students: true } },
    } as const;
  }

  private serializeClass(row: {
    id: string;
    name: string;
    fieldOfStudy: string;
    level: string;
    gradeId?: string | null;
    fieldId?: string | null;
    studyYearId: string;
    grade?: { name: string; stage: { name: string } } | null;
    field?: { name: string; branch: { name: string } } | null;
    studyYear?: { id: string; name: string; startDate: Date; endDate: Date };
    _count?: { students: number };
  }) {
    const { grade, field, ...rest } = row;
    return {
      ...rest,
      stageName: grade?.stage.name ?? null,
      gradeName: grade?.name ?? null,
      fieldName: field?.name ?? null,
      studyingYearName: row.studyYear?.name,
      studyYear: row.studyYear
        ? {
            ...row.studyYear,
            startDate: formatJalali(row.studyYear.startDate),
            endDate: formatJalali(row.studyYear.endDate),
          }
        : undefined,
    };
  }

  private async ensureStudyYear(id: string) {
    const year = await this.prisma.studyYear.findUnique({ where: { id } });
    if (!year) throw new NotFoundException('سال تحصیلی یافت نشد');
    return year;
  }

  private async assertEnrollmentCoversAttendance(
    classId: string,
    studentId: string,
    startDate: Date,
    endDate: Date,
  ) {
    const attendance = await this.prisma.attendanceRecord.aggregate({
      where: { studentId, classCycle: { classId } },
      _min: { date: true },
      _max: { date: true },
    });
    assertWindowCoversAttendance(
      startDate,
      endDate,
      attendance._min.date,
      attendance._max.date,
      'عضویت',
    );
  }

  private async ensureExists(id: string) {
    const schoolClass = await this.prisma.schoolClass.findUnique({ where: { id } });
    if (!schoolClass) throw new NotFoundException('کلاس یافت نشد');
    return schoolClass;
  }
}
