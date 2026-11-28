ALTER TABLE "GradeFactor" ADD COLUMN "managerFactorId" TEXT;
ALTER TABLE "GradeFactor" ADD COLUMN "teacherCalculated" BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE "ManagerFactor" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "period" "FactorPeriod" NOT NULL,
    "kind" "FactorKind" NOT NULL,
    "minGrade" DECIMAL(6,2) NOT NULL,
    "maxGrade" DECIMAL(6,2) NOT NULL,
    "operation" "FactorOperation",
    "scaleToMax" DECIMAL(6,2),
    "isDefault" BOOLEAN NOT NULL DEFAULT false,
    "classId" TEXT,
    "courseName" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "ManagerFactor_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "ManagerFactorSource" (
    "factorId" TEXT NOT NULL,
    "sourceId" TEXT NOT NULL,
    "position" INTEGER NOT NULL,
    CONSTRAINT "ManagerFactorSource_pkey" PRIMARY KEY ("factorId","sourceId")
);

CREATE TABLE "ManagerFactorOverride" (
    "id" TEXT NOT NULL,
    "managerFactorId" TEXT NOT NULL,
    "classId" TEXT,
    "courseName" TEXT,
    "kind" "FactorKind" NOT NULL,
    "operation" "FactorOperation",
    "scaleToMax" DECIMAL(6,2),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "ManagerFactorOverride_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "ManagerOverrideSource" (
    "overrideId" TEXT NOT NULL,
    "sourceId" TEXT NOT NULL,
    "position" INTEGER NOT NULL,
    CONSTRAINT "ManagerOverrideSource_pkey" PRIMARY KEY ("overrideId","sourceId")
);

CREATE UNIQUE INDEX "ManagerFactor_name_key" ON "ManagerFactor"("name");
CREATE INDEX "ManagerFactor_classId_courseName_idx" ON "ManagerFactor"("classId", "courseName");
CREATE UNIQUE INDEX "ManagerFactorSource_factorId_position_key" ON "ManagerFactorSource"("factorId", "position");
CREATE INDEX "ManagerFactorOverride_managerFactorId_idx" ON "ManagerFactorOverride"("managerFactorId");
CREATE UNIQUE INDEX "ManagerFactorOverride_scope_key" ON "ManagerFactorOverride"("managerFactorId", COALESCE("classId", ''), COALESCE("courseName", ''));
CREATE UNIQUE INDEX "ManagerOverrideSource_overrideId_position_key" ON "ManagerOverrideSource"("overrideId", "position");
CREATE INDEX "GradeFactor_managerFactorId_idx" ON "GradeFactor"("managerFactorId");

ALTER TABLE "ManagerFactor" ADD CONSTRAINT "ManagerFactor_classId_fkey" FOREIGN KEY ("classId") REFERENCES "SchoolClass"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ManagerFactorSource" ADD CONSTRAINT "ManagerFactorSource_factorId_fkey" FOREIGN KEY ("factorId") REFERENCES "ManagerFactor"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ManagerFactorSource" ADD CONSTRAINT "ManagerFactorSource_sourceId_fkey" FOREIGN KEY ("sourceId") REFERENCES "ManagerFactor"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ManagerFactorOverride" ADD CONSTRAINT "ManagerFactorOverride_managerFactorId_fkey" FOREIGN KEY ("managerFactorId") REFERENCES "ManagerFactor"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ManagerFactorOverride" ADD CONSTRAINT "ManagerFactorOverride_classId_fkey" FOREIGN KEY ("classId") REFERENCES "SchoolClass"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ManagerOverrideSource" ADD CONSTRAINT "ManagerOverrideSource_overrideId_fkey" FOREIGN KEY ("overrideId") REFERENCES "ManagerFactorOverride"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ManagerOverrideSource" ADD CONSTRAINT "ManagerOverrideSource_sourceId_fkey" FOREIGN KEY ("sourceId") REFERENCES "ManagerFactor"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "GradeFactor" ADD CONSTRAINT "GradeFactor_managerFactorId_fkey" FOREIGN KEY ("managerFactorId") REFERENCES "ManagerFactor"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

INSERT INTO "ManagerFactor" ("id", "name", "description", "period", "kind", "minGrade", "maxGrade", "isDefault", "updatedAt")
SELECT '00000000-0000-4000-8000-000000000001', 'نمره ی ماهانه', 'عامل عمومی مدیر برای نمره ماهانه هر درس. دبیر مقدار را وارد می‌کند، مگر اینکه مدیر یا دبیر برای آن فرمول بگذارد.', 'MONTHLY', 'INPUT', 0, 20, true, CURRENT_TIMESTAMP
WHERE NOT EXISTS (SELECT 1 FROM "ManagerFactor" WHERE "name" = 'نمره ی ماهانه');

UPDATE "GradeFactor" AS grade
SET "managerFactorId" = factor."id",
    "definedBy" = 'ADMIN',
    "isDefault" = true,
    "teacherCalculated" = (grade."kind" = 'CALCULATED')
FROM "ManagerFactor" AS factor
WHERE factor."name" = 'نمره ی ماهانه'
  AND (grade."isDefault" = true OR grade."name" = 'نمره ی ماهانه');
