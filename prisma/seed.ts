import { PrismaClient, Role, AttendanceStatus } from '@prisma/client';
import * as bcrypt from 'bcryptjs';
import * as jalaali from 'jalaali-js';

const prisma = new PrismaClient();

function jalaliDate(jy: number, jm: number, jd: number) {
  const g = jalaali.toGregorian(jy, jm, jd);
  return new Date(Date.UTC(g.gy, g.gm - 1, g.gd));
}

function weeklySlots() {
  const hours = [
    { name: 'ساعت اول', order: 1, startTime: '08:00', endTime: '10:00' },
    { name: 'ساعت دوم', order: 2, startTime: '10:30', endTime: '12:30' },
    { name: 'ساعت سوم', order: 3, startTime: '13:30', endTime: '15:30' },
  ];
  const slots: Array<{
    name: string;
    order: number;
    startTime: string;
    endTime: string;
    cycleDay: number;
  }> = [];
  for (let day = 1; day <= 4; day += 1) {
    for (const hour of hours) slots.push({ ...hour, cycleDay: day });
  }
  slots.push({ ...hours[0], cycleDay: 5 });
  slots.push({ ...hours[1], cycleDay: 5 });
  return slots;
}

async function main() {
  const adminHash = await bcrypt.hash('Admin@123', 10);
  const teacherHash = await bcrypt.hash('Teacher@123', 10);

  const teacher = await prisma.teacher.upsert({
    where: { personnelNumber: '1001' },
    update: {},
    create: {
      firstName: 'علی',
      lastName: 'محمدی',
      phoneNumber: '09121234567',
      personnelNumber: '1001',
      teachingField: 'زیست‌شناسی',
    },
  });

  const mathTeacher = await prisma.teacher.upsert({
    where: { personnelNumber: '1002' },
    update: {},
    create: {
      firstName: 'مریم',
      lastName: 'رضایی',
      phoneNumber: '09129876543',
      personnelNumber: '1002',
      teachingField: 'ریاضی',
    },
  });

  await prisma.user.upsert({
    where: { username: 'admin' },
    update: {},
    create: {
      username: 'admin',
      password: adminHash,
      role: Role.ADMIN,
    },
  });

  await prisma.user.upsert({
    where: { username: 'teacher' },
    update: { teacherId: teacher.id },
    create: {
      username: 'teacher',
      password: teacherHash,
      role: Role.TEACHER,
      teacherId: teacher.id,
    },
  });

  const studentsData = [
    {
      firstName: 'حسین',
      lastName: 'کریمی',
      studentNumber: '1405001',
      nationalCode: '0012345678',
      phoneNumber: '09351230001',
      fatherFirstName: 'رضا',
      fatherLastName: 'کریمی',
      fatherPhoneNumber: '09121110001',
      motherFirstName: 'زهرا',
      motherLastName: 'احمدی',
      motherPhoneNumber: '09121110002',
      address: 'تهران، خیابان انقلاب',
      birthDate: jalaliDate(1388, 2, 15),
    },
    {
      firstName: 'سارا',
      lastName: 'موسوی',
      studentNumber: '1405002',
      nationalCode: '0012345679',
      phoneNumber: '09351230002',
      fatherFirstName: 'حسن',
      fatherLastName: 'موسوی',
      fatherPhoneNumber: '09121110003',
      motherFirstName: 'فاطمه',
      motherLastName: 'کاظمی',
      motherPhoneNumber: '09121110004',
      address: 'تهران، خیابان آزادی',
      birthDate: jalaliDate(1388, 5, 21),
    },
    {
      firstName: 'امیر',
      lastName: 'نوری',
      studentNumber: '1405003',
      nationalCode: '0012345680',
      phoneNumber: '09351230003',
      fatherFirstName: 'مهدی',
      fatherLastName: 'نوری',
      fatherPhoneNumber: '09121110005',
      motherFirstName: 'لیلا',
      motherLastName: 'جعفری',
      motherPhoneNumber: '09121110006',
      address: 'کرج، بلوار دانش',
      guardianName: 'کاظم',
      guardianLastName: 'نوری',
      guardianRelation: 'عمو',
      guardianPhone: '09121110007',
      birthDate: jalaliDate(1387, 11, 3),
    },
  ];

  const students: Array<{ id: string; nationalCode: string }> = [];
  for (const data of studentsData) {
    const student = await prisma.student.upsert({
      where: { nationalCode: data.nationalCode },
      update: data,
      create: data,
    });
    students.push(student);
  }

  const school = await prisma.school.findFirst();
  const schoolRecord =
    school ??
    (await prisma.school.create({
      data: { name: 'دبیرستان نمونه شهید بهشتی', address: 'تهران، خیابان انقلاب' },
    }));

  const studyYear = await prisma.studyYear.upsert({
    where: {
      schoolId_name: { schoolId: schoolRecord.id, name: '1405-1406' },
    },
    update: {},
    create: {
      schoolId: schoolRecord.id,
      name: '1405-1406',
      startDate: jalaliDate(1405, 7, 1),
      endDate: jalaliDate(1406, 3, 31),
    },
  });

  const schoolClass = await prisma.schoolClass.upsert({
    where: {
      studyYearId_name: { studyYearId: studyYear.id, name: 'دوم تجربی' },
    },
    update: {},
    create: {
      schoolId: schoolRecord.id,
      studyYearId: studyYear.id,
      name: 'دوم تجربی',
      fieldOfStudy: 'علوم تجربی',
      level: 'سال دوم',
    },
  });

  await prisma.classStudent.createMany({
    data: students.map((s) => ({
      classId: schoolClass.id,
      studentId: s.id,
      startDate: studyYear.startDate,
      endDate: studyYear.endDate,
    })),
    skipDuplicates: true,
  });

  let cycle = await prisma.cycle.findFirst({ where: { name: 'سیکل هفتگی' } });
  if (!cycle) {
    cycle = await prisma.cycle.create({
      data: {
        name: 'سیکل هفتگی',
        dayCount: 7,
        timeSlots: {
          create: weeklySlots(),
        },
      },
    });
  } else {
    const cycleId = cycle.id;
    await prisma.lesson.deleteMany({ where: { classCycle: { cycleId } } });
    await prisma.timeSlot.deleteMany({ where: { cycleId } });
    await prisma.timeSlot.createMany({
      data: weeklySlots().map((slot) => ({ ...slot, cycleId })),
    });
  }

  const slots = await prisma.timeSlot.findMany({
    where: { cycleId: cycle.id },
    orderBy: [{ cycleDay: 'asc' }, { order: 'asc' }],
  });
  const slotByDayOrder = new Map(
    slots.map((slot) => [`${slot.cycleDay}:${slot.order}`, slot]),
  );

  let classCycle = await prisma.classCycle.findFirst({
    where: { classId: schoolClass.id, cycleId: cycle.id },
  });
  if (!classCycle) {
    classCycle = await prisma.classCycle.create({
      data: {
        classId: schoolClass.id,
        cycleId: cycle.id,
        startDate: jalaliDate(1405, 6, 1),
        endDate: jalaliDate(1406, 3, 31),
        startCycleDay: 1,
      },
    });
  }

  const courses = [
    { day: 1, slot: 1, course: 'زیست‌شناسی', teacherId: teacher.id },
    { day: 1, slot: 2, course: 'ریاضی', teacherId: mathTeacher.id },
    { day: 1, slot: 3, course: 'شیمی', teacherId: teacher.id },
    { day: 2, slot: 1, course: 'ریاضی', teacherId: mathTeacher.id },
    { day: 2, slot: 2, course: 'زیست‌شناسی', teacherId: teacher.id },
    { day: 3, slot: 1, course: 'زیست‌شناسی', teacherId: teacher.id },
    { day: 3, slot: 2, course: 'ریاضی', teacherId: mathTeacher.id },
    { day: 4, slot: 1, course: 'شیمی', teacherId: teacher.id },
    { day: 4, slot: 2, course: 'ریاضی', teacherId: mathTeacher.id },
    { day: 5, slot: 1, course: 'زیست‌شناسی', teacherId: teacher.id },
    { day: 5, slot: 2, course: 'ریاضی', teacherId: mathTeacher.id },
  ];

  for (const item of courses) {
    const timeSlot = slotByDayOrder.get(`${item.day}:${item.slot}`);
    if (!timeSlot) continue;
    const existingLesson = await prisma.lesson.findFirst({
      where: {
        classCycleId: classCycle.id,
        timeSlotId: timeSlot.id,
        cycleDay: item.day,
      },
    });
    if (existingLesson) {
      await prisma.lesson.update({
        where: { id: existingLesson.id },
        data: { courseName: item.course, teacherId: item.teacherId },
      });
    } else {
      await prisma.lesson.create({
        data: {
          classCycleId: classCycle.id,
          timeSlotId: timeSlot.id,
          cycleDay: item.day,
          courseName: item.course,
          teacherId: item.teacherId,
          startDate: classCycle.startDate,
          endDate: classCycle.endDate,
        },
      });
    }
  }

  const lesson = await prisma.lesson.findFirst({
    where: { classCycleId: classCycle.id, courseName: 'زیست‌شناسی' },
  });
  if (lesson) {
    await prisma.attendanceRecord.upsert({
      where: {
        studentId_lessonId_date: {
          studentId: students[0].id,
          lessonId: lesson.id,
          date: jalaliDate(1405, 6, 1),
        },
      },
      update: {},
      create: {
        studentId: students[0].id,
        lessonId: lesson.id,
        classCycleId: classCycle.id,
        date: jalaliDate(1405, 6, 1),
        status: AttendanceStatus.ABSENT,
        justification: {
          create: { type: 'SICKNESS', note: 'تب و سرماخوردگی' },
        },
      },
    });
  }

  const holidays = [
    {
      title: 'تعطیلات نوروز',
      type: 'HOLIDAY' as const,
      startDate: jalaliDate(1406, 1, 1),
      endDate: jalaliDate(1406, 1, 13),
      note: 'سیزده روز تعطیلی آغاز سال',
    },
    {
      title: 'تعطیلی به علت سرما',
      type: 'CLOSURE' as const,
      startDate: jalaliDate(1405, 10, 12),
      endDate: jalaliDate(1405, 10, 13),
      note: 'نمونه تعطیلی اضطراری',
    },
  ];
  for (const holiday of holidays) {
    const existing = await prisma.calendarException.findFirst({
      where: { title: holiday.title, startDate: holiday.startDate },
    });
    if (!existing) {
      await prisma.calendarException.create({ data: holiday });
    }
  }

  console.log('Seed completed. admin / Admin@123  |  teacher / Teacher@123');
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
