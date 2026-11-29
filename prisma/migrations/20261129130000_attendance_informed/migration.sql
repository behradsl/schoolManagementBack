CREATE TYPE "InformChannel" AS ENUM ('SMS', 'CALL');

ALTER TABLE "AttendanceRecord"
ADD COLUMN "informedAt" TIMESTAMP(3),
ADD COLUMN "informedChannel" "InformChannel",
ADD COLUMN "informedNote" TEXT;
