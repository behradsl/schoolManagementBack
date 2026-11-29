import { BadRequestException, Injectable, OnModuleInit } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { EDUCATION_CATALOG } from './education.catalog';

@Injectable()
export class EducationService implements OnModuleInit {
  private seeded: Promise<void> = Promise.resolve();

  constructor(private prisma: PrismaService) {}

  onModuleInit() {
    this.seeded = this.seedCatalog();
  }

  async catalog() {
    await this.seeded;
    const school = await this.ensureSchool();
    const [stages, branches, gradeOfferings, fieldOfferings] = await Promise.all([
      this.prisma.educationStage.findMany({
        orderBy: { order: 'asc' },
        include: { grades: { orderBy: { order: 'asc' } } },
      }),
      this.prisma.educationBranch.findMany({
        orderBy: { order: 'asc' },
        include: {
          groups: { orderBy: { order: 'asc' }, include: { fields: { orderBy: { order: 'asc' } } } },
          fields: { where: { groupId: null }, orderBy: { order: 'asc' } },
        },
      }),
      this.prisma.schoolGradeOffering.findMany({ where: { schoolId: school.id } }),
      this.prisma.schoolFieldOffering.findMany({ where: { schoolId: school.id } }),
    ]);
    return {
      stages,
      branches,
      gradeIds: gradeOfferings.map((item) => item.gradeId),
      fieldIds: fieldOfferings.map((item) => item.fieldId),
    };
  }

  async options() {
    await this.seeded;
    const school = await this.ensureSchool();
    const [grades, fields] = await Promise.all([
      this.prisma.schoolGradeOffering.findMany({
        where: { schoolId: school.id },
        include: { grade: { include: { stage: true } } },
      }),
      this.prisma.schoolFieldOffering.findMany({
        where: { schoolId: school.id },
        include: { field: { include: { branch: true, group: true } } },
      }),
    ]);
    return {
      grades: grades
        .map((item) => ({
          id: item.grade.id,
          name: item.grade.name,
          stageName: item.grade.stage.name,
          stageOrder: item.grade.stage.order,
          order: item.grade.order,
          needsField: item.grade.needsField,
        }))
        .sort((a, b) => a.stageOrder - b.stageOrder || a.order - b.order)
        .map(({ stageOrder: _stageOrder, order: _order, ...grade }) => grade),
      fields: fields
        .map((item) => ({
          id: item.field.id,
          name: item.field.name,
          branchName: item.field.branch.name,
          groupName: item.field.group?.name ?? null,
          branchOrder: item.field.branch.order,
          groupOrder: item.field.group?.order ?? 0,
          order: item.field.order,
        }))
        .sort((a, b) => a.branchOrder - b.branchOrder || a.groupOrder - b.groupOrder || a.order - b.order)
        .map(({ branchOrder: _branchOrder, groupOrder: _groupOrder, order: _order, ...field }) => field),
    };
  }

  async saveOfferings(gradeIds: string[], fieldIds: string[]) {
    await this.seeded;
    const school = await this.ensureSchool();
    const grades = [...new Set(gradeIds.map((id) => id.trim()).filter(Boolean))];
    const fields = [...new Set(fieldIds.map((id) => id.trim()).filter(Boolean))];
    const gradeRows = await this.prisma.educationGrade.findMany({ where: { id: { in: grades } } });
    if (gradeRows.length !== grades.length) throw new BadRequestException('پایه نامعتبر است');
    const fieldRows = await this.prisma.educationField.findMany({ where: { id: { in: fields } } });
    if (fieldRows.length !== fields.length) throw new BadRequestException('رشته نامعتبر است');
    const needsField = gradeRows.some((grade) => grade.needsField);
    if (needsField && !fields.length) {
      throw new BadRequestException('برای متوسطه دوم حداقل یک رشته انتخاب کنید');
    }
    if (!needsField && fields.length) {
      throw new BadRequestException('تا وقتی پایه دهم، یازدهم یا دوازدهم انتخاب نشده، رشته‌ای ثبت نمی‌شود');
    }
    await this.assertRemovable(school.id, grades, fields);
    await this.prisma.$transaction([
      this.prisma.schoolGradeOffering.deleteMany({ where: { schoolId: school.id } }),
      this.prisma.schoolFieldOffering.deleteMany({ where: { schoolId: school.id } }),
      ...(grades.length
        ? [this.prisma.schoolGradeOffering.createMany({ data: grades.map((gradeId) => ({ schoolId: school.id, gradeId })) })]
        : []),
      ...(fields.length
        ? [this.prisma.schoolFieldOffering.createMany({ data: fields.map((fieldId) => ({ schoolId: school.id, fieldId })) })]
        : []),
    ]);
    return this.catalog();
  }

