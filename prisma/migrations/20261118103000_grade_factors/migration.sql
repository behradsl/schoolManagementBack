-- CreateEnum
CREATE TYPE "FactorPeriod" AS ENUM ('DAILY', 'MONTHLY');

-- CreateEnum
CREATE TYPE "FactorKind" AS ENUM ('INPUT', 'CALCULATED');

-- CreateEnum
CREATE TYPE "FactorOperation" AS ENUM ('SUM', 'SUBTRACT', 'MULTIPLY', 'DIVIDE', 'AVERAGE', 'SCALE');

-- CreateTable
CREATE TABLE "GradeFactor" (
    "id" TEXT NOT NULL,
    "classId" TEXT NOT NULL,
    "courseName" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "period" "FactorPeriod" NOT NULL,
    "kind" "FactorKind" NOT NULL,
    "minGrade" DECIMAL(6,2) NOT NULL,
    "maxGrade" DECIMAL(6,2) NOT NULL,
    "operation" "FactorOperation",
    "scaleToMax" DECIMAL(6,2),
    "definedBy" "Role" NOT NULL,
    "isDefault" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "GradeFactor_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "GradeFactorSource" (
    "factorId" TEXT NOT NULL,
    "sourceId" TEXT NOT NULL,
    "position" INTEGER NOT NULL,

    CONSTRAINT "GradeFactorSource_pkey" PRIMARY KEY ("factorId","sourceId")
);

-- CreateTable
CREATE TABLE "GradeEntry" (
    "id" TEXT NOT NULL,
    "factorId" TEXT NOT NULL,
    "studentId" TEXT NOT NULL,
    "periodKey" TEXT NOT NULL,
    "value" DECIMAL(8,2) NOT NULL,
    "calculated" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "GradeEntry_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FactorMonthClose" (
    "month" TEXT NOT NULL,
    "closedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "FactorMonthClose_pkey" PRIMARY KEY ("month")
);

-- CreateIndex
CREATE UNIQUE INDEX "GradeFactor_classId_courseName_name_key" ON "GradeFactor"("classId", "courseName", "name");

-- CreateIndex
CREATE INDEX "GradeFactor_classId_courseName_idx" ON "GradeFactor"("classId", "courseName");

-- CreateIndex
CREATE UNIQUE INDEX "GradeFactorSource_factorId_position_key" ON "GradeFactorSource"("factorId", "position");

-- CreateIndex
CREATE UNIQUE INDEX "GradeEntry_factorId_studentId_periodKey_key" ON "GradeEntry"("factorId", "studentId", "periodKey");

-- CreateIndex
CREATE INDEX "GradeEntry_factorId_periodKey_idx" ON "GradeEntry"("factorId", "periodKey");

-- AddForeignKey
ALTER TABLE "GradeFactor" ADD CONSTRAINT "GradeFactor_classId_fkey" FOREIGN KEY ("classId") REFERENCES "SchoolClass"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GradeFactorSource" ADD CONSTRAINT "GradeFactorSource_factorId_fkey" FOREIGN KEY ("factorId") REFERENCES "GradeFactor"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GradeFactorSource" ADD CONSTRAINT "GradeFactorSource_sourceId_fkey" FOREIGN KEY ("sourceId") REFERENCES "GradeFactor"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GradeEntry" ADD CONSTRAINT "GradeEntry_factorId_fkey" FOREIGN KEY ("factorId") REFERENCES "GradeFactor"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GradeEntry" ADD CONSTRAINT "GradeEntry_studentId_fkey" FOREIGN KEY ("studentId") REFERENCES "Student"("id") ON DELETE CASCADE ON UPDATE CASCADE;
