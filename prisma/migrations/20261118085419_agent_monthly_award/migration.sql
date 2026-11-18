-- AlterTable
ALTER TABLE "Customer" ADD COLUMN "firstSavedAgentId" TEXT;
ALTER TABLE "Customer" ADD COLUMN "firstSavedAt" DATETIME;

-- CreateTable
CREATE TABLE "AgentMonthlyAward" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "agentId" TEXT NOT NULL,
    "period" TEXT NOT NULL,
    "customersCounted" INTEGER NOT NULL,
    "requiredSnapshot" INTEGER NOT NULL,
    "amount" REAL NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "AgentMonthlyAward_agentId_fkey" FOREIGN KEY ("agentId") REFERENCES "Agent" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "MonthlyWinner" (
    "period" TEXT NOT NULL PRIMARY KEY,
    "agentId" TEXT NOT NULL,
    "customersCounted" INTEGER NOT NULL,
    "flyerJpg" BLOB,
    "certificateJpg" BLOB,
    "emailedAt" DATETIME,
    "emailNote" TEXT,
    "generatedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "regeneratedCount" INTEGER NOT NULL DEFAULT 0,
    CONSTRAINT "MonthlyWinner_agentId_fkey" FOREIGN KEY ("agentId") REFERENCES "Agent" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateIndex
CREATE INDEX "AgentMonthlyAward_createdAt_idx" ON "AgentMonthlyAward"("createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "AgentMonthlyAward_agentId_period_key" ON "AgentMonthlyAward"("agentId", "period");

-- CreateIndex
CREATE INDEX "Customer_firstSavedAgentId_firstSavedAt_idx" ON "Customer"("firstSavedAgentId", "firstSavedAt");
