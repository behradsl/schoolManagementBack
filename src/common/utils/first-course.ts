import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';

export function classDateKey(classId: string, date: Date) {
  return `${classId}|${date.toISOString()}`;
}

export async function firstStartByClassDate(prisma: PrismaService, classIds: string[], dates: Date[]) {
  const uniqueClasses = [...new Set(classIds)];
  const uniqueDates = [...new Map(dates.map((date) => [date.toISOString(), date])).values()];
  const first = new Map<string, string>();
  if (!uniqueClasses.length || !uniqueDates.length) return first;
  const slots = await prisma.$queryRaw<Array<{ classId: string; date: Date; startTime: string }>>(Prisma.sql`
    SELECT cc."classId" AS "classId", ar."date" AS "date", MIN(ts."startTime") AS "startTime"
    FROM "AttendanceRecord" ar
    JOIN "Lesson" l ON l.id = ar."lessonId"
    JOIN "TimeSlot" ts ON ts.id = l."timeSlotId"
    JOIN "ClassCycle" cc ON cc.id = ar."classCycleId"
    WHERE cc."classId" IN (${Prisma.join(uniqueClasses)})
      AND ar."date" IN (${Prisma.join(uniqueDates)})
    GROUP BY cc."classId", ar."date"
  `);
  for (const slot of slots) {
    const date = slot.date instanceof Date ? slot.date : new Date(slot.date);
    first.set(classDateKey(slot.classId, date), slot.startTime);
  }
  return first;
}
