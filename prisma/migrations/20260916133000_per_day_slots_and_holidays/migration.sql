-- CreateEnum
CREATE TYPE "CalendarExceptionType" AS ENUM ('HOLIDAY', 'CLOSURE');

-- CreateTable
CREATE TABLE "CalendarException" (
    "id" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "type" "CalendarExceptionType" NOT NULL,
    "startDate" TIMESTAMP(3) NOT NULL,
    "endDate" TIMESTAMP(3) NOT NULL,
    "note" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CalendarException_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "CalendarException_startDate_endDate_idx" ON "CalendarException"("startDate", "endDate");

-- AlterTable
ALTER TABLE "TimeSlot" ADD COLUMN "cycleDay" INTEGER NOT NULL DEFAULT 1;

-- Allow the same period order on different cycle days.
DROP INDEX "TimeSlot_cycleId_order_key";

-- Duplicate global slots onto every cycle day and remap lessons.
DO $$
DECLARE
  slot_rec RECORD;
  day_num INTEGER;
  new_id TEXT;
BEGIN
  FOR slot_rec IN
    SELECT ts.*, c."dayCount"
    FROM "TimeSlot" ts
    JOIN "Cycle" c ON c.id = ts."cycleId"
    WHERE ts."cycleDay" = 1
  LOOP
    FOR day_num IN 2..slot_rec."dayCount" LOOP
      new_id := gen_random_uuid()::text;
      INSERT INTO "TimeSlot" (id, "cycleId", "cycleDay", name, "order", "startTime", "endTime")
      VALUES (new_id, slot_rec."cycleId", day_num, slot_rec.name, slot_rec."order", slot_rec."startTime", slot_rec."endTime");

      UPDATE "Lesson"
      SET "timeSlotId" = new_id
      WHERE "timeSlotId" = slot_rec.id
        AND "cycleDay" = day_num;
    END LOOP;
  END LOOP;
END $$;

CREATE UNIQUE INDEX "TimeSlot_cycleId_cycleDay_order_key" ON "TimeSlot"("cycleId", "cycleDay", "order");

CREATE INDEX "TimeSlot_cycleId_cycleDay_idx" ON "TimeSlot"("cycleId", "cycleDay");

ALTER TABLE "TimeSlot" ALTER COLUMN "cycleDay" DROP DEFAULT;
