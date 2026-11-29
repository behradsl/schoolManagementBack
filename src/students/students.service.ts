import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { CreateStudentDto, UpdateStudentDto } from './dto/student.dto';
import {
  createWorkbookBuffer,
  pick,
  readSheetRows,
  STUDENT_EXCEL_HEADERS,
} from '../common/utils/excel';
import { excelCellToJalaliDate, formatJalali, tryParseJalali } from '../common/utils/jalali';
import { serializeStudent, STUDENT_FIELD_ALIASES } from '../common/utils/serializers';
import { EducationService } from '../education/education.service';

function emptyToNull(value?: string) {
  const t = value?.trim();
  return t ? t : null;
}

@Injectable()
export class StudentsService {
  constructor(
    private prisma: PrismaService,
    private education: EducationService,
  ) {}

  private dataFromDto(dto: CreateStudentDto | UpdateStudentDto) {
    return {
      firstName: dto.firstName.trim(),
      lastName: dto.lastName.trim(),
      studentNumber: emptyToNull(dto.studentNumber),
      phoneNumber: emptyToNull(dto.phoneNumber),
      nationalCode: dto.nationalCode.trim(),
      birthDate: dto.birthDate ? tryParseJalali(dto.birthDate) : null,
      fatherFirstName: emptyToNull(dto.fatherFirstName),
      fatherLastName: emptyToNull(dto.fatherLastName),
      fatherPhoneNumber: emptyToNull(dto.fatherPhoneNumber),
      motherFirstName: emptyToNull(dto.motherFirstName),
      motherLastName: emptyToNull(dto.motherLastName),
      motherPhoneNumber: emptyToNull(dto.motherPhoneNumber),
      address: emptyToNull(dto.address),
      guardianName: emptyToNull(dto.guardianName),
      guardianLastName: emptyToNull(dto.guardianLastName),
      guardianPhone: emptyToNull(dto.guardianPhone),
      guardianAddress: emptyToNull(dto.guardianAddress),
      guardianRelation: emptyToNull(dto.guardianRelation),
    };
  }

  async findAll(search?: string) {
    const where: Prisma.StudentWhereInput = search
      ? {
          OR: [
            { firstName: { contains: search, mode: 'insensitive' } },
            { lastName: { contains: search, mode: 'insensitive' } },
            { nationalCode: { contains: search } },
            { studentNumber: { contains: search } },
            { phoneNumber: { contains: search } },
          ],
        }
      : {};
    const students = await this.prisma.student.findMany({
      where,
      include: { grade: { include: { stage: true } }, field: true },
      orderBy: [{ lastName: 'asc' }, { firstName: 'asc' }],
    });
    return students.map((student) => this.present(student));
  }

  async findOne(id: string) {
    const student = await this.prisma.student.findUnique({
      where: { id },
      include: {
        classes: { include: { class: true } },
        grade: { include: { stage: true } },
        field: true,
      },
    });
    if (!student) throw new NotFoundException('دانش‌آموز یافت نشد');
    return {
      ...this.present(student),
      classes: student.classes.map((c) => c.class),
    };
  }

  async create(dto: CreateStudentDto) {
    const nationalCode = dto.nationalCode.trim();
    const exists = await this.prisma.student.findUnique({ where: { nationalCode } });
    if (exists) throw new ConflictException('دانش‌آموز با این کد ملی قبلا ثبت شده است');
    const placement = await this.education.placementFor(dto.gradeId, dto.fieldId);
    const student = await this.prisma.student.create({
      data: { ...this.dataFromDto(dto), gradeId: placement.gradeId, fieldId: placement.fieldId },
      include: { grade: { include: { stage: true } }, field: true },
    });
    return this.present(student);
  }

  async update(id: string, dto: UpdateStudentDto) {
    const student = await this.prisma.student.findUnique({ where: { id } });
    if (!student) throw new NotFoundException('دانش‌آموز یافت نشد');
    if (dto.nationalCode.trim() !== student.nationalCode) {
      const exists = await this.prisma.student.findUnique({
        where: { nationalCode: dto.nationalCode.trim() },
      });
      if (exists) throw new ConflictException('دانش‌آموز با این کد ملی قبلا ثبت شده است');
    }
    const placement = await this.education.placementFor(dto.gradeId, dto.fieldId);
    const updated = await this.prisma.student.update({
      where: { id },
      data: { ...this.dataFromDto(dto), gradeId: placement.gradeId, fieldId: placement.fieldId },
      include: { grade: { include: { stage: true } }, field: true },
    });
    return this.present(updated);
  }

  private present(student: {
    grade?: { name: string; stage: { name: string } } | null;
    field?: { name: string } | null;
  } & Parameters<typeof serializeStudent>[0]) {
    const { grade, field, ...row } = student;
    return {
      ...serializeStudent(row),
      stageName: grade?.stage.name ?? null,
      gradeName: grade?.name ?? null,
      fieldName: field?.name ?? null,
    };
  }

