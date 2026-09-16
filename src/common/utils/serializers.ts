import { Student, Teacher, SchoolClass } from '@prisma/client';
import { formatJalali } from './jalali';

export function serializeStudent(student: Student) {
  return {
    ...student,
    birthDate: formatJalali(student.birthDate),
  };
}

export function serializeTeacher(teacher: Teacher) {
  return teacher;
}

export function serializeClass(schoolClass: SchoolClass) {
  return schoolClass;
}

export const STUDENT_FIELD_ALIASES = {
  firstName: ['نام'],
  lastName: ['نام خانوادگی', 'نام خوانوادگی'],
  studentNumber: ['شماره دانش‌آموزی', 'شماره دانش آموزی'],
  phoneNumber: ['شماره تماس', 'تلفن'],
  nationalCode: ['کد ملی'],
  birthDate: ['تاریخ تولد'],
  fatherFirstName: ['نام پدر'],
  fatherLastName: ['نام خانوادگی پدر'],
  fatherPhoneNumber: ['شماره تماس پدر', 'تلفن پدر'],
  motherFirstName: ['نام مادر'],
  motherLastName: ['نام خانوادگی مادر'],
  motherPhoneNumber: ['شماره تماس مادر', 'تلفن مادر'],
  address: ['آدرس', 'آدرس محل زندگی'],
  guardianName: ['نام کفیل'],
  guardianLastName: ['نام خانوادگی کفیل'],
  guardianRelation: ['نسبت کفیل', 'نسبت'],
  guardianPhone: ['شماره تماس کفیل', 'تلفن کفیل'],
  guardianAddress: ['آدرس کفیل'],
};

export const TEACHER_FIELD_ALIASES = {
  firstName: ['نام'],
  lastName: ['نام خانوادگی', 'نام خوانوادگی'],
  phoneNumber: ['شماره تماس', 'تلفن'],
  personnelNumber: ['کد پرسنلی'],
  teachingField: ['رشته تدریس', 'رشته'],
};
