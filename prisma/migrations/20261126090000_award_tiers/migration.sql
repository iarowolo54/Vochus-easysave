-- Bonus levels: one AgentMonthlyAward row per level reached per agent per month. Existing rows become level 1.
DROP INDEX "AgentMonthlyAward_agentId_period_key";
ALTER TABLE "AgentMonthlyAward" ADD COLUMN "tier" INTEGER NOT NULL DEFAULT 1;
CREATE UNIQUE INDEX "AgentMonthlyAward_agentId_period_tier_key" ON "AgentMonthlyAward"("agentId", "period", "tier");
