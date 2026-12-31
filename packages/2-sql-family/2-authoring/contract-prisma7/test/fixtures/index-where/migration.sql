-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "auth";

-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateEnum
CREATE TYPE "post_status" AS ENUM ('ACTIVE', 'old one');

-- CreateEnum
CREATE TYPE "auth"."Role" AS ENUM ('ADMIN');

-- CreateTable
CREATE TABLE "Post" (
    "id" INTEGER NOT NULL,
    "slug" TEXT NOT NULL,
    "deleted" BOOLEAN NOT NULL,
    "deleted_at" TIMESTAMP(3),
    "title" TEXT NOT NULL,
    "shortName" VARCHAR(20) NOT NULL,
    "code" VARCHAR(20) NOT NULL,
    "order" TEXT NOT NULL,
    "likes" INTEGER NOT NULL,
    "small" SMALLINT NOT NULL,
    "big" BIGINT NOT NULL,
    "status" "post_status" NOT NULL,
    "tags" TEXT[],

    CONSTRAINT "Post_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Comment" (
    "id" INTEGER NOT NULL,
    "hidden" BOOLEAN NOT NULL,
    "postId" INTEGER NOT NULL,

    CONSTRAINT "Comment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "auth"."Member" (
    "id" INTEGER NOT NULL,
    "role" "auth"."Role" NOT NULL,

    CONSTRAINT "Member_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Post_slug_live" ON "Post"("slug") WHERE ("deleted" = false);

-- CreateIndex
CREATE INDEX "bool_true" ON "Post"("id") WHERE ("deleted" = true);

-- CreateIndex
CREATE INDEX "is_null" ON "Post"("id") WHERE ("deleted_at" IS NULL);

-- CreateIndex
CREATE INDEX "is_not_null" ON "Post"("id") WHERE ("deleted_at" IS NOT NULL);

-- CreateIndex
CREATE INDEX "text_equal" ON "Post"("id") WHERE ("title" = 'it''s a "b\c"');

-- CreateIndex
CREATE INDEX "text_empty" ON "Post"("id") WHERE ("title" = '');

-- CreateIndex
CREATE INDEX "text_not" ON "Post"("id") WHERE ("title" != 'x');

-- CreateIndex
CREATE INDEX "varchar_equal" ON "Post"("id") WHERE ("code" = 'x');

-- CreateIndex
CREATE INDEX "varchar_quoted_not" ON "Post"("id") WHERE ("shortName" != 'x');

-- CreateIndex
CREATE INDEX "reserved" ON "Post"("id") WHERE ("order" = 'x');

-- CreateIndex
CREATE INDEX "int_equal" ON "Post"("id") WHERE ("likes" = 1);

-- CreateIndex
CREATE INDEX "int_not_negative" ON "Post"("id") WHERE ("likes" != -1);

-- CreateIndex
CREATE INDEX "int_max" ON "Post"("id") WHERE ("likes" = 2147483647);

-- CreateIndex
CREATE INDEX "int_min" ON "Post"("id") WHERE ("likes" = -2147483648);

-- CreateIndex
CREATE INDEX "smallint_equal" ON "Post"("id") WHERE ("small" = 0);

-- CreateIndex
CREATE INDEX "smallint_negative" ON "Post"("id") WHERE ("small" = -5);

-- CreateIndex
CREATE INDEX "bigint_equal" ON "Post"("id") WHERE ("big" = 10);

-- CreateIndex
CREATE INDEX "bigint_negative" ON "Post"("id") WHERE ("big" = -10);

-- CreateIndex
CREATE INDEX "enum_equal" ON "Post"("id") WHERE ("status" = 'ACTIVE');

-- CreateIndex
CREATE INDEX "enum_not_mapped" ON "Post"("id") WHERE ("status" != 'old one');

-- CreateIndex
CREATE INDEX "list_null" ON "Post"("id") WHERE ("tags" IS NOT NULL);

-- CreateIndex
CREATE INDEX "several" ON "Post"("id") WHERE ("deleted" = false AND "deleted_at" IS NULL AND "likes" = 3);

-- CreateIndex
CREATE INDEX "typed" ON "Post" USING HASH ("likes") WHERE ("deleted" = false);

-- CreateIndex
CREATE INDEX "raw_stored" ON "Post"("id") WHERE ((lower(title) = 'x'::text) AND (status = 'ACTIVE'::post_status));

-- CreateIndex
CREATE UNIQUE INDEX "Post_title_slug_key" ON "Post"("title", "slug" DESC) WHERE ("deleted" != true);

-- CreateIndex
CREATE UNIQUE INDEX "Comment_postId_key" ON "Comment"("postId") WHERE ("hidden" = false);

-- CreateIndex
CREATE INDEX "Member_id_idx" ON "auth"."Member"("id") WHERE ("role" = 'ADMIN');

-- AddForeignKey
ALTER TABLE "Comment" ADD CONSTRAINT "Comment_postId_fkey" FOREIGN KEY ("postId") REFERENCES "Post"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
