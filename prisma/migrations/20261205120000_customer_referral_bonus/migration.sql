-- AlterTable
ALTER TABLE "Customer" ADD COLUMN "referralCode" TEXT;

-- AlterTable
ALTER TABLE "CustomerInvite" ADD COLUMN "email" TEXT;
ALTER TABLE "CustomerInvite" ADD COLUMN "firstName" TEXT;
ALTER TABLE "CustomerInvite" ADD COLUMN "lastName" TEXT;
ALTER TABLE "CustomerInvite" ADD COLUMN "phone" TEXT;
ALTER TABLE "CustomerInvite" ADD COLUMN "referrerId" TEXT;

-- AlterTable
ALTER TABLE "CustomerRequest" ADD COLUMN "referrerId" TEXT;

-- CreateTable
CREATE TABLE "ReferralBonus" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "referrerId" TEXT NOT NULL,
    "referredId" TEXT NOT NULL,
    "amount" REAL NOT NULL,
    "referrerType" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ReferralBonus_referrerId_fkey" FOREIGN KEY ("referrerId") REFERENCES "Customer" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "ReferralBonus_referredId_fkey" FOREIGN KEY ("referredId") REFERENCES "Customer" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "CustomerWalletEntry" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "customerId" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "amount" REAL NOT NULL,
    "balanceAfter" REAL NOT NULL,
    "ref" TEXT NOT NULL,
    "planId" TEXT,
    "agentId" TEXT,
    "withdrawalId" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "CustomerWalletEntry_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "BonusWithdrawal" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "ref" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "amount" REAL NOT NULL,
    "bankCode" TEXT NOT NULL,
    "bankName" TEXT NOT NULL,
    "accountNumber" TEXT NOT NULL,
    "accountName" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'Pending',
    "adminNote" TEXT,
    "requestedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "decidedAt" DATETIME,
    "decidedBy" TEXT,
    CONSTRAINT "BonusWithdrawal_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateIndex
CREATE UNIQUE INDEX "ReferralBonus_referredId_key" ON "ReferralBonus"("referredId");

-- CreateIndex
CREATE INDEX "ReferralBonus_referrerId_idx" ON "ReferralBonus"("referrerId");

-- CreateIndex
CREATE UNIQUE INDEX "CustomerWalletEntry_ref_key" ON "CustomerWalletEntry"("ref");

-- CreateIndex
CREATE INDEX "CustomerWalletEntry_customerId_createdAt_idx" ON "CustomerWalletEntry"("customerId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "BonusWithdrawal_ref_key" ON "BonusWithdrawal"("ref");

-- CreateIndex
CREATE INDEX "BonusWithdrawal_status_idx" ON "BonusWithdrawal"("status");

-- CreateIndex
CREATE UNIQUE INDEX "Customer_referralCode_key" ON "Customer"("referralCode");

