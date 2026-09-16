import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import {
  CreateClassCycleDto,
  CreateCycleDto,
  SetLessonsDto,
  UpdateClassCycleDto,
  UpdateCycleDto,
} from './dto/cycle.dto';
import { formatJalali, jalaliInfo, parseJalali } from '../common/utils/jalali';

@Injectable()
export class CyclesService {
  constructor(private prisma: PrismaService) {}

  findAll() {
    return this.prisma.cycle.findMany({
      include: {
        timeSlots: { orderBy: { order: 'asc' } },
        _count: { select: { classCycles: true } },
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  async findOne(id: string) {
    const cycle = await this.prisma.cycle.findUnique({
      where: { id },
      include: {
        timeSlots: { orderBy: { order: 'asc' } },
        classCycles: {
          include: {
            class: true,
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
      })),
    };
  }

  create(dto: CreateCycleDto) {
    return this.prisma.cycle.create({
      data: {
        name: dto.name.trim(),
        dayCount: dto.dayCount,
        timeSlots: dto.timeSlots?.length
          ? {
              create: dto.timeSlots.map((slot) => ({
                name: slot.name.trim(),
                order: slot.order,
                startTime: slot.startTime,
                endTime: slot.endTime,
              })),
            }
          : undefined,
      },
      include: { timeSlots: { orderBy: { order: 'asc' } } },
    });
  }

  async update(id: string, dto: UpdateCycleDto) {
    await this.ensureCycle(id);
    return this.prisma.$transaction(async (tx) => {
      await tx.cycle.update({
        where: { id },
        data: { name: dto.name.trim(), dayCount: dto.dayCount },
      });
      if (dto.timeSlots) {
        const keepIds = dto.timeSlots.filter((s) => s.id).map((s) => s.id as string);
        await tx.timeSlot.deleteMany({
          where: { cycleId: id, id: { notIn: keepIds } },
        });
        for (const slot of dto.timeSlots) {
          if (slot.id) {
            await tx.timeSlot.update({
              where: { id: slot.id },
              data: {
                name: slot.name.trim(),
                order: slot.order,
                startTime: slot.startTime,
                endTime: slot.endTime,
              },
            });
          } else {
            await tx.timeSlot.create({
              data: {
                cycleId: id,
                name: slot.name.trim(),
                order: slot.order,
                startTime: slot.startTime,
                endTime: slot.endTime,
              },
            });
          }
        }
      }
      return tx.cycle.findUnique({
        where: { id },
        include: { timeSlots: { orderBy: { order: 'asc' } } },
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
    });
    if (!schoolClass) throw new NotFoundException('کلاس یافت نشد');
    if (dto.startCycleDay < 1 || dto.startCycleDay > cycle.dayCount) {
      throw new BadRequestException(
        `روز شروع سیکل باید بین 1 و ${cycle.dayCount} باشد`,
      );
    }
    const startDate = parseJalali(dto.startDate);
    const endDate = parseJalali(dto.endDate);
    if (endDate < startDate) {
      throw new BadRequestException('تاریخ پایان نمی‌تواند قبل از تاریخ شروع باشد');
    }
    const created = await this.prisma.classCycle.create({
      data: {
        classId: dto.classId,
        cycleId: dto.cycleId,
        startDate,
        endDate,
        startCycleDay: dto.startCycleDay,
      },
      include: { class: true, cycle: { include: { timeSlots: true } } },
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
      include: { cycle: true },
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
    if (endDate < startDate) {
      throw new BadRequestException('تاریخ پایان نمی‌تواند قبل از تاریخ شروع باشد');
    }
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
        class: { include: { students: { include: { student: true } } } },
        cycle: { include: { timeSlots: { orderBy: { order: 'asc' } } } },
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
    const slotIds = new Set(classCycle.cycle.timeSlots.map((s) => s.id));
    for (const lesson of dto.lessons) {
      if (lesson.cycleDay < 1 || lesson.cycleDay > classCycle.cycle.dayCount) {
        throw new BadRequestException('شماره روز سیکل نامعتبر است');
      }
      if (!slotIds.has(lesson.timeSlotId)) {
        throw new BadRequestException('ساعت آموزشی به این سیکل تعلق ندارد');
      }
    }
    await this.prisma.$transaction(async (tx) => {
      const keepKeys = dto.lessons.map(
        (l) => `${l.cycleDay}:${l.timeSlotId}`,
      );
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

  private async ensureCycle(id: string) {
    const cycle = await this.prisma.cycle.findUnique({ where: { id } });
    if (!cycle) throw new NotFoundException('سیکل آموزشی یافت نشد');
    return cycle;
  }
}
