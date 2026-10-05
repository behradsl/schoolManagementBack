import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import {
  CreateStudyYearDto,
  UpdateSchoolDto,
  UpdateStudyYearDto,
} from './dto/school.dto';
import { formatJalali, jalaliInfo, parseJalali } from '../common/utils/jalali';
import { assertValidRange } from '../common/utils/date-window';

@Injectable()
export class SchoolService {
  constructor(private prisma: PrismaService) {}

  async getSchool() {
    const school = await this.ensureSchool();
    return this.serializeSchool(school);
  }

  async updateSchool(dto: UpdateSchoolDto) {
    const current = await this.ensureSchool();
    const school = await this.prisma.school.update({
      where: { id: current.id },
      data: {
        name: dto.name.trim(),
        address: dto.address?.trim() || null,
      },
    });
    return this.serializeSchool(school);
  }

  async listStudyYears() {
    const school = await this.ensureSchool();
    const years = await this.prisma.studyYear.findMany({
      where: { schoolId: school.id },
      include: { _count: { select: { classes: true } } },
      orderBy: { startDate: 'desc' },
    });
    return years.map((year) => this.serializeStudyYear(year));
  }

  async createStudyYear(dto: CreateStudyYearDto) {
    const school = await this.ensureSchool();
    const startDate = parseJalali(dto.startDate);
    const endDate = parseJalali(dto.endDate);
    assertValidRange(startDate, endDate);
    const year = await this.prisma.studyYear.create({
      data: {
        schoolId: school.id,
        name: dto.name.trim(),
        startDate,
        endDate,
      },
      include: { _count: { select: { classes: true } } },
    });
    return this.serializeStudyYear(year);
  }

  async updateStudyYear(id: string, dto: UpdateStudyYearDto) {
    const current = await this.prisma.studyYear.findUnique({ where: { id } });
    if (!current) throw new NotFoundException('سال تحصیلی یافت نشد');
    const startDate = parseJalali(dto.startDate);
    const endDate = parseJalali(dto.endDate);
    assertValidRange(startDate, endDate);
    const cycles = await this.prisma.classCycle.findMany({
      where: { class: { studyYearId: id } },
      include: { class: true },
    });
    const cycleOutside = cycles.find(
      (item) =>
        item.startDate.getTime() < startDate.getTime() ||
        item.endDate.getTime() > endDate.getTime(),
    );
    if (cycleOutside) {
      throw new BadRequestException(
        `بازه سال تحصیلی نمی‌تواند اختصاص سیکل کلاس «${cycleOutside.class.name}» (${formatJalali(cycleOutside.startDate)} تا ${formatJalali(cycleOutside.endDate)}) را قطع کند`,
      );
    }
    const enrollments = await this.prisma.classStudent.findMany({
      where: { class: { studyYearId: id } },
      include: { class: true, student: true },
    });
    const enrollmentOutside = enrollments.find(
      (item) =>
        item.startDate.getTime() < startDate.getTime() ||
        item.endDate.getTime() > endDate.getTime(),
    );
    if (enrollmentOutside) {
      throw new BadRequestException(
        `بازه سال تحصیلی نمی‌تواند عضویت ${enrollmentOutside.student.firstName} ${enrollmentOutside.student.lastName} در کلاس «${enrollmentOutside.class.name}» را قطع کند`,
      );
    }
    const year = await this.prisma.studyYear.update({
      where: { id },
      data: { name: dto.name.trim(), startDate, endDate },
      include: { _count: { select: { classes: true } } },
    });
    return this.serializeStudyYear(year);
  }

  async removeStudyYear(id: string) {
    const year = await this.prisma.studyYear.findUnique({
      where: { id },
      include: { _count: { select: { classes: true } } },
    });
    if (!year) throw new NotFoundException('سال تحصیلی یافت نشد');
    if (year._count.classes > 0) {
      throw new BadRequestException('سال تحصیلی دارای کلاس است و قابل حذف نیست');
    }
    await this.prisma.studyYear.delete({ where: { id } });
    return { success: true };
  }

  async ensureSchool() {
    const existing = await this.prisma.school.findFirst({ orderBy: { createdAt: 'asc' } });
    if (existing) return existing;
    return this.prisma.school.create({
      data: { name: 'مدرسه نمونه', address: null },
    });
  }

  private serializeSchool(school: { id: string; name: string; address: string | null }) {
    return school;
  }

  private serializeStudyYear(year: {
    id: string;
    name: string;
    startDate: Date;
    endDate: Date;
    _count?: { classes: number };
  }) {
    return {
      ...year,
      startDate: formatJalali(year.startDate),
      endDate: formatJalali(year.endDate),
      startDateInfo: jalaliInfo(year.startDate),
      endDateInfo: jalaliInfo(year.endDate),
    };
  }
}
