-- Where the customer lives, for an upgrade request (abroad: town or city instead of state + LGA).
ALTER TABLE "AgentUpgradeRequest" ADD COLUMN "country" TEXT NOT NULL DEFAULT 'NG';
ALTER TABLE "AgentUpgradeRequest" ADD COLUMN "city" TEXT;
