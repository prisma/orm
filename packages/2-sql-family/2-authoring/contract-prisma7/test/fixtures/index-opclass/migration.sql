-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateTable
CREATE TABLE "Doc" (
    "id" INTEGER NOT NULL,
    "title" TEXT NOT NULL,
    "slug" VARCHAR(80) NOT NULL,
    "code" CHAR(8) NOT NULL,
    "tags" JSONB NOT NULL,
    "labels" TEXT[],
    "views" INTEGER NOT NULL,
    "address" INET NOT NULL,
    "authorId" INTEGER NOT NULL,

    CONSTRAINT "Doc_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Author" (
    "id" INTEGER NOT NULL,

    CONSTRAINT "Author_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Doc_tags_idx" ON "Doc" USING GIN ("tags" jsonb_path_ops);

-- CreateIndex
CREATE INDEX "Doc_tags_default" ON "Doc" USING GIN ("tags" jsonb_ops);

-- CreateIndex
CREATE INDEX "Doc_tags_raw" ON "Doc" USING GIN ("tags" jsonb_path_ops);

-- CreateIndex
CREATE INDEX "Doc_tags_raw_upper" ON "Doc" USING GIN ("tags" JSONB_PATH_OPS);

-- CreateIndex
CREATE INDEX "Doc_labels_idx" ON "Doc" USING GIN ("labels" array_ops);

-- CreateIndex
CREATE INDEX "Doc_title_idx" ON "Doc"("title" text_pattern_ops);

-- CreateIndex
CREATE INDEX "Doc_title_sorted" ON "Doc"("title" text_pattern_ops DESC, "views");

-- CreateIndex
CREATE INDEX "Doc_title_default" ON "Doc"("title" text_ops);

-- CreateIndex
CREATE INDEX "Doc_title_plain" ON "Doc"("title");

-- CreateIndex
CREATE INDEX "Doc_slug_code_idx" ON "Doc"("slug" varchar_pattern_ops, "code" bpchar_pattern_ops);

-- CreateIndex
CREATE INDEX "Doc_address_idx" ON "Doc" USING GIST ("address" inet_ops);

-- CreateIndex
CREATE INDEX "Doc_title_spgist" ON "Doc" USING SPGIST ("title" text_ops);

-- CreateIndex
CREATE INDEX "Doc_views_idx" ON "Doc" USING BRIN ("views" int4_minmax_ops);

-- CreateIndex
CREATE INDEX "Doc_views_bloom" ON "Doc" USING BRIN ("views" int4_bloom_ops);

-- CreateIndex
CREATE INDEX "Doc_views_hash" ON "Doc" USING HASH ("views" int4_ops);

-- CreateIndex
CREATE INDEX "Doc_authorId_idx" ON "Doc"("authorId" int4_ops);

-- AddForeignKey
ALTER TABLE "Doc" ADD CONSTRAINT "Doc_authorId_fkey" FOREIGN KEY ("authorId") REFERENCES "Author"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
