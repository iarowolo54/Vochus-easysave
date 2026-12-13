-- A Spin & Win winner's slim account: saver details still to come (src/lib/customer-details.ts).
ALTER TABLE "Customer" ADD COLUMN "detailsPending" BOOLEAN NOT NULL DEFAULT false;
