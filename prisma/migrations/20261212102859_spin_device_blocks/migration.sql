-- CreateTable
CREATE TABLE "SpinBlock" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "kind" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "details" TEXT NOT NULL,
    "playId" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "liftedAt" DATETIME,
    "liftedBy" TEXT
);

-- RedefineTables
PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;
CREATE TABLE "new_SpinPlay" (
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
    "localKey" TEXT,
    "fpKey" TEXT,
    "refusals" INTEGER NOT NULL DEFAULT 0,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);
INSERT INTO "new_SpinPlay" ("amount", "claimedAt", "createdAt", "customerId", "email", "heldAt", "heldUntil", "id", "kind", "label", "sliceId", "spinsUsed", "status", "token", "updatedAt") SELECT "amount", "claimedAt", "createdAt", "customerId", "email", "heldAt", "heldUntil", "id", "kind", "label", "sliceId", "spinsUsed", "status", "token", "updatedAt" FROM "SpinPlay";
DROP TABLE "SpinPlay";
ALTER TABLE "new_SpinPlay" RENAME TO "SpinPlay";
CREATE UNIQUE INDEX "SpinPlay_token_key" ON "SpinPlay"("token");
CREATE UNIQUE INDEX "SpinPlay_customerId_key" ON "SpinPlay"("customerId");
CREATE INDEX "SpinPlay_status_heldUntil_idx" ON "SpinPlay"("status", "heldUntil");
CREATE INDEX "SpinPlay_email_idx" ON "SpinPlay"("email");
CREATE INDEX "SpinPlay_createdAt_idx" ON "SpinPlay"("createdAt");
CREATE INDEX "SpinPlay_localKey_idx" ON "SpinPlay"("localKey");
CREATE INDEX "SpinPlay_fpKey_idx" ON "SpinPlay"("fpKey");
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;

-- CreateIndex
CREATE INDEX "SpinBlock_kind_key_idx" ON "SpinBlock"("kind", "key");

-- CreateIndex
CREATE INDEX "SpinBlock_liftedAt_idx" ON "SpinBlock"("liftedAt");
