-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateEnum
CREATE TYPE "Status" AS ENUM ('ACTIVE', 'ARCHIVED');

-- CreateTable
CREATE TABLE "Item" (
    "id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "deleted" BOOLEAN NOT NULL DEFAULT false,
    "archived_at" TIMESTAMP(3),
    "status" "Status" NOT NULL,

    CONSTRAINT "Item_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Item_raw_nullable" ON "Item"("code") WHERE (archived_at IS NULL);

-- CreateIndex
CREATE INDEX "Item_raw_enum" ON "Item"("code") WHERE (status = 'ACTIVE');

-- CreateIndex
CREATE UNIQUE INDEX "Item_code_active_key" ON "Item"("code") WHERE ("deleted" = false);
