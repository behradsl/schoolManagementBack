CREATE TABLE "SmsTemplate" (
    "id" TEXT NOT NULL,
    "code" TEXT,
    "name" TEXT NOT NULL,
    "rootModel" TEXT NOT NULL,
    "phonePath" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "system" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SmsTemplate_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "SmsTemplate_code_key" ON "SmsTemplate"("code");

CREATE TABLE "SmsBatch" (
    "id" TEXT NOT NULL,
    "templateId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SmsBatch_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "SmsBatch_templateId_idx" ON "SmsBatch"("templateId");

CREATE TABLE "SmsMessage" (
    "id" TEXT NOT NULL,
    "batchId" TEXT NOT NULL,
    "recordModel" TEXT,
    "recordId" TEXT,
    "phone" TEXT NOT NULL,
    "text" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "recId" TEXT,
    "error" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SmsMessage_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "SmsMessage_batchId_idx" ON "SmsMessage"("batchId");

ALTER TABLE "SmsBatch" ADD CONSTRAINT "SmsBatch_templateId_fkey" FOREIGN KEY ("templateId") REFERENCES "SmsTemplate"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "SmsMessage" ADD CONSTRAINT "SmsMessage_batchId_fkey" FOREIGN KEY ("batchId") REFERENCES "SmsBatch"("id") ON DELETE CASCADE ON UPDATE CASCADE;
