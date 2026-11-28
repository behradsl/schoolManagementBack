ALTER TABLE "ManagerFactor" ADD COLUMN "overall" BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE "ManagerFactorGrade" (
    "id" TEXT NOT NULL,
    "factorId" TEXT NOT NULL,
    "studentId" TEXT NOT NULL,
    "periodKey" TEXT NOT NULL,
    "value" DECIMAL(8,2) NOT NULL,

    CONSTRAINT "ManagerFactorGrade_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "ManagerFactorGrade_factorId_studentId_periodKey_key" ON "ManagerFactorGrade"("factorId", "studentId", "periodKey");
CREATE INDEX "ManagerFactorGrade_studentId_periodKey_idx" ON "ManagerFactorGrade"("studentId", "periodKey");

ALTER TABLE "ManagerFactorGrade" ADD CONSTRAINT "ManagerFactorGrade_factorId_fkey" FOREIGN KEY ("factorId") REFERENCES "ManagerFactor"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ManagerFactorGrade" ADD CONSTRAINT "ManagerFactorGrade_studentId_fkey" FOREIGN KEY ("studentId") REFERENCES "Student"("id") ON DELETE CASCADE ON UPDATE CASCADE;
