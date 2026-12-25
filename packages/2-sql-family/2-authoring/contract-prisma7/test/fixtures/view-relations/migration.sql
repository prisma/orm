-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateTable
CREATE TABLE "Stock" (
    "id" TEXT NOT NULL,
    "regionId" TEXT NOT NULL,

    CONSTRAINT "Stock_pkey" PRIMARY KEY ("id")
);

-- The views, which Prisma 7 leaves to the user.
CREATE VIEW "StockMetadata" AS SELECT "id" AS "stockId", true AS "delivered" FROM "Stock";

CREATE MATERIALIZED VIEW "StockPlace" AS
  SELECT "id" AS "stockId", "regionId" AS "place", count(*) AS "quantity" FROM "Stock" GROUP BY "id", "regionId";

CREATE VIEW "Region" AS SELECT DISTINCT "regionId" AS "code", NULL::text AS "parent" FROM "Stock";
