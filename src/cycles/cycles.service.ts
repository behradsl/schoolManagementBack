import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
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
  assertWindowCoversAttendance,
  assertWithinWindow,
  datesOverlap,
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
        lessons: item.lessons.map((lesson) => ({
          ...lesson,
          startDate: formatJalali(lesson.startDate),
          endDate: formatJalali(lesson.endDate),
        })),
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
      const existingSlots = await tx.timeSlot.findMany({
        where: { cycleId: id },
        include: { _count: { select: { lessons: true } } },
      });
      const keepIds = dto.timeSlots
        ? dto.timeSlots.filter((slot) => slot.id).map((slot) => slot.id as string)
        : existingSlots.map((slot) => slot.id);
      for (const slot of existingSlots) {
        const dropped =
          slot.cycleDay > dto.dayCount ||
          (dto.timeSlots ? !keepIds.includes(slot.id) : false);
        if (dropped && slot._count.lessons > 0) {
          throw new BadRequestException(
            `ساعت «${slot.name}» روز ${slot.cycleDay} به درس کلاس اختصاص دارد و قابل حذف نیست`,
          );
        }
      }
      if (dto.timeSlots) {
        for (const incoming of dto.timeSlots) {
          if (!incoming.id) continue;
          const current = existingSlots.find((slot) => slot.id === incoming.id);
          if (!current || current._count.lessons === 0) continue;
          if (current.cycleDay !== incoming.cycleDay) {
            throw new BadRequestException(
              `ساعت «${current.name}» دارای درس ثبت‌شده است و روز سیکل آن قابل تغییر نیست`,
            );
          }
        }
      }
      await tx.cycle.update({
        where: { id },
        data: { name: dto.name.trim(), dayCount: dto.dayCount },
      });
      await tx.timeSlot.deleteMany({
        where: { cycleId: id, cycleDay: { gt: dto.dayCount } },
      });
      if (dto.timeSlots) {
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
    const cycle = await this.prisma.cycle.findUnique({
      where: { id },
      include: { _count: { select: { classCycles: true } } },
    });
    if (!cycle) throw new NotFoundException('سیکل آموزشی یافت نشد');
    if (cycle._count.classCycles > 0) {
      throw new BadRequestException(
        'این سیکل به کلاس اختصاص داده شده است و تا زمان حذف آن اختصاص‌ها قابل حذف نیست',
      );
    }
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
    const attendance = await this.prisma.attendanceRecord.aggregate({
      where: { classCycleId: id },
      _min: { date: true },
      _max: { date: true },
    });
    assertWindowCoversAttendance(
      startDate,
      endDate,
      attendance._min.date,
      attendance._max.date,
      'سیکل کلاس',
    );
    if (
      startCycleDay !== classCycle.startCycleDay &&
      (attendance._min.date || attendance._max.date)
    ) {
      throw new BadRequestException(
        'با وجود حضور و غیاب ثبت‌شده، روز شروع سیکل قابل تغییر نیست',
      );
    }
    const updated = await this.prisma.$transaction(async (tx) => {
      const lessons = await tx.lesson.findMany({ where: { classCycleId: id } });
      for (const lesson of lessons) {
        const outside =
          lesson.endDate.getTime() < startDate.getTime() ||
          lesson.startDate.getTime() > endDate.getTime();
        if (outside) {
          const count = await tx.attendanceRecord.count({ where: { lessonId: lesson.id } });
          if (count > 0) {
            throw new BadRequestException(
              `درس «${lesson.courseName}» خارج از بازه جدید سیکل است و حضور و غیاب دارد`,
            );
          }
          await tx.lesson.delete({ where: { id: lesson.id } });
          continue;
        }
        const nextStart = lesson.startDate.getTime() < startDate.getTime() ? startDate : lesson.startDate;
        const nextEnd = lesson.endDate.getTime() > endDate.getTime() ? endDate : lesson.endDate;
        if (
          nextStart.getTime() === lesson.startDate.getTime() &&
          nextEnd.getTime() === lesson.endDate.getTime()
        ) {
          continue;
        }
        const attendance = await tx.attendanceRecord.aggregate({
          where: { lessonId: lesson.id },
          _min: { date: true },
          _max: { date: true },
        });
        assertWindowCoversAttendance(
          nextStart,
          nextEnd,
          attendance._min.date,
          attendance._max.date,
          `درس «${lesson.courseName}»`,
        );
        await tx.lesson.update({
          where: { id: lesson.id },
          data: { startDate: nextStart, endDate: nextEnd },
        });
      }
      return tx.classCycle.update({
        where: { id },
        data: { startDate, endDate, startCycleDay },
        include: { class: true, cycle: true },
      });
    });
    return {
      ...updated,
      startDate: formatJalali(updated.startDate),
      endDate: formatJalali(updated.endDate),
    };
  }

  async removeClassCycle(id: string) {
    const classCycle = await this.prisma.classCycle.findUnique({
      where: { id },
      include: { _count: { select: { lessons: true } } },
    });
    if (!classCycle) throw new NotFoundException('سیکل کلاس یافت نشد');
    if (classCycle._count.lessons > 0) {
      throw new BadRequestException(
        'برای این کلاس درس و دبیر ثبت شده است. تا وقتی اختصاص درسی وجود دارد، حذف سیکل کلاس ممکن نیست',
      );
    }
    await this.prisma.classCycle.delete({ where: { id } });
    return { success: true };
  }

  async getClassCycle(id: string) {
    const classCycle = await this.prisma.classCycle.findUnique({
      where: { id },
      include: {
        class: { include: { students: { include: { student: true } }, studyYear: true } },
        cycle: { include: { timeSlots: { orderBy: slotOrder } } },
        lessons: {
          include: {
            teacher: true,
            timeSlot: true,
            _count: { select: { attendances: true } },
          },
        },
      },
    });
    if (!classCycle) throw new NotFoundException('سیکل کلاس یافت نشد');
    return {
      ...classCycle,
      startDate: formatJalali(classCycle.startDate),
      endDate: formatJalali(classCycle.endDate),
      startDateInfo: jalaliInfo(classCycle.startDate),
      endDateInfo: jalaliInfo(classCycle.endDate),
      lessons: classCycle.lessons
        .slice()
        .sort((a, b) => a.startDate.getTime() - b.startDate.getTime())
        .map((lesson) => ({
          ...lesson,
          startDate: formatJalali(lesson.startDate),
          endDate: formatJalali(lesson.endDate),
          attendanceCount: lesson._count.attendances,
        })),
    };
  }

  async setLessons(id: string, dto: SetLessonsDto) {
    const classCycle = await this.prisma.classCycle.findUnique({
      where: { id },
      include: { cycle: { include: { timeSlots: true } } },
    });
    if (!classCycle) throw new NotFoundException('سیکل کلاس یافت نشد');
    const slots = new Map(classCycle.cycle.timeSlots.map((s) => [s.id, s]));
    const seenIds = new Set<string>();
    const parsed = dto.lessons.map((lesson) => {
      if (lesson.id) {
        if (seenIds.has(lesson.id)) {
          throw new BadRequestException('یک بازه درس دو بار ارسال شده است');
        }
        seenIds.add(lesson.id);
      }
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
      let startDate: Date;
      let endDate: Date;
      try {
        startDate = parseJalali(lesson.startDate);
        endDate = parseJalali(lesson.endDate);
      } catch {
        throw new BadRequestException('تاریخ شمسی نامعتبر است');
      }
      const courseName = lesson.courseName.trim();
      assertValidRange(startDate, endDate);
      assertWithinWindow(
        startDate,
        endDate,
        classCycle.startDate,
        classCycle.endDate,
        `بازه درس «${courseName}» باید داخل بازه سیکل کلاس (از ${formatJalali(classCycle.startDate)} تا ${formatJalali(classCycle.endDate)}) باشد`,
      );
      return {
        ...lesson,
        courseName,
        startDate,
        endDate,
        slotName: slot.name,
      };
    });
    const bySlot = new Map<string, typeof parsed>();
    for (const lesson of parsed) {
      const key = `${lesson.cycleDay}:${lesson.timeSlotId}`;
      const list = bySlot.get(key) ?? [];
      for (const other of list) {
        if (datesOverlap(lesson.startDate, lesson.endDate, other.startDate, other.endDate)) {
          throw new BadRequestException(
            `در روز ${lesson.cycleDay}، ساعت «${lesson.slotName}»، بازه ${formatJalali(lesson.startDate)} تا ${formatJalali(lesson.endDate)} با بازه ${formatJalali(other.startDate)} تا ${formatJalali(other.endDate)} تداخل دارد`,
          );
        }
      }
      list.push(lesson);
      bySlot.set(key, list);
    }
    const teacherIds = [...new Set(parsed.map((lesson) => lesson.teacherId))];
    if (teacherIds.length) {
      const count = await this.prisma.teacher.count({ where: { id: { in: teacherIds } } });
      if (count !== teacherIds.length) {
        throw new BadRequestException('دبیر انتخاب‌شده یافت نشد');
      }
    }
    await this.prisma.$transaction(async (tx) => {
      const existing = await tx.lesson.findMany({
        where: { classCycleId: id },
        include: { _count: { select: { attendances: true } } },
      });
      const existingById = new Map(existing.map((lesson) => [lesson.id, lesson]));
      for (const lesson of parsed) {
        if (lesson.id && !existingById.has(lesson.id)) {
          throw new BadRequestException('بازه درس یافت نشد');
        }
      }
      for (const lesson of existing) {
        if (lesson._count.attendances === 0) continue;
        const next = parsed.find((item) => item.id === lesson.id);
        if (!next) {
          throw new BadRequestException(
            `درس «${lesson.courseName}» از ${formatJalali(lesson.startDate)} تا ${formatJalali(lesson.endDate)} دارای حضور و غیاب است و قابل حذف نیست`,
          );
        }
        if (
          next.courseName !== lesson.courseName ||
          next.teacherId !== lesson.teacherId ||
          next.cycleDay !== lesson.cycleDay ||
          next.timeSlotId !== lesson.timeSlotId
        ) {
          throw new BadRequestException(
            `درس «${lesson.courseName}» دارای حضور و غیاب است و نام درس، دبیر یا جلسه آن قابل تغییر نیست`,
          );
        }
        const attendance = await tx.attendanceRecord.aggregate({
          where: { lessonId: lesson.id },
          _min: { date: true },
          _max: { date: true },
        });
        assertWindowCoversAttendance(
          next.startDate,
          next.endDate,
          attendance._min.date,
          attendance._max.date,
          `درس «${lesson.courseName}»`,
        );
      }
      const keep = new Set(parsed.map((lesson) => lesson.id).filter((lessonId): lessonId is string => !!lessonId));
      const toDelete = existing.filter((lesson) => !keep.has(lesson.id));
      if (toDelete.length) {
        await tx.lesson.deleteMany({ where: { id: { in: toDelete.map((lesson) => lesson.id) } } });
      }
      for (const lesson of parsed) {
        const data = {
          courseName: lesson.courseName,
          teacherId: lesson.teacherId,
          cycleDay: lesson.cycleDay,
          timeSlotId: lesson.timeSlotId,
          startDate: lesson.startDate,
          endDate: lesson.endDate,
        };
        if (lesson.id) {
          await tx.lesson.update({ where: { id: lesson.id }, data });
        } else {
          await tx.lesson.create({ data: { ...data, classCycleId: id } });
        }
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
