import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import {
  CreateCalendarExceptionDto,
  CreateClassCycleDto,
  CreateCycleDto,
  SetLessonsDto,
  UpdateCalendarExceptionDto,
  UpdateClassCycleDto,
  UpdateCycleDto,
} from './dto/cycle.dto';
import { formatJalali, jalaliInfo, parseJalali } from '../common/utils/jalali';
import {
  assertClassCycleWindowFree,
  assertValidRange,
  assertWithinWindow,
} from '../common/utils/date-window';

const slotOrder = [{ cycleDay: 'asc' as const }, { order: 'asc' as const }];

@Injectable()
export class CyclesService {
  constructor(private prisma: PrismaService) {}

  findAll() {
    return this.prisma.cycle.findMany({
      include: {
        timeSlots: { orderBy: slotOrder },
        _count: { select: { classCycles: true } },
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  async findOne(id: string) {
    const cycle = await this.prisma.cycle.findUnique({
      where: { id },
      include: {
        timeSlots: { orderBy: slotOrder },
        classCycles: {
          include: {
            class: { include: { studyYear: true } },
            lessons: { include: { teacher: true, timeSlot: true } },
          },
        },
      },
    });
    if (!cycle) throw new NotFoundException('سیکل آموزشی یافت نشد');
    return {
      ...cycle,
      classCycles: cycle.classCycles.map((item) => ({
        ...item,
        startDate: formatJalali(item.startDate),
        endDate: formatJalali(item.endDate),
        startDateInfo: jalaliInfo(item.startDate),
        endDateInfo: jalaliInfo(item.endDate),
        class: {
          ...item.class,
          studyingYearName: item.class.studyYear.name,
          studyYear: {
            ...item.class.studyYear,
            startDate: formatJalali(item.class.studyYear.startDate),
            endDate: formatJalali(item.class.studyYear.endDate),
          },
        },
      })),
    };
  }

  create(dto: CreateCycleDto) {
    this.assertSlots(dto.dayCount, dto.timeSlots);
    return this.prisma.cycle.create({
      data: {
        name: dto.name.trim(),
        dayCount: dto.dayCount,
        timeSlots: dto.timeSlots?.length
          ? { create: dto.timeSlots.map((slot) => this.slotData(slot)) }
          : undefined,
      },
      include: { timeSlots: { orderBy: slotOrder } },
    });
  }

  async update(id: string, dto: UpdateCycleDto) {
    await this.ensureCycle(id);
    this.assertSlots(dto.dayCount, dto.timeSlots);
    return this.prisma.$transaction(async (tx) => {
      await tx.cycle.update({
        where: { id },
        data: { name: dto.name.trim(), dayCount: dto.dayCount },
      });
      await tx.lesson.deleteMany({
        where: { timeSlot: { cycleId: id, cycleDay: { gt: dto.dayCount } } },
      });
      await tx.timeSlot.deleteMany({
        where: { cycleId: id, cycleDay: { gt: dto.dayCount } },
      });
      if (dto.timeSlots) {
        const keepIds = dto.timeSlots.filter((s) => s.id).map((s) => s.id as string);
        const staleLessons: Prisma.LessonWhereInput = keepIds.length
          ? { timeSlot: { cycleId: id, id: { notIn: keepIds } } }
          : { timeSlot: { cycleId: id } };
        await tx.lesson.deleteMany({ where: staleLessons });
        await tx.timeSlot.deleteMany({
          where: keepIds.length
            ? { cycleId: id, id: { notIn: keepIds } }
            : { cycleId: id },
        });
        for (const slot of dto.timeSlots) {
          if (slot.id) {
            await tx.timeSlot.update({
              where: { id: slot.id },
              data: this.slotData(slot),
            });
          } else {
            await tx.timeSlot.create({
              data: { cycleId: id, ...this.slotData(slot) },
            });
          }
        }
      }
      return tx.cycle.findUnique({
        where: { id },
        include: { timeSlots: { orderBy: slotOrder } },
      });
    });
  }

  async remove(id: string) {
    await this.ensureCycle(id);
    await this.prisma.cycle.delete({ where: { id } });
    return { success: true };
  }

  async createClassCycle(dto: CreateClassCycleDto) {
    const cycle = await this.ensureCycle(dto.cycleId);
    const schoolClass = await this.prisma.schoolClass.findUnique({
      where: { id: dto.classId },
      include: { studyYear: true },
    });
    if (!schoolClass) throw new NotFoundException('کلاس یافت نشد');
    if (dto.startCycleDay < 1 || dto.startCycleDay > cycle.dayCount) {
      throw new BadRequestException(
        `روز شروع سیکل باید بین 1 و ${cycle.dayCount} باشد`,
      );
    }
    const startDate = parseJalali(dto.startDate);
    const endDate = parseJalali(dto.endDate);
    assertValidRange(startDate, endDate);
    assertWithinWindow(
      startDate,
      endDate,
      schoolClass.studyYear.startDate,
      schoolClass.studyYear.endDate,
      'بازه سیکل باید داخل سال تحصیلی کلاس باشد',
    );
    await assertClassCycleWindowFree(this.prisma, dto.classId, startDate, endDate);
    const created = await this.prisma.classCycle.create({
      data: {
        classId: dto.classId,
        cycleId: dto.cycleId,
        startDate,
        endDate,
        startCycleDay: dto.startCycleDay,
      },
      include: { class: true, cycle: { include: { timeSlots: { orderBy: slotOrder } } } },
    });
    return {
      ...created,
      startDate: formatJalali(created.startDate),
      endDate: formatJalali(created.endDate),
      startDateInfo: jalaliInfo(created.startDate),
    };
  }

  async updateClassCycle(id: string, dto: UpdateClassCycleDto) {
    const classCycle = await this.prisma.classCycle.findUnique({
      where: { id },
      include: { cycle: true, class: { include: { studyYear: true } } },
    });
    if (!classCycle) throw new NotFoundException('سیکل کلاس یافت نشد');
    const startDate = dto.startDate ? parseJalali(dto.startDate) : classCycle.startDate;
    const endDate = dto.endDate ? parseJalali(dto.endDate) : classCycle.endDate;
    const startCycleDay = dto.startCycleDay ?? classCycle.startCycleDay;
    if (startCycleDay < 1 || startCycleDay > classCycle.cycle.dayCount) {
      throw new BadRequestException(
        `روز شروع سیکل باید بین 1 و ${classCycle.cycle.dayCount} باشد`,
      );
    }
    assertValidRange(startDate, endDate);
    assertWithinWindow(
      startDate,
      endDate,
      classCycle.class.studyYear.startDate,
      classCycle.class.studyYear.endDate,
      'بازه سیکل باید داخل سال تحصیلی کلاس باشد',
    );
    await assertClassCycleWindowFree(this.prisma, classCycle.classId, startDate, endDate, id);
    const updated = await this.prisma.classCycle.update({
      where: { id },
      data: { startDate, endDate, startCycleDay },
      include: { class: true, cycle: true },
    });
    return {
      ...updated,
      startDate: formatJalali(updated.startDate),
      endDate: formatJalali(updated.endDate),
    };
  }

  async removeClassCycle(id: string) {
    const classCycle = await this.prisma.classCycle.findUnique({ where: { id } });
    if (!classCycle) throw new NotFoundException('سیکل کلاس یافت نشد');
    await this.prisma.classCycle.delete({ where: { id } });
    return { success: true };
  }

  async getClassCycle(id: string) {
    const classCycle = await this.prisma.classCycle.findUnique({
      where: { id },
      include: {
        class: { include: { students: { include: { student: true } }, studyYear: true } },
        cycle: { include: { timeSlots: { orderBy: slotOrder } } },
        lessons: { include: { teacher: true, timeSlot: true } },
      },
    });
    if (!classCycle) throw new NotFoundException('سیکل کلاس یافت نشد');
    return {
      ...classCycle,
      startDate: formatJalali(classCycle.startDate),
      endDate: formatJalali(classCycle.endDate),
      startDateInfo: jalaliInfo(classCycle.startDate),
      endDateInfo: jalaliInfo(classCycle.endDate),
    };
  }

  async setLessons(id: string, dto: SetLessonsDto) {
    const classCycle = await this.prisma.classCycle.findUnique({
      where: { id },
      include: { cycle: { include: { timeSlots: true } } },
    });
    if (!classCycle) throw new NotFoundException('سیکل کلاس یافت نشد');
    const slots = new Map(classCycle.cycle.timeSlots.map((s) => [s.id, s]));
    for (const lesson of dto.lessons) {
      if (lesson.cycleDay < 1 || lesson.cycleDay > classCycle.cycle.dayCount) {
        throw new BadRequestException('شماره روز سیکل نامعتبر است');
      }
      const slot = slots.get(lesson.timeSlotId);
      if (!slot) {
        throw new BadRequestException('ساعت آموزشی به این سیکل تعلق ندارد');
      }
      if (slot.cycleDay !== lesson.cycleDay) {
        throw new BadRequestException('این ساعت آموزشی مربوط به این روز سیکل نیست');
      }
    }
    await this.prisma.$transaction(async (tx) => {
      const keepKeys = dto.lessons.map((l) => `${l.cycleDay}:${l.timeSlotId}`);
      const existing = await tx.lesson.findMany({ where: { classCycleId: id } });
      const toDelete = existing.filter(
        (l) => !keepKeys.includes(`${l.cycleDay}:${l.timeSlotId}`),
      );
      if (toDelete.length) {
        await tx.lesson.deleteMany({
          where: { id: { in: toDelete.map((l) => l.id) } },
        });
      }
      for (const lesson of dto.lessons) {
        await tx.lesson.upsert({
          where: {
            classCycleId_timeSlotId_cycleDay: {
              classCycleId: id,
              timeSlotId: lesson.timeSlotId,
              cycleDay: lesson.cycleDay,
            },
          },
          update: {
            courseName: lesson.courseName.trim(),
            teacherId: lesson.teacherId,
          },
          create: {
            classCycleId: id,
            timeSlotId: lesson.timeSlotId,
            cycleDay: lesson.cycleDay,
            courseName: lesson.courseName.trim(),
            teacherId: lesson.teacherId,
          },
        });
      }
    });
    return this.getClassCycle(id);
  }

  listExceptions() {
    return this.prisma.calendarException.findMany({
      orderBy: { startDate: 'asc' },
    }).then((rows) => rows.map((row) => this.serializeException(row)));
  }

  async createException(dto: CreateCalendarExceptionDto) {
    const startDate = parseJalali(dto.startDate);
    const endDate = parseJalali(dto.endDate);
    if (endDate < startDate) {
      throw new BadRequestException('تاریخ پایان نمی‌تواند قبل از تاریخ شروع باشد');
    }
    const created = await this.prisma.calendarException.create({
      data: {
        title: dto.title.trim(),
        type: dto.type,
        startDate,
        endDate,
        note: dto.note?.trim() || null,
      },
    });
    return this.serializeException(created);
  }

  async updateException(id: string, dto: UpdateCalendarExceptionDto) {
    const current = await this.prisma.calendarException.findUnique({ where: { id } });
    if (!current) throw new NotFoundException('تعطیلی یافت نشد');
    const startDate = dto.startDate ? parseJalali(dto.startDate) : current.startDate;
    const endDate = dto.endDate ? parseJalali(dto.endDate) : current.endDate;
    if (endDate < startDate) {
      throw new BadRequestException('تاریخ پایان نمی‌تواند قبل از تاریخ شروع باشد');
    }
    const updated = await this.prisma.calendarException.update({
      where: { id },
      data: {
        title: dto.title?.trim() ?? current.title,
        type: dto.type ?? current.type,
        startDate,
        endDate,
        note: dto.note === undefined ? current.note : dto.note.trim() || null,
      },
    });
    return this.serializeException(updated);
  }

  async removeException(id: string) {
    const current = await this.prisma.calendarException.findUnique({ where: { id } });
    if (!current) throw new NotFoundException('تعطیلی یافت نشد');
    await this.prisma.calendarException.delete({ where: { id } });
    return { success: true };
  }

  async findExceptionForDate(date: Date) {
    const row = await this.prisma.calendarException.findFirst({
      where: {
        startDate: { lte: date },
        endDate: { gte: date },
      },
      orderBy: { startDate: 'asc' },
    });
    return row ? this.serializeException(row) : null;
  }

  private serializeException(row: {
    id: string;
    title: string;
    type: string;
    startDate: Date;
    endDate: Date;
    note: string | null;
  }) {
    return {
      ...row,
      startDate: formatJalali(row.startDate),
      endDate: formatJalali(row.endDate),
    };
  }

  private slotData(slot: NonNullable<CreateCycleDto['timeSlots']>[number]) {
    return {
      cycleDay: slot.cycleDay,
      name: slot.name.trim(),
      order: slot.order,
      startTime: slot.startTime,
      endTime: slot.endTime,
    };
  }

  private assertSlots(dayCount: number, slots?: CreateCycleDto['timeSlots']) {
    if (!slots) return;
    const seen = new Set<string>();
    for (const slot of slots) {
      if (slot.cycleDay < 1 || slot.cycleDay > dayCount) {
        throw new BadRequestException(
          `روز ${slot.cycleDay} خارج از محدوده سیکل (${dayCount} روز) است`,
        );
      }
      const key = `${slot.cycleDay}:${slot.order}`;
      if (seen.has(key)) {
        throw new BadRequestException(`ساعت تکراری در روز ${slot.cycleDay} سیکل`);
      }
      seen.add(key);
    }
  }

  private async ensureCycle(id: string) {
    const cycle = await this.prisma.cycle.findUnique({ where: { id } });
    if (!cycle) throw new NotFoundException('سیکل آموزشی یافت نشد');
    return cycle;
  }
}