  async remove(id: string) {
    const student = await this.prisma.student.findUnique({
      where: { id },
      include: { _count: { select: { classes: true, attendances: true } } },
    });
    if (!student) throw new NotFoundException('دانش‌آموز یافت نشد');
    if (student._count.attendances > 0) {
      throw new BadRequestException(
        'برای این دانش‌آموز حضور و غیاب ثبت شده و حذف ممکن نیست',
      );
    }
    if (student._count.classes > 0) {
      throw new BadRequestException(
        'این دانش‌آموز در کلاس ثبت شده است. ابتدا عضویت را حذف کنید',
      );
    }
    await this.prisma.student.delete({ where: { id } });
    return { success: true };
  }

  template() {
    return createWorkbookBuffer('دانش‌آموزان', STUDENT_EXCEL_HEADERS);
  }

  async exportExcel() {
    const students = await this.prisma.student.findMany({
      orderBy: [{ lastName: 'asc' }, { firstName: 'asc' }],
    });
    const rows = students.map((s) => [
      s.firstName,
      s.lastName,
      s.studentNumber,
      s.phoneNumber,
      s.nationalCode,
      formatJalali(s.birthDate),
      s.fatherFirstName,
      s.fatherLastName,
      s.fatherPhoneNumber,
      s.motherFirstName,
      s.motherLastName,
      s.motherPhoneNumber,
      s.address,
      s.guardianName,
      s.guardianLastName,
      s.guardianRelation,
      s.guardianPhone,
      s.guardianAddress,
    ]);
    return createWorkbookBuffer('دانش‌آموزان', STUDENT_EXCEL_HEADERS, rows);
  }

  async importExcel(buffer: Buffer) {
    const records = await readSheetRows(buffer);
    if (!records.length) {
      throw new BadRequestException('فایل اکسل خالی است');
    }
    if (records.length > 2000) {
      throw new BadRequestException('حداکثر ۲۰۰۰ ردیف در هر ورود مجاز است');
    }
    const errors: Array<{ row: number; message: string }> = [];
    let created = 0;
    let updated = 0;
    for (let i = 0; i < records.length; i += 1) {
      const row = records[i];
      const nationalCode = pick(row, STUDENT_FIELD_ALIASES.nationalCode);
      const firstName = pick(row, STUDENT_FIELD_ALIASES.firstName);
      const lastName = pick(row, STUDENT_FIELD_ALIASES.lastName);
      if (!nationalCode || !firstName || !lastName) {
        errors.push({
          row: i + 2,
          message: 'نام، نام خانوادگی و کد ملی الزامی است',
        });
        continue;
      }
      let birthDate: Date | null = null;
      const birthRaw = pick(row, STUDENT_FIELD_ALIASES.birthDate);
      try {
        birthDate = birthRaw ? excelCellToJalaliDate(birthRaw) : null;
      } catch {
        errors.push({ row: i + 2, message: 'تاریخ تولد نامعتبر است' });
        continue;
      }
      const data = {
        firstName,
        lastName,
        studentNumber: emptyToNull(pick(row, STUDENT_FIELD_ALIASES.studentNumber)),
        phoneNumber: emptyToNull(pick(row, STUDENT_FIELD_ALIASES.phoneNumber)),
        nationalCode,
        birthDate,
        fatherFirstName: emptyToNull(pick(row, STUDENT_FIELD_ALIASES.fatherFirstName)),
        fatherLastName: emptyToNull(pick(row, STUDENT_FIELD_ALIASES.fatherLastName)),
        fatherPhoneNumber: emptyToNull(pick(row, STUDENT_FIELD_ALIASES.fatherPhoneNumber)),
        motherFirstName: emptyToNull(pick(row, STUDENT_FIELD_ALIASES.motherFirstName)),
        motherLastName: emptyToNull(pick(row, STUDENT_FIELD_ALIASES.motherLastName)),
        motherPhoneNumber: emptyToNull(pick(row, STUDENT_FIELD_ALIASES.motherPhoneNumber)),
        address: emptyToNull(pick(row, STUDENT_FIELD_ALIASES.address)),
        guardianName: emptyToNull(pick(row, STUDENT_FIELD_ALIASES.guardianName)),
        guardianLastName: emptyToNull(pick(row, STUDENT_FIELD_ALIASES.guardianLastName)),
        guardianRelation: emptyToNull(pick(row, STUDENT_FIELD_ALIASES.guardianRelation)),
        guardianPhone: emptyToNull(pick(row, STUDENT_FIELD_ALIASES.guardianPhone)),
        guardianAddress: emptyToNull(pick(row, STUDENT_FIELD_ALIASES.guardianAddress)),
      };
      const existing = await this.prisma.student.findUnique({ where: { nationalCode } });
      if (existing) {
        await this.prisma.student.update({ where: { id: existing.id }, data });
        updated += 1;
      } else {
        await this.prisma.student.create({ data });
        created += 1;
      }
    }
    return { created, updated, errors };
  }
}
