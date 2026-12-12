-- CreateTable
CREATE TABLE "SpinSlice" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "position" INTEGER NOT NULL,
    "label" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "amount" REAL NOT NULL DEFAULT 0,
    "chance" INTEGER NOT NULL,
    "color" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);

-- CreateTable
CREATE TABLE "SpinPlay" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "token" TEXT NOT NULL,
    "sliceId" TEXT,
    "label" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "amount" REAL NOT NULL DEFAULT 0,
    "status" TEXT NOT NULL,
    "spinsUsed" INTEGER NOT NULL DEFAULT 1,
    "email" TEXT,
    "heldAt" DATETIME,
    "heldUntil" DATETIME,
    "customerId" TEXT,
    "claimedAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);

-- CreateIndex
CREATE UNIQUE INDEX "SpinPlay_token_key" ON "SpinPlay"("token");

-- CreateIndex
CREATE UNIQUE INDEX "SpinPlay_customerId_key" ON "SpinPlay"("customerId");

-- CreateIndex
CREATE INDEX "SpinPlay_status_heldUntil_idx" ON "SpinPlay"("status", "heldUntil");

-- CreateIndex
CREATE INDEX "SpinPlay_email_idx" ON "SpinPlay"("email");

-- CreateIndex
CREATE INDEX "SpinPlay_createdAt_idx" ON "SpinPlay"("createdAt");
