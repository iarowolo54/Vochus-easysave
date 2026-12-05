-- CreateTable
CREATE TABLE "FundsSnapshot" (
    "day" TEXT NOT NULL PRIMARY KEY,
    "cashTotal" REAL NOT NULL,
    "onlineTotal" REAL NOT NULL,
    "total" REAL NOT NULL,
    "planCount" INTEGER NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- CreateTable
CREATE TABLE "FundsSnapshotAgent" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "day" TEXT NOT NULL,
    "agentId" TEXT NOT NULL,
    "cash" REAL NOT NULL,
    "online" REAL NOT NULL
);

-- CreateIndex
CREATE INDEX "FundsSnapshotAgent_agentId_idx" ON "FundsSnapshotAgent"("agentId");

-- CreateIndex
CREATE UNIQUE INDEX "FundsSnapshotAgent_day_agentId_key" ON "FundsSnapshotAgent"("day", "agentId");

-- CreateIndex
CREATE INDEX "EarlyRedemption_requestedAt_idx" ON "EarlyRedemption"("requestedAt");

-- CreateIndex
CREATE INDEX "EarlyRedemption_decidedAt_idx" ON "EarlyRedemption"("decidedAt");

-- CreateIndex
CREATE INDEX "Transaction_createdAt_idx" ON "Transaction"("createdAt");
