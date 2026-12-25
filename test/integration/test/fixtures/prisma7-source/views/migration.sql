-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateTable
CREATE TABLE "Stock" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,

    CONSTRAINT "Stock_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Movement" (
    "id" INTEGER NOT NULL,
    "stockId" TEXT NOT NULL,
    "place" TEXT NOT NULL,
    "quantity" INTEGER NOT NULL,

    CONSTRAINT "Movement_pkey" PRIMARY KEY ("id")
);

-- AddForeignKey
ALTER TABLE "Movement" ADD CONSTRAINT "Movement_stockId_fkey" FOREIGN KEY ("stockId") REFERENCES "Stock"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- The views, which Prisma 7 leaves to the user.
CREATE VIEW "StockMetadata" AS
  SELECT "stockId", sum("quantity") > 4 AS "delivered" FROM "Movement" GROUP BY "stockId";

CREATE MATERIALIZED VIEW "stock_total" AS
  SELECT "stockId", "place", sum("quantity") AS "quantity", avg("quantity")::numeric(10, 1) AS "average"
  FROM "Movement" GROUP BY "stockId", "place";