  async placementFor(gradeId?: string, fieldId?: string) {
    await this.seeded;
    const gradeKey = gradeId?.trim();
    const fieldKey = fieldId?.trim() || null;
    if (!gradeKey) throw new BadRequestException('پایه را انتخاب کنید');
    const school = await this.ensureSchool();
    const offeredGrade = await this.prisma.schoolGradeOffering.findUnique({
      where: { schoolId_gradeId: { schoolId: school.id, gradeId: gradeKey } },
      include: { grade: { include: { stage: true } } },
    });
    if (!offeredGrade) throw new BadRequestException('این پایه جزو پایه‌های مدرسه نیست');
    const grade = offeredGrade.grade;
    if (grade.needsField && !fieldKey) throw new BadRequestException('برای این پایه باید رشته انتخاب شود');
    if (!grade.needsField && fieldKey) throw new BadRequestException('برای این پایه رشته‌ای انتخاب نمی‌شود');
    let fieldName = 'عمومی';
    if (fieldKey) {
      const offeredField = await this.prisma.schoolFieldOffering.findUnique({
        where: { schoolId_fieldId: { schoolId: school.id, fieldId: fieldKey } },
        include: { field: { include: { branch: true } } },
      });
      if (!offeredField) throw new BadRequestException('این رشته جزو رشته‌های مدرسه نیست');
      fieldName = `${offeredField.field.branch.name}، ${offeredField.field.name}`;
    }
    return {
      gradeId: grade.id,
      fieldId: fieldKey,
      level: `${grade.stage.name}، ${grade.name}`,
      fieldOfStudy: fieldName,
    };
  }

  private async assertRemovable(schoolId: string, grades: string[], fields: string[]) {
    const [currentGrades, currentFields] = await Promise.all([
      this.prisma.schoolGradeOffering.findMany({ where: { schoolId }, include: { grade: true } }),
      this.prisma.schoolFieldOffering.findMany({ where: { schoolId }, include: { field: true } }),
    ]);
    for (const current of currentGrades) {
      if (grades.includes(current.gradeId)) continue;
      const [students, classes] = await Promise.all([
        this.prisma.student.count({ where: { gradeId: current.gradeId } }),
        this.prisma.schoolClass.count({ where: { gradeId: current.gradeId } }),
      ]);
      if (students + classes > 0) {
        throw new BadRequestException(`پایه «${current.grade.name}» برای دانش‌آموز یا کلاس ثبت شده و قابل برداشتن نیست`);
      }
    }
    for (const current of currentFields) {
      if (fields.includes(current.fieldId)) continue;
      const [students, classes] = await Promise.all([
        this.prisma.student.count({ where: { fieldId: current.fieldId } }),
        this.prisma.schoolClass.count({ where: { fieldId: current.fieldId } }),
      ]);
      if (students + classes > 0) {
        throw new BadRequestException(`رشته «${current.field.name}» برای دانش‌آموز یا کلاس ثبت شده و قابل برداشتن نیست`);
      }
    }
  }

  private async ensureSchool() {
    const existing = await this.prisma.school.findFirst({ orderBy: { createdAt: 'asc' } });
    if (existing) return existing;
    return this.prisma.school.create({ data: { name: 'مدرسه نمونه', address: null } });
  }

  private async seedCatalog() {
    for (const stage of EDUCATION_CATALOG.stages) {
      await this.prisma.educationStage.upsert({
        where: { id: stage.id },
        update: { name: stage.name, order: stage.order },
        create: { id: stage.id, name: stage.name, order: stage.order },
      });
      for (const grade of stage.grades) {
        await this.prisma.educationGrade.upsert({
          where: { id: grade.id },
          update: { stageId: stage.id, name: grade.name, order: grade.order, needsField: grade.needsField },
          create: { id: grade.id, stageId: stage.id, name: grade.name, order: grade.order, needsField: grade.needsField },
        });
      }
    }
    for (const branch of EDUCATION_CATALOG.branches) {
      await this.prisma.educationBranch.upsert({
        where: { id: branch.id },
        update: { name: branch.name, order: branch.order, note: branch.note ?? null },
        create: { id: branch.id, name: branch.name, order: branch.order, note: branch.note ?? null },
      });
      for (const group of branch.groups) {
        await this.prisma.educationFieldGroup.upsert({
          where: { id: group.id },
          update: { branchId: branch.id, name: group.name, order: group.order },
          create: { id: group.id, branchId: branch.id, name: group.name, order: group.order },
        });
        for (const field of group.fields) {
          await this.upsertField(field, branch.id, group.id);
        }
      }
      for (const field of branch.fields) {
        await this.upsertField(field, branch.id, null);
      }
    }
  }

  private upsertField(field: { id: string; name: string; order: number }, branchId: string, groupId: string | null) {
    return this.prisma.educationField.upsert({
      where: { id: field.id },
      update: { branchId, groupId, name: field.name, order: field.order },
      create: { id: field.id, branchId, groupId, name: field.name, order: field.order },
    });
  }
}
