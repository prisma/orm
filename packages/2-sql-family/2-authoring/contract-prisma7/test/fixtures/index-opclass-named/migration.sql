-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateTable
CREATE TABLE "T" (
    "id" INTEGER NOT NULL,
    "j" JSONB NOT NULL,
    "l" TEXT[],
    "f_Bit" BIT(3) NOT NULL,
    "f_VarBit" VARBIT(3) NOT NULL,
    "f_Bpchar" CHAR(3) NOT NULL,
    "f_Bytea" BYTEA NOT NULL,
    "f_Date" DATE NOT NULL,
    "f_Float4" REAL NOT NULL,
    "f_Float8" DOUBLE PRECISION NOT NULL,
    "f_Inet" INET NOT NULL,
    "f_Int2" SMALLINT NOT NULL,
    "f_Int4" INTEGER NOT NULL,
    "f_Int8" BIGINT NOT NULL,
    "f_Numeric" DECIMAL(65,30) NOT NULL,
    "f_Oid" OID NOT NULL,
    "f_Text" TEXT NOT NULL,
    "f_Timestamp" TIMESTAMP(3) NOT NULL,
    "f_TimestampTz" TIMESTAMPTZ NOT NULL,
    "f_Time" TIME NOT NULL,
    "f_TimeTz" TIMETZ NOT NULL,
    "f_Uuid" UUID NOT NULL,

    CONSTRAINT "T_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "JsonbOps" ON "T" USING GIN ("j" jsonb_ops);

-- CreateIndex
CREATE INDEX "JsonbPathOps" ON "T" USING GIN ("j" jsonb_path_ops);

-- CreateIndex
CREATE INDEX "ArrayOps" ON "T" USING GIN ("l" array_ops);

-- CreateIndex
CREATE INDEX "InetOps" ON "T" USING GIST ("f_Inet" inet_ops);

-- CreateIndex
CREATE INDEX "TextOps" ON "T" USING SPGIST ("f_Text" text_ops);

-- CreateIndex
CREATE INDEX "InetInclusionOps" ON "T" USING BRIN ("f_Inet" inet_inclusion_ops);

-- CreateIndex
CREATE INDEX "BitMinMaxOps" ON "T" USING BRIN ("f_Bit" bit_minmax_ops);

-- CreateIndex
CREATE INDEX "VarBitMinMaxOps" ON "T" USING BRIN ("f_VarBit" varbit_minmax_ops);

-- CreateIndex
CREATE INDEX "BpcharMinMaxOps" ON "T" USING BRIN ("f_Bpchar" bpchar_minmax_ops);

-- CreateIndex
CREATE INDEX "BpcharBloomOps" ON "T" USING BRIN ("f_Bpchar" bpchar_bloom_ops);

-- CreateIndex
CREATE INDEX "ByteaMinMaxOps" ON "T" USING BRIN ("f_Bytea" bytea_minmax_ops);

-- CreateIndex
CREATE INDEX "ByteaBloomOps" ON "T" USING BRIN ("f_Bytea" bytea_bloom_ops);

-- CreateIndex
CREATE INDEX "DateMinMaxOps" ON "T" USING BRIN ("f_Date" date_minmax_ops);

-- CreateIndex
CREATE INDEX "DateBloomOps" ON "T" USING BRIN ("f_Date" date_bloom_ops);

-- CreateIndex
CREATE INDEX "DateMinMaxMultiOps" ON "T" USING BRIN ("f_Date" date_minmax_multi_ops);

-- CreateIndex
CREATE INDEX "Float4MinMaxOps" ON "T" USING BRIN ("f_Float4" float4_minmax_ops);

-- CreateIndex
CREATE INDEX "Float4BloomOps" ON "T" USING BRIN ("f_Float4" float4_bloom_ops);

-- CreateIndex
CREATE INDEX "Float4MinMaxMultiOps" ON "T" USING BRIN ("f_Float4" float4_minmax_multi_ops);

-- CreateIndex
CREATE INDEX "Float8MinMaxOps" ON "T" USING BRIN ("f_Float8" float8_minmax_ops);

-- CreateIndex
CREATE INDEX "Float8BloomOps" ON "T" USING BRIN ("f_Float8" float8_bloom_ops);

-- CreateIndex
CREATE INDEX "Float8MinMaxMultiOps" ON "T" USING BRIN ("f_Float8" float8_minmax_multi_ops);

-- CreateIndex
CREATE INDEX "InetMinMaxOps" ON "T" USING BRIN ("f_Inet" inet_minmax_ops);

-- CreateIndex
CREATE INDEX "InetBloomOps" ON "T" USING BRIN ("f_Inet" inet_bloom_ops);

-- CreateIndex
CREATE INDEX "InetMinMaxMultiOps" ON "T" USING BRIN ("f_Inet" inet_minmax_multi_ops);

-- CreateIndex
CREATE INDEX "Int2MinMaxOps" ON "T" USING BRIN ("f_Int2" int2_minmax_ops);

-- CreateIndex
CREATE INDEX "Int2BloomOps" ON "T" USING BRIN ("f_Int2" int2_bloom_ops);

-- CreateIndex
CREATE INDEX "Int2MinMaxMultiOps" ON "T" USING BRIN ("f_Int2" int2_minmax_multi_ops);

-- CreateIndex
CREATE INDEX "Int4MinMaxOps" ON "T" USING BRIN ("f_Int4" int4_minmax_ops);

-- CreateIndex
CREATE INDEX "Int4BloomOps" ON "T" USING BRIN ("f_Int4" int4_bloom_ops);

-- CreateIndex
CREATE INDEX "Int4MinMaxMultiOps" ON "T" USING BRIN ("f_Int4" int4_minmax_multi_ops);

-- CreateIndex
CREATE INDEX "Int8MinMaxOps" ON "T" USING BRIN ("f_Int8" int8_minmax_ops);

-- CreateIndex
CREATE INDEX "Int8BloomOps" ON "T" USING BRIN ("f_Int8" int8_bloom_ops);

-- CreateIndex
CREATE INDEX "Int8MinMaxMultiOps" ON "T" USING BRIN ("f_Int8" int8_minmax_multi_ops);

-- CreateIndex
CREATE INDEX "NumericMinMaxOps" ON "T" USING BRIN ("f_Numeric" numeric_minmax_ops);

-- CreateIndex
CREATE INDEX "NumericBloomOps" ON "T" USING BRIN ("f_Numeric" numeric_bloom_ops);

-- CreateIndex
CREATE INDEX "NumericMinMaxMultiOps" ON "T" USING BRIN ("f_Numeric" numeric_minmax_multi_ops);

-- CreateIndex
CREATE INDEX "OidMinMaxOps" ON "T" USING BRIN ("f_Oid" oid_minmax_ops);

-- CreateIndex
CREATE INDEX "OidBloomOps" ON "T" USING BRIN ("f_Oid" oid_bloom_ops);

-- CreateIndex
CREATE INDEX "OidMinMaxMultiOps" ON "T" USING BRIN ("f_Oid" oid_minmax_multi_ops);

-- CreateIndex
CREATE INDEX "TextMinMaxOps" ON "T" USING BRIN ("f_Text" text_minmax_ops);

-- CreateIndex
CREATE INDEX "TextBloomOps" ON "T" USING BRIN ("f_Text" text_bloom_ops);

-- CreateIndex
CREATE INDEX "TimestampMinMaxOps" ON "T" USING BRIN ("f_Timestamp" timestamp_minmax_ops);

-- CreateIndex
CREATE INDEX "TimestampBloomOps" ON "T" USING BRIN ("f_Timestamp" timestamp_bloom_ops);

-- CreateIndex
CREATE INDEX "TimestampMinMaxMultiOps" ON "T" USING BRIN ("f_Timestamp" timestamp_minmax_multi_ops);

-- CreateIndex
CREATE INDEX "TimestampTzMinMaxOps" ON "T" USING BRIN ("f_TimestampTz" timestamptz_minmax_ops);

-- CreateIndex
CREATE INDEX "TimestampTzBloomOps" ON "T" USING BRIN ("f_TimestampTz" timestamptz_bloom_ops);

-- CreateIndex
CREATE INDEX "TimestampTzMinMaxMultiOps" ON "T" USING BRIN ("f_TimestampTz" timestamptz_minmax_multi_ops);

-- CreateIndex
CREATE INDEX "TimeMinMaxOps" ON "T" USING BRIN ("f_Time" time_minmax_ops);

-- CreateIndex
CREATE INDEX "TimeBloomOps" ON "T" USING BRIN ("f_Time" time_bloom_ops);

-- CreateIndex
CREATE INDEX "TimeMinMaxMultiOps" ON "T" USING BRIN ("f_Time" time_minmax_multi_ops);

-- CreateIndex
CREATE INDEX "TimeTzMinMaxOps" ON "T" USING BRIN ("f_TimeTz" timetz_minmax_ops);

-- CreateIndex
CREATE INDEX "TimeTzBloomOps" ON "T" USING BRIN ("f_TimeTz" timetz_bloom_ops);

-- CreateIndex
CREATE INDEX "TimeTzMinMaxMultiOps" ON "T" USING BRIN ("f_TimeTz" timetz_minmax_multi_ops);

-- CreateIndex
CREATE INDEX "UuidMinMaxOps" ON "T" USING BRIN ("f_Uuid" uuid_minmax_ops);

-- CreateIndex
CREATE INDEX "UuidBloomOps" ON "T" USING BRIN ("f_Uuid" uuid_bloom_ops);

-- CreateIndex
CREATE INDEX "UuidMinMaxMultiOps" ON "T" USING BRIN ("f_Uuid" uuid_minmax_multi_ops);
