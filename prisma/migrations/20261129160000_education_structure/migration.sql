-- AlterTable
ALTER TABLE "SchoolClass" ADD COLUMN     "fieldId" TEXT,
ADD COLUMN     "gradeId" TEXT;

-- AlterTable
ALTER TABLE "Student" ADD COLUMN     "fieldId" TEXT,
ADD COLUMN     "gradeId" TEXT;

-- CreateTable
CREATE TABLE "EducationStage" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "order" INTEGER NOT NULL,

    CONSTRAINT "EducationStage_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "EducationGrade" (
    "id" TEXT NOT NULL,
    "stageId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "order" INTEGER NOT NULL,
    "needsField" BOOLEAN NOT NULL,

    CONSTRAINT "EducationGrade_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "EducationBranch" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "order" INTEGER NOT NULL,
    "note" TEXT,

    CONSTRAINT "EducationBranch_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "EducationFieldGroup" (
    "id" TEXT NOT NULL,
    "branchId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "order" INTEGER NOT NULL,

    CONSTRAINT "EducationFieldGroup_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "EducationField" (
    "id" TEXT NOT NULL,
    "branchId" TEXT NOT NULL,
    "groupId" TEXT,
    "name" TEXT NOT NULL,
    "order" INTEGER NOT NULL,

    CONSTRAINT "EducationField_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SchoolGradeOffering" (
    "schoolId" TEXT NOT NULL,
    "gradeId" TEXT NOT NULL,

    CONSTRAINT "SchoolGradeOffering_pkey" PRIMARY KEY ("schoolId","gradeId")
);

-- CreateTable
CREATE TABLE "SchoolFieldOffering" (
    "schoolId" TEXT NOT NULL,
    "fieldId" TEXT NOT NULL,

    CONSTRAINT "SchoolFieldOffering_pkey" PRIMARY KEY ("schoolId","fieldId")
);

-- CreateIndex
CREATE UNIQUE INDEX "EducationGrade_stageId_order_key" ON "EducationGrade"("stageId", "order");

-- CreateIndex
CREATE UNIQUE INDEX "EducationFieldGroup_branchId_order_key" ON "EducationFieldGroup"("branchId", "order");

-- CreateIndex
CREATE INDEX "EducationField_branchId_order_idx" ON "EducationField"("branchId", "order");

-- CreateIndex
CREATE INDEX "SchoolClass_gradeId_idx" ON "SchoolClass"("gradeId");

-- CreateIndex
CREATE INDEX "SchoolClass_fieldId_idx" ON "SchoolClass"("fieldId");

-- CreateIndex
CREATE INDEX "Student_gradeId_idx" ON "Student"("gradeId");

-- CreateIndex
CREATE INDEX "Student_fieldId_idx" ON "Student"("fieldId");

-- AddForeignKey
ALTER TABLE "Student" ADD CONSTRAINT "Student_gradeId_fkey" FOREIGN KEY ("gradeId") REFERENCES "EducationGrade"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Student" ADD CONSTRAINT "Student_fieldId_fkey" FOREIGN KEY ("fieldId") REFERENCES "EducationField"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SchoolClass" ADD CONSTRAINT "SchoolClass_gradeId_fkey" FOREIGN KEY ("gradeId") REFERENCES "EducationGrade"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SchoolClass" ADD CONSTRAINT "SchoolClass_fieldId_fkey" FOREIGN KEY ("fieldId") REFERENCES "EducationField"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EducationGrade" ADD CONSTRAINT "EducationGrade_stageId_fkey" FOREIGN KEY ("stageId") REFERENCES "EducationStage"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EducationFieldGroup" ADD CONSTRAINT "EducationFieldGroup_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "EducationBranch"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EducationField" ADD CONSTRAINT "EducationField_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "EducationBranch"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EducationField" ADD CONSTRAINT "EducationField_groupId_fkey" FOREIGN KEY ("groupId") REFERENCES "EducationFieldGroup"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SchoolGradeOffering" ADD CONSTRAINT "SchoolGradeOffering_schoolId_fkey" FOREIGN KEY ("schoolId") REFERENCES "School"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SchoolGradeOffering" ADD CONSTRAINT "SchoolGradeOffering_gradeId_fkey" FOREIGN KEY ("gradeId") REFERENCES "EducationGrade"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SchoolFieldOffering" ADD CONSTRAINT "SchoolFieldOffering_schoolId_fkey" FOREIGN KEY ("schoolId") REFERENCES "School"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SchoolFieldOffering" ADD CONSTRAINT "SchoolFieldOffering_fieldId_fkey" FOREIGN KEY ("fieldId") REFERENCES "EducationField"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

