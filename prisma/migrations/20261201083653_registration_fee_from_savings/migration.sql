-- RedefineTables
PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;
CREATE TABLE "new_Customer" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "customerId" TEXT NOT NULL,
    "agentId" TEXT NOT NULL,
    "referredBy" TEXT,
    "kind" TEXT NOT NULL DEFAULT 'Savings',
    "firstName" TEXT NOT NULL,
    "lastName" TEXT NOT NULL,
    "phone" TEXT NOT NULL,
    "email" TEXT,
    "emailVerifiedAt" DATETIME,
    "emailAlertsOn" BOOLEAN NOT NULL DEFAULT true,
    "dob" DATETIME,
    "address" TEXT NOT NULL,
    "language" TEXT NOT NULL DEFAULT 'English',
    "gender" TEXT,
    "state" TEXT,
    "lga" TEXT,
    "bvn" TEXT,
    "nokName" TEXT NOT NULL,
    "nokRelation" TEXT NOT NULL,
    "nokPhone" TEXT NOT NULL,
    "photoUrl" TEXT,
    "status" TEXT NOT NULL DEFAULT 'Active',
    "walletBalance" REAL NOT NULL DEFAULT 0,
    "password" TEXT,
    "inviteToken" TEXT,
    "tokenVersion" INTEGER NOT NULL DEFAULT 0,
    "notificationsSeenAt" DATETIME,
    "boundDeviceId" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "type" TEXT NOT NULL DEFAULT 'offline',
    "convertedToAgentId" TEXT,
    "convertedAt" DATETIME,
    "firstSavedAt" DATETIME,
    "firstSavedAgentId" TEXT,
    "registrationFeeOwed" REAL NOT NULL DEFAULT 0,
    CONSTRAINT "Customer_agentId_fkey" FOREIGN KEY ("agentId") REFERENCES "Agent" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "Customer_referredBy_fkey" FOREIGN KEY ("referredBy") REFERENCES "Customer" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);
INSERT INTO "new_Customer" ("address", "agentId", "boundDeviceId", "bvn", "convertedAt", "convertedToAgentId", "createdAt", "customerId", "dob", "email", "emailAlertsOn", "emailVerifiedAt", "firstName", "firstSavedAgentId", "firstSavedAt", "gender", "id", "inviteToken", "kind", "language", "lastName", "lga", "nokName", "nokPhone", "nokRelation", "notificationsSeenAt", "password", "phone", "photoUrl", "referredBy", "state", "status", "tokenVersion", "type", "walletBalance") SELECT "address", "agentId", "boundDeviceId", "bvn", "convertedAt", "convertedToAgentId", "createdAt", "customerId", "dob", "email", "emailAlertsOn", "emailVerifiedAt", "firstName", "firstSavedAgentId", "firstSavedAt", "gender", "id", "inviteToken", "kind", "language", "lastName", "lga", "nokName", "nokPhone", "nokRelation", "notificationsSeenAt", "password", "phone", "photoUrl", "referredBy", "state", "status", "tokenVersion", "type", "walletBalance" FROM "Customer";
DROP TABLE "Customer";
ALTER TABLE "new_Customer" RENAME TO "Customer";
CREATE UNIQUE INDEX "Customer_customerId_key" ON "Customer"("customerId");
CREATE UNIQUE INDEX "Customer_inviteToken_key" ON "Customer"("inviteToken");
CREATE UNIQUE INDEX "Customer_convertedToAgentId_key" ON "Customer"("convertedToAgentId");
CREATE INDEX "Customer_firstSavedAgentId_firstSavedAt_idx" ON "Customer"("firstSavedAgentId", "firstSavedAt");
CREATE TABLE "new_CustomerRequest" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "agentId" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'Pending',
    "firstName" TEXT NOT NULL,
    "lastName" TEXT NOT NULL,
    "phone" TEXT NOT NULL,
    "email" TEXT,
    "dob" DATETIME,
    "address" TEXT NOT NULL,
    "language" TEXT NOT NULL DEFAULT 'English',
    "gender" TEXT NOT NULL,
    "state" TEXT NOT NULL,
    "lga" TEXT NOT NULL,
    "bvn" TEXT,
    "nokName" TEXT NOT NULL DEFAULT '',
    "nokRelation" TEXT NOT NULL DEFAULT '',
    "nokPhone" TEXT NOT NULL DEFAULT '',
    "photoUrl" TEXT,
    "plans" TEXT NOT NULL,
    "nfcCard" TEXT,
    "registrationFee" REAL NOT NULL,
    "feeFrom" TEXT NOT NULL DEFAULT 'wallet',
    "pendingPhone" TEXT,
    "pendingEmail" TEXT,
    "denyReason" TEXT,
    "denyFix" TEXT,
    "decidedAt" DATETIME,
    "decidedBy" TEXT,
    "decidedById" TEXT,
    "customerCode" TEXT,
    "submittedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "CustomerRequest_agentId_fkey" FOREIGN KEY ("agentId") REFERENCES "Agent" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
INSERT INTO "new_CustomerRequest" ("address", "agentId", "bvn", "createdAt", "customerCode", "decidedAt", "decidedBy", "decidedById", "denyFix", "denyReason", "dob", "email", "firstName", "gender", "id", "language", "lastName", "lga", "nfcCard", "nokName", "nokPhone", "nokRelation", "pendingEmail", "pendingPhone", "phone", "photoUrl", "plans", "registrationFee", "state", "status", "submittedAt") SELECT "address", "agentId", "bvn", "createdAt", "customerCode", "decidedAt", "decidedBy", "decidedById", "denyFix", "denyReason", "dob", "email", "firstName", "gender", "id", "language", "lastName", "lga", "nfcCard", "nokName", "nokPhone", "nokRelation", "pendingEmail", "pendingPhone", "phone", "photoUrl", "plans", "registrationFee", "state", "status", "submittedAt" FROM "CustomerRequest";
DROP TABLE "CustomerRequest";
ALTER TABLE "new_CustomerRequest" RENAME TO "CustomerRequest";
CREATE UNIQUE INDEX "CustomerRequest_pendingPhone_key" ON "CustomerRequest"("pendingPhone");
CREATE UNIQUE INDEX "CustomerRequest_pendingEmail_key" ON "CustomerRequest"("pendingEmail");
CREATE UNIQUE INDEX "CustomerRequest_customerCode_key" ON "CustomerRequest"("customerCode");
CREATE INDEX "CustomerRequest_status_submittedAt_idx" ON "CustomerRequest"("status", "submittedAt");
CREATE INDEX "CustomerRequest_agentId_status_idx" ON "CustomerRequest"("agentId", "status");
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;
