import { PrismaClient, Role, AttendanceStatus } from '@prisma/client';
import * as bcrypt from 'bcryptjs';
import * as jalaali from 'jalaali-js';

const prisma = new PrismaClient();

function jalaliDate(jy: number, jm: number, jd: number) {
  const g = jalaali.toGregorian(jy, jm, jd);
  return new Date(Date.UTC(g.gy, g.gm - 1, g.gd));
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

  const schoolClass = await prisma.schoolClass.upsert({
    where: {
      name_studyingYearName: { name: 'دوم تجربی', studyingYearName: '1405-1406' },
    },
    update: {},
    create: {
      name: 'دوم تجربی',
      fieldOfStudy: 'علوم تجربی',
      level: 'سال دوم',
      studyingYearName: '1405-1406',
    },
  });

  await prisma.classStudent.createMany({
    data: students.map((s) => ({ classId: schoolClass.id, studentId: s.id })),
    skipDuplicates: true,
  });

  let cycle = await prisma.cycle.findFirst({ where: { name: 'سیکل هفتگی' } });
  if (!cycle) {
    cycle = await prisma.cycle.create({
      data: {
        name: 'سیکل هفتگی',
        dayCount: 7,
        timeSlots: {
          create: [
            { name: 'ساعت اول', order: 1, startTime: '08:00', endTime: '10:00' },
            { name: 'ساعت دوم', order: 2, startTime: '10:30', endTime: '12:30' },
            { name: 'ساعت سوم', order: 3, startTime: '13:30', endTime: '15:30' },
          ],
        },
      },
    });
  }

  const slots = await prisma.timeSlot.findMany({
    where: { cycleId: cycle.id },
    orderBy: { order: 'asc' },
  });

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
    { day: 1, slot: 0, course: 'زیست‌شناسی', teacherId: teacher.id },
    { day: 1, slot: 1, course: 'ریاضی', teacherId: mathTeacher.id },
    { day: 1, slot: 2, course: 'شیمی', teacherId: teacher.id },
    { day: 2, slot: 0, course: 'ریاضی', teacherId: mathTeacher.id },
    { day: 2, slot: 1, course: 'زیست‌شناسی', teacherId: teacher.id },
    { day: 3, slot: 0, course: 'زیست‌شناسی', teacherId: teacher.id },
    { day: 3, slot: 1, course: 'ریاضی', teacherId: mathTeacher.id },
    { day: 4, slot: 0, course: 'شیمی', teacherId: teacher.id },
    { day: 4, slot: 1, course: 'ریاضی', teacherId: mathTeacher.id },
    { day: 5, slot: 0, course: 'زیست‌شناسی', teacherId: teacher.id },
    { day: 6, slot: 0, course: 'ریاضی', teacherId: mathTeacher.id },
    { day: 7, slot: 0, course: 'زیست‌شناسی', teacherId: teacher.id },
  ];

  for (const item of courses) {
    const timeSlot = slots[item.slot];
    if (!timeSlot) continue;
    await prisma.lesson.upsert({
      where: {
        classCycleId_timeSlotId_cycleDay: {
          classCycleId: classCycle.id,
          timeSlotId: timeSlot.id,
          cycleDay: item.day,
        },
      },
      update: { courseName: item.course, teacherId: item.teacherId },
      create: {
        classCycleId: classCycle.id,
        timeSlotId: timeSlot.id,
        cycleDay: item.day,
        courseName: item.course,
        teacherId: item.teacherId,
      },
    });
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
