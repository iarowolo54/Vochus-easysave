-- The office asks an agent for a new photo of themselves; the agent's photo changes only once approved.
-- CreateTable
CREATE TABLE "AgentPhotoRequest" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "agentId" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'Requested',
    "reason" TEXT NOT NULL,
    "photoUrl" TEXT,
    "rejectReason" TEXT,
    "openAgentId" TEXT,
    "askedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "askedBy" TEXT NOT NULL,
    "askedById" TEXT,
    "submittedAt" DATETIME,
    "decidedAt" DATETIME,
    "decidedBy" TEXT,
    "decidedById" TEXT,
    CONSTRAINT "AgentPhotoRequest_agentId_fkey" FOREIGN KEY ("agentId") REFERENCES "Agent" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateIndex
CREATE UNIQUE INDEX "AgentPhotoRequest_openAgentId_key" ON "AgentPhotoRequest"("openAgentId");

-- CreateIndex
CREATE INDEX "AgentPhotoRequest_agentId_askedAt_idx" ON "AgentPhotoRequest"("agentId", "askedAt");

-- CreateIndex
CREATE INDEX "AgentPhotoRequest_status_idx" ON "AgentPhotoRequest"("status");

