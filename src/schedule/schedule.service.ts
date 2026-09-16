import { ForbiddenException, Injectable } from '@nestjs/common';
import { Role } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { AuthUser } from '../common/types/auth-user';
import {
  cycleDayForDate,
  formatJalali,
  jalaliInfo,
  parseJalali,
} from '../common/utils/jalali';

@Injectable()
export class ScheduleService {
  constructor(private prisma: PrismaService) {}

  async getDaySchedule(
    dateStr: string,
    user: AuthUser,
    classId?: string,
    teacherId?: string,
  ) {
    const date = parseJalali(dateStr);
    const info = jalaliInfo(date);
    let effectiveTeacherId = teacherId;
    if (user.role === Role.TEACHER) {
      if (!user.teacherId) {
        throw new ForbiddenException('حساب دبیر به پرسنل متصل نیست');
      }
      effectiveTeacherId = user.teacherId;
    }
    const classCycles = await this.prisma.classCycle.findMany({
      where: {
        startDate: { lte: date },
        endDate: { gte: date },
        classId: classId || undefined,
      },
      include: {
        class: true,
        cycle: { include: { timeSlots: { orderBy: { order: 'asc' } } } },
        lessons: { include: { teacher: true, timeSlot: true } },
      },
    });
    const sessions: Array<{
      lessonId: string;
      classCycleId: string;
      date: string | null;
      cycleDay: number;
      class: (typeof classCycles)[number]['class'];
      timeSlot: (typeof classCycles)[number]['lessons'][number]['timeSlot'];
      courseName: string;
      teacher: (typeof classCycles)[number]['lessons'][number]['teacher'];
    }> = [];
    for (const classCycle of classCycles) {
      const cycleDay = cycleDayForDate(
        classCycle.startDate,
        classCycle.startCycleDay,
        classCycle.cycle.dayCount,
        date,
      );
      for (const lesson of classCycle.lessons) {
        if (lesson.cycleDay !== cycleDay) continue;
        if (effectiveTeacherId && lesson.teacherId !== effectiveTeacherId) continue;
        sessions.push({
          lessonId: lesson.id,
          classCycleId: classCycle.id,
          date: formatJalali(date),
          cycleDay,
          class: classCycle.class,
          timeSlot: lesson.timeSlot,
          courseName: lesson.courseName,
          teacher: lesson.teacher,
        });
      }
    }
    sessions.sort((a, b) => a.timeSlot.order - b.timeSlot.order);
    return { date: formatJalali(date), dateInfo: info, sessions };
  }
}
