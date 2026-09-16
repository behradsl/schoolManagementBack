import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { AddStudentDto, CreateClassDto, UpdateClassDto } from './dto/class.dto';
import { StudentsService } from '../students/students.service';
import { serializeStudent, STUDENT_FIELD_ALIASES } from '../common/utils/serializers';
import {
  createWorkbookBuffer,
  pick,
  readSheetRows,
  STUDENT_EXCEL_HEADERS,
} from '../common/utils/excel';

@Injectable()
export class ClassesService {
  constructor(
    private prisma: PrismaService,
    private studentsService: StudentsService,
  ) {}

  async findAll(search?: string) {
    const where: Prisma.SchoolClassWhereInput = search
      ? {
          OR: [
            { name: { contains: search, mode: 'insensitive' } },
            { fieldOfStudy: { contains: search, mode: 'insensitive' } },
            { level: { contains: search, mode: 'insensitive' } },
            { studyingYearName: { contains: search, mode: 'insensitive' } },
          ],
        }
      : {};
    return this.prisma.schoolClass.findMany({
      where,
      include: { _count: { select: { students: true } } },
      orderBy: [{ studyingYearName: 'desc' }, { name: 'asc' }],
    });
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
        _count: { select: { students: true } },
      },
    });
    if (!schoolClass) throw new NotFoundException('کلاس یافت نشد');
    return {
      ...schoolClass,
      students: schoolClass.students.map((item) => serializeStudent(item.student)),
    };
  }

  async create(dto: CreateClassDto) {
    return this.prisma.schoolClass.create({
      data: {
        name: dto.name.trim(),
        fieldOfStudy: dto.fieldOfStudy.trim(),
        level: dto.level.trim(),
        studyingYearName: dto.studyingYearName.trim(),
      },
    });
  }

  async update(id: string, dto: UpdateClassDto) {
    await this.ensureExists(id);
    return this.prisma.schoolClass.update({
      where: { id },
      data: {
        name: dto.name.trim(),
        fieldOfStudy: dto.fieldOfStudy.trim(),
        level: dto.level.trim(),
        studyingYearName: dto.studyingYearName.trim(),
      },
    });
  }

  async remove(id: string) {
    await this.ensureExists(id);
    await this.prisma.schoolClass.delete({ where: { id } });
    return { success: true };
  }

  async addStudent(classId: string, dto: AddStudentDto) {
    await this.ensureExists(classId);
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
    await this.prisma.classStudent.upsert({
      where: { classId_studentId: { classId, studentId } },
      update: {},
      create: { classId, studentId },
    });
    return this.findOne(classId);
  }

  async removeStudent(classId: string, studentId: string) {
    await this.ensureExists(classId);
    await this.prisma.classStudent.delete({
      where: { classId_studentId: { classId, studentId } },
    });
    return { success: true };
  }

  studentsTemplate() {
    return createWorkbookBuffer('دانش‌آموزان کلاس', STUDENT_EXCEL_HEADERS);
  }

  async importStudents(classId: string, buffer: Buffer) {
    await this.ensureExists(classId);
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
    const toEnroll = students;
    if (toEnroll.length) {
      await this.prisma.classStudent.createMany({
        data: toEnroll.map((s) => ({ classId, studentId: s.id })),
        skipDuplicates: true,
      });
    }
    return { ...result, enrolled: toEnroll.length };
  }

  private async ensureExists(id: string) {
    const schoolClass = await this.prisma.schoolClass.findUnique({ where: { id } });
    if (!schoolClass) throw new NotFoundException('کلاس یافت نشد');
    return schoolClass;
  }
}
