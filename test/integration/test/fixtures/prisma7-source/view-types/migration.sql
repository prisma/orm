-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateTable
CREATE TABLE "Order" (
    "id" INTEGER NOT NULL,
    "region" VARCHAR(255) NOT NULL,
    "items" INTEGER NOT NULL,
    "price" DECIMAL(65,30) NOT NULL,
    "at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "Order_pkey" PRIMARY KEY ("id")
);

-- The view, which Prisma 7 leaves to the user.
CREATE VIEW "Totals" AS
  SELECT "region", count(*) AS "orders", sum("items") AS "items", sum("price") AS "spent",
    date_trunc('month', max("at")) AS "month", max("at")::date AS "day"
  FROM "Order" GROUP BY "region";
