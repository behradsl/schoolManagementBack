CREATE TABLE "FactorEventDate" (
    "factorId" TEXT NOT NULL,
    "date" TEXT NOT NULL,
    CONSTRAINT "FactorEventDate_pkey" PRIMARY KEY ("factorId","date")
);

CREATE TABLE "ManagerEventDate" (
    "factorId" TEXT NOT NULL,
    "date" TEXT NOT NULL,
    CONSTRAINT "ManagerEventDate_pkey" PRIMARY KEY ("factorId","date")
);

INSERT INTO "FactorEventDate" ("factorId", "date")
SELECT "id", "eventDate" FROM "GradeFactor" WHERE "eventDate" IS NOT NULL;

INSERT INTO "ManagerEventDate" ("factorId", "date")
SELECT "id", "eventDate" FROM "ManagerFactor" WHERE "eventDate" IS NOT NULL;

ALTER TABLE "GradeFactor" DROP COLUMN "eventDate";
ALTER TABLE "ManagerFactor" DROP COLUMN "eventDate";

ALTER TABLE "FactorEventDate" ADD CONSTRAINT "FactorEventDate_factorId_fkey" FOREIGN KEY ("factorId") REFERENCES "GradeFactor"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ManagerEventDate" ADD CONSTRAINT "ManagerEventDate_factorId_fkey" FOREIGN KEY ("factorId") REFERENCES "ManagerFactor"("id") ON DELETE CASCADE ON UPDATE CASCADE;
