-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateTable
CREATE TABLE "User" (
    "id" INTEGER NOT NULL,

    CONSTRAINT "User_pkey" PRIMARY KEY ("id")
);

-- The views, which Prisma 7 leaves to the user.
CREATE VIEW "ActiveUsers" AS SELECT "id", 'a'::text AS "email" FROM "User";
