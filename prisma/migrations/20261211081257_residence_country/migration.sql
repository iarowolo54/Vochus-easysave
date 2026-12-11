-- Where the account holder lives (ISO-3166 alpha-2). Existing rows become Nigeria. Plain ADD COLUMN: no table rebuild.
ALTER TABLE "Customer" ADD COLUMN "country" TEXT NOT NULL DEFAULT 'NG';
ALTER TABLE "Customer" ADD COLUMN "city" TEXT;
ALTER TABLE "Agent" ADD COLUMN "country" TEXT NOT NULL DEFAULT 'NG';
