import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { CreateTeacherDto, UpdateTeacherDto } from './dto/teacher.dto';
import {
  createWorkbookBuffer,
  pick,
  readSheetRows,
  TEACHER_EXCEL_HEADERS,
} from '../common/utils/excel';
import { TEACHER_FIELD_ALIASES } from '../common/utils/serializers';

function emptyToNull(value?: string) {
  const t = value?.trim();
  return t ? t : null;
}

@Injectable()
export class TeachersService {
  constructor(private prisma: PrismaService) {}

  private dataFromDto(dto: CreateTeacherDto | UpdateTeacherDto) {
    return {
      firstName: dto.firstName.trim(),
      lastName: dto.lastName.trim(),
      phoneNumber: emptyToNull(dto.phoneNumber),
      personnelNumber: dto.personnelNumber.trim(),
      teachingField: emptyToNull(dto.teachingField),
    };
  }

  async findAll(search?: string) {
    const where: Prisma.TeacherWhereInput = search
      ? {
          OR: [
            { firstName: { contains: search, mode: 'insensitive' } },
            { lastName: { contains: search, mode: 'insensitive' } },
            { personnelNumber: { contains: search } },
            { teachingField: { contains: search, mode: 'insensitive' } },
          ],
        }
      : {};
    return this.prisma.teacher.findMany({
      where,
      include: { user: { select: { id: true, username: true, role: true } } },
      orderBy: [{ lastName: 'asc' }, { firstName: 'asc' }],
    });
  }

  async findOne(id: string) {
    const teacher = await this.prisma.teacher.findUnique({
      where: { id },
      include: { user: { select: { id: true, username: true, role: true } } },
    });
    if (!teacher) throw new NotFoundException('دبیر یافت نشد');
    return teacher;
  }

  async create(dto: CreateTeacherDto) {
    const exists = await this.prisma.teacher.findUnique({
      where: { personnelNumber: dto.personnelNumber.trim() },
    });
    if (exists) throw new ConflictException('کد پرسنلی تکراری است');
    return this.prisma.teacher.create({ data: this.dataFromDto(dto) });
  }

  async update(id: string, dto: UpdateTeacherDto) {
    const teacher = await this.prisma.teacher.findUnique({ where: { id } });
    if (!teacher) throw new NotFoundException('دبیر یافت نشد');
    if (dto.personnelNumber.trim() !== teacher.personnelNumber) {
      const exists = await this.prisma.teacher.findUnique({
        where: { personnelNumber: dto.personnelNumber.trim() },
      });
      if (exists) throw new ConflictException('کد پرسنلی تکراری است');
    }
    return this.prisma.teacher.update({
      where: { id },
      data: this.dataFromDto(dto),
    });
  }

  async remove(id: string) {
    const teacher = await this.prisma.teacher.findUnique({
      where: { id },
      include: { _count: { select: { lessons: true } } },
    });
    if (!teacher) throw new NotFoundException('دبیر یافت نشد');
    if (teacher._count.lessons > 0) {
      throw new BadRequestException(
        'این دبیر به درس کلاس اختصاص دارد و حذف ممکن نیست',
      );
    }
    await this.prisma.teacher.delete({ where: { id } });
    return { success: true };
  }

  template() {
    return createWorkbookBuffer('دبیران', TEACHER_EXCEL_HEADERS);
  }

  async exportExcel() {
    const teachers = await this.prisma.teacher.findMany({
      orderBy: [{ lastName: 'asc' }, { firstName: 'asc' }],
    });
    const rows = teachers.map((t) => [
      t.firstName,
      t.lastName,
      t.phoneNumber,
      t.personnelNumber,
      t.teachingField,
    ]);
    return createWorkbookBuffer('دبیران', TEACHER_EXCEL_HEADERS, rows);
  }

  async importExcel(buffer: Buffer) {
    const records = await readSheetRows(buffer);
    if (!records.length) throw new BadRequestException('فایل اکسل خالی است');
    const errors: Array<{ row: number; message: string }> = [];
    let created = 0;
    let updated = 0;
    for (let i = 0; i < records.length; i += 1) {
      const row = records[i];
      const firstName = pick(row, TEACHER_FIELD_ALIASES.firstName);
      const lastName = pick(row, TEACHER_FIELD_ALIASES.lastName);
      const personnelNumber = pick(row, TEACHER_FIELD_ALIASES.personnelNumber);
      if (!firstName || !lastName || !personnelNumber) {
        errors.push({
          row: i + 2,
          message: 'نام، نام خانوادگی و کد پرسنلی الزامی است',
        });
        continue;
      }
      const data = {
        firstName,
        lastName,
        personnelNumber,
        phoneNumber: emptyToNull(pick(row, TEACHER_FIELD_ALIASES.phoneNumber)),
        teachingField: emptyToNull(pick(row, TEACHER_FIELD_ALIASES.teachingField)),
      };
      const existing = await this.prisma.teacher.findUnique({
        where: { personnelNumber },
      });
      if (existing) {
        await this.prisma.teacher.update({ where: { id: existing.id }, data });
        updated += 1;
      } else {
        await this.prisma.teacher.create({ data });
        created += 1;
      }
    }
    return { created, updated, errors };
  }
}
