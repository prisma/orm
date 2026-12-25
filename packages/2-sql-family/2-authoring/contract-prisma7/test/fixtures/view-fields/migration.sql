-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "reports";

-- CreateEnum
CREATE TYPE "reports"."State" AS ENUM ('open', 'PAID');

-- CreateTable
CREATE TABLE "reports"."order" (
    "id" INTEGER NOT NULL,
    "region" TEXT NOT NULL,
    "price" DECIMAL(65,30) NOT NULL,
    "at" TIMESTAMP(3) NOT NULL,
    "code" VARCHAR(255) NOT NULL,
    "state" "reports"."State" NOT NULL,

    CONSTRAINT "order_pkey" PRIMARY KEY ("id")
);

-- The views, which Prisma 7 leaves to the user.
CREATE MATERIALIZED VIEW "reports"."region_totals" AS
  SELECT "region", extract(year FROM "at")::int AS "year", count(*) AS "orders", sum("price") AS "spent",
    avg("price")::numeric(10, 2) AS "average", max("at")::timestamp AS "last", max("at")::date AS "last_day",
    max("at")::timestamptz AS "last_hour", max("code")::varchar(255) AS "code", max("region")::char(1) AS "letter",
    max("state") AS "state", array_agg("region") AS "codes", 1 AS "hidden", to_tsvector(max("region")) AS "search"
  FROM "reports"."order" GROUP BY "region", extract(year FROM "at");
