import { BadRequestException } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { formatJalali } from './jalali';

export function datesOverlap(aStart: Date, aEnd: Date, bStart: Date, bEnd: Date) {
  return aStart.getTime() <= bEnd.getTime() && bStart.getTime() <= aEnd.getTime();
}

export function assertValidRange(start: Date, end: Date) {
  if (end.getTime() < start.getTime()) {
    throw new BadRequestException('تاریخ پایان نمی‌تواند قبل از تاریخ شروع باشد');
  }
}

export function assertWindowCoversAttendance(
  start: Date,
  end: Date,
  earliest: Date | null | undefined,
  latest: Date | null | undefined,
  subject: string,
) {
  if (earliest && start.getTime() > earliest.getTime()) {
    throw new BadRequestException(
      `تاریخ شروع ${subject} نمی‌تواند بعد از ${formatJalali(earliest)} باشد؛ در این تاریخ حضور و غیاب ثبت شده است`,
    );
  }
  if (latest && end.getTime() < latest.getTime()) {
    throw new BadRequestException(
      `تاریخ پایان ${subject} نمی‌تواند قبل از ${formatJalali(latest)} باشد؛ در این تاریخ حضور و غیاب ثبت شده است`,
    );
  }
}

export function assertWithinWindow(
  innerStart: Date,
  innerEnd: Date,
  outerStart: Date,
  outerEnd: Date,
  message: string,
) {
  if (innerStart.getTime() < outerStart.getTime() || innerEnd.getTime() > outerEnd.getTime()) {
    throw new BadRequestException(message);
  }
}

export async function assertStudentClassWindowFree(
  prisma: PrismaService,
  studentId: string,
  startDate: Date,
  endDate: Date,
  exceptClassId?: string,
) {
  const enrollments = await prisma.classStudent.findMany({
    where: {
      studentId,
      ...(exceptClassId ? { classId: { not: exceptClassId } } : {}),
    },
    include: { class: { include: { studyYear: true } } },
  });
  const clash = enrollments.find((row) =>
    datesOverlap(startDate, endDate, row.startDate, row.endDate),
  );
  if (clash) {
    throw new BadRequestException(
      `این دانش‌آموز در این بازه در کلاس «${clash.class.name}» سال ${clash.class.studyYear.name} عضو است`,
    );
  }
}

export async function assertClassCycleWindowFree(
  prisma: PrismaService,
  classId: string,
  startDate: Date,
  endDate: Date,
  exceptId?: string,
) {
  const assignments = await prisma.classCycle.findMany({
    where: {
      classId,
      ...(exceptId ? { id: { not: exceptId } } : {}),
    },
    include: { cycle: true },
  });
  const clash = assignments.find((row) =>
    datesOverlap(startDate, endDate, row.startDate, row.endDate),
  );
  if (clash) {
    throw new BadRequestException(
      `این کلاس در این بازه به سیکل «${clash.cycle.name}» اختصاص دارد`,
    );
  }
}
