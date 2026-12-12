/*
  Warnings:

  - You are about to drop the column `key` on the `SpinBlock` table. All the data in the column will be lost.
  - You are about to drop the column `kind` on the `SpinBlock` table. All the data in the column will be lost.

*/
-- RedefineTables
PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;
CREATE TABLE "new_SpinBlock" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "localKey" TEXT,
    "fpKey" TEXT,
    "reason" TEXT NOT NULL,
    "details" TEXT NOT NULL,
    "playId" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "liftedAt" DATETIME,
    "liftedBy" TEXT
);
INSERT INTO "new_SpinBlock" ("createdAt", "details", "id", "liftedAt", "liftedBy", "playId", "reason") SELECT "createdAt", "details", "id", "liftedAt", "liftedBy", "playId", "reason" FROM "SpinBlock";
DROP TABLE "SpinBlock";
ALTER TABLE "new_SpinBlock" RENAME TO "SpinBlock";
CREATE INDEX "SpinBlock_localKey_idx" ON "SpinBlock"("localKey");
CREATE INDEX "SpinBlock_fpKey_idx" ON "SpinBlock"("fpKey");
CREATE INDEX "SpinBlock_liftedAt_createdAt_idx" ON "SpinBlock"("liftedAt", "createdAt");
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;
