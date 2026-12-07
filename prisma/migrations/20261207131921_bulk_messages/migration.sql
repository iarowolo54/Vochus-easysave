-- CreateTable
CREATE TABLE "BulkMessage" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "status" TEXT NOT NULL DEFAULT 'Scheduled',
    "filters" TEXT NOT NULL,
    "channelMode" TEXT NOT NULL,
    "smsText" TEXT,
    "emailSubject" TEXT,
    "emailBody" TEXT,
    "scheduledAt" DATETIME NOT NULL,
    "startedAt" DATETIME,
    "finishedAt" DATETIME,
    "notSentReason" TEXT,
    "estPeople" INTEGER NOT NULL,
    "estSmsPages" INTEGER NOT NULL,
    "estCost" REAL NOT NULL,
    "sentCount" INTEGER NOT NULL DEFAULT 0,
    "failedCount" INTEGER NOT NULL DEFAULT 0,
    "smsPagesSent" INTEGER NOT NULL DEFAULT 0,
    "idemKey" TEXT NOT NULL,
    "createdById" TEXT,
    "createdByName" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);

-- CreateTable
CREATE TABLE "BulkMessageRecipient" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "bulkMessageId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "personId" TEXT NOT NULL,
    "displayId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "channel" TEXT NOT NULL,
    "to" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "pages" INTEGER NOT NULL DEFAULT 0,
    "status" TEXT NOT NULL DEFAULT 'Waiting',
    "error" TEXT,
    "claimedAt" DATETIME,
    "sentAt" DATETIME,
    CONSTRAINT "BulkMessageRecipient_bulkMessageId_fkey" FOREIGN KEY ("bulkMessageId") REFERENCES "BulkMessage" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateIndex
CREATE UNIQUE INDEX "BulkMessage_idemKey_key" ON "BulkMessage"("idemKey");

-- CreateIndex
CREATE INDEX "BulkMessage_status_scheduledAt_idx" ON "BulkMessage"("status", "scheduledAt");

-- CreateIndex
CREATE INDEX "BulkMessageRecipient_bulkMessageId_status_idx" ON "BulkMessageRecipient"("bulkMessageId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "BulkMessageRecipient_bulkMessageId_channel_to_key" ON "BulkMessageRecipient"("bulkMessageId", "channel", "to");
