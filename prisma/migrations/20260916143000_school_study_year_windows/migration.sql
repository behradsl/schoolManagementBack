-- CreateTable
CREATE TABLE "School" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "address" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "School_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "StudyYear" (
    "id" TEXT NOT NULL,
    "schoolId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "startDate" TIMESTAMP(3) NOT NULL,
    "endDate" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "StudyYear_pkey" PRIMARY KEY ("id")
);

INSERT INTO "School" ("id", "name", "address", "createdAt", "updatedAt")
VALUES (gen_random_uuid()::text, 'مدرسه نمونه', NULL, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP);

INSERT INTO "StudyYear" ("id", "schoolId", "name", "startDate", "endDate", "createdAt", "updatedAt")
SELECT
    gen_random_uuid()::text,
    (SELECT "id" FROM "School" LIMIT 1),
    sc."studyingYearName",
    COALESCE(MIN(cc."startDate"), TIMESTAMP '2026-09-23'),
    COALESCE(MAX(cc."endDate"), TIMESTAMP '2027-06-21'),
    CURRENT_TIMESTAMP,
    CURRENT_TIMESTAMP
FROM "SchoolClass" sc
LEFT JOIN "ClassCycle" cc ON cc."classId" = sc.id
GROUP BY sc."studyingYearName";

ALTER TABLE "SchoolClass" ADD COLUMN "schoolId" TEXT;
ALTER TABLE "SchoolClass" ADD COLUMN "studyYearId" TEXT;

UPDATE "SchoolClass" sc
SET
    "schoolId" = (SELECT "id" FROM "School" LIMIT 1),
    "studyYearId" = sy.id
FROM "StudyYear" sy
WHERE sy.name = sc."studyingYearName";

ALTER TABLE "SchoolClass" ALTER COLUMN "schoolId" SET NOT NULL;
ALTER TABLE "SchoolClass" ALTER COLUMN "studyYearId" SET NOT NULL;

DROP INDEX IF EXISTS "SchoolClass_name_studyingYearName_key";
ALTER TABLE "SchoolClass" DROP COLUMN "studyingYearName";

CREATE UNIQUE INDEX "StudyYear_schoolId_name_key" ON "StudyYear"("schoolId", "name");
CREATE INDEX "StudyYear_startDate_endDate_idx" ON "StudyYear"("startDate", "endDate");
CREATE UNIQUE INDEX "SchoolClass_studyYearId_name_key" ON "SchoolClass"("studyYearId", "name");

ALTER TABLE "StudyYear" ADD CONSTRAINT "StudyYear_schoolId_fkey" FOREIGN KEY ("schoolId") REFERENCES "School"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "SchoolClass" ADD CONSTRAINT "SchoolClass_schoolId_fkey" FOREIGN KEY ("schoolId") REFERENCES "School"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "SchoolClass" ADD CONSTRAINT "SchoolClass_studyYearId_fkey" FOREIGN KEY ("studyYearId") REFERENCES "StudyYear"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "ClassStudent" ADD COLUMN "startDate" TIMESTAMP(3);
ALTER TABLE "ClassStudent" ADD COLUMN "endDate" TIMESTAMP(3);

UPDATE "ClassStudent" cs
SET "startDate" = sy."startDate",
    "endDate" = sy."endDate"
FROM "SchoolClass" c
JOIN "StudyYear" sy ON sy.id = c."studyYearId"
WHERE cs."classId" = c.id;

ALTER TABLE "ClassStudent" ALTER COLUMN "startDate" SET NOT NULL;
ALTER TABLE "ClassStudent" ALTER COLUMN "endDate" SET NOT NULL;

CREATE INDEX "ClassStudent_studentId_startDate_endDate_idx" ON "ClassStudent"("studentId", "startDate", "endDate");
CREATE INDEX "ClassCycle_classId_startDate_endDate_idx" ON "ClassCycle"("classId", "startDate", "endDate");

CREATE EXTENSION IF NOT EXISTS btree_gist;

ALTER TABLE "ClassStudent"
    ADD CONSTRAINT "ClassStudent_student_date_excl"
    EXCLUDE USING gist (
        "studentId" WITH =,
        daterange(("startDate")::date, ("endDate")::date, '[]') WITH &&
    );

ALTER TABLE "ClassCycle"
    ADD CONSTRAINT "ClassCycle_class_date_excl"
    EXCLUDE USING gist (
        "classId" WITH =,
        daterange(("startDate")::date, ("endDate")::date, '[]') WITH &&
    );
