-- Each class session can have several course/teacher windows inside the class-cycle dates.
ALTER TABLE "Lesson" ADD COLUMN "startDate" TIMESTAMP(3),
ADD COLUMN "endDate" TIMESTAMP(3);

UPDATE "Lesson" AS l
SET "startDate" = c."startDate",
    "endDate" = c."endDate"
FROM "ClassCycle" AS c
WHERE l."classCycleId" = c.id;

ALTER TABLE "Lesson" ALTER COLUMN "startDate" SET NOT NULL,
ALTER COLUMN "endDate" SET NOT NULL;

DROP INDEX "Lesson_classCycleId_timeSlotId_cycleDay_key";

CREATE INDEX "Lesson_classCycleId_timeSlotId_cycleDay_idx" ON "Lesson"("classCycleId", "timeSlotId", "cycleDay");
CREATE INDEX "Lesson_startDate_endDate_idx" ON "Lesson"("startDate", "endDate");
