import { describe, expect, it } from 'vitest';
import { interpretSchemaText, interpretSchemaTextResult, serializedTable } from './support';

const schema = (body: string) => `generator client {
  provider        = "prisma-client"
  output          = "../generated/prisma"
  previewFeatures = ["partialIndexes"]
}

datasource db {
  provider = "postgresql"
}

${body}
`;

describe('partial indexes (where)', () => {
  it('lowers @@unique(..., where: { ... }) with object-literal predicate', async () => {
    const contract = await interpretSchemaText(
      schema(`model Item {
  id      String  @id @default(uuid()) @db.Uuid
  code    String  @db.Text
  deleted Boolean @default(false)

  @@unique([code], map: "Item_code_active_key", where: { deleted: false })
}`),
    );
    const indexes = serializedTable(contract, 'Item').indexes;
    expect(indexes).toEqual([
      {
        columns: ['code'],
        name: 'Item_code_active_key',
        unique: true,
        where: 'deleted = false',
      },
    ]);
  });

  it('lowers @@index(..., where: { ... }) with mapped column, camelCase column, null, number, string, and enum values', async () => {
    const contract = await interpretSchemaText(
      schema(`enum Status {
  ACTIVE
  ARCHIVED
}

model Post {
  id        Int       @id
  slug      String
  isDeleted Boolean   @map("is_deleted")
  deletedAt DateTime?
  priority  Int
  kind      String
  status    Status

  @@index([slug], where: { isDeleted: false, deletedAt: null, priority: 0, kind: "news", status: ACTIVE })
}`),
    );
    const indexes = serializedTable(contract, 'Post').indexes;
    expect(indexes).toEqual([
      {
        columns: ['slug'],
        name: 'Post_slug_idx',
        unique: false,
        where: `is_deleted = false AND "deletedAt" IS NULL AND priority = 0 AND kind = 'news' AND status = 'ACTIVE'`,
      },
    ]);
  });

  it('lowers where: raw("...") on both @@unique and @@index', async () => {
    const contract = await interpretSchemaText(
      schema(`model Event {
  id         Int       @id
  code       String
  archivedAt DateTime? @map("archived_at")

  @@unique([code], map: "Event_code_live_key", where: raw("archived_at IS NULL"))
  @@index([code], where: raw("archived_at IS NOT NULL"))
}`),
    );
    const indexes = serializedTable(contract, 'Event').indexes;
    expect(indexes).toEqual([
      {
        columns: ['code'],
        name: 'Event_code_live_key',
        unique: true,
        where: 'archived_at IS NULL',
      },
      {
        columns: ['code'],
        name: 'Event_code_idx',
        unique: false,
        where: 'archived_at IS NOT NULL',
      },
    ]);
  });

  it('lowers field-level @unique(where: { ... })', async () => {
    const contract = await interpretSchemaText(
      schema(`model User {
  id      Int     @id
  email   String  @unique(where: { deleted: false })
  deleted Boolean @default(false)
}`),
    );
    const indexes = serializedTable(contract, 'User').indexes;
    expect(indexes).toEqual([
      {
        columns: ['email'],
        name: 'User_email_key',
        unique: true,
        where: 'deleted = false',
      },
    ]);
  });

  it('does not treat a partial unique index as a full unique constraint for FK backing', async () => {
    const contract = await interpretSchemaText(
      schema(`model Parent {
  id      Int     @id
  code    String
  deleted Boolean @default(false)
  children Child[]

  @@unique([code], where: { deleted: false })
}

model Child {
  id         Int    @id
  parentCode String
  parent     Parent @relation(fields: [parentCode], references: [code])
}`),
    );
    const indexes = serializedTable(contract, 'Parent').indexes;
    expect(indexes).toEqual([
      {
        columns: ['code'],
        name: 'Parent_code_key',
        unique: true,
        where: 'deleted = false',
      },
    ]);
  });

  it.each([
    ['empty object', '@@index([code], where: {})'],
    ['empty raw string', '@@index([code], where: raw("   "))'],
    ['non-scalar field in where', '@@index([code], where: { missing: false })'],
    ['where on primary key', '@@id([id], where: { deleted: false })'],
  ])('refuses invalid where (%s) with PSL.PRISMA7_INDEX_ARGUMENT_UNSUPPORTED', (_label, attr) => {
    const result = interpretSchemaTextResult(
      schema(`model Item {
  id      Int     @id
  code    String
  deleted Boolean @default(false)

  ${attr}
}`),
    );
    expect(result.ok).toBe(false);
    expect(result.ok ? [] : result.failure.diagnostics.map((d) => d.code)).toEqual([
      'PSL.PRISMA7_INDEX_ARGUMENT_UNSUPPORTED',
    ]);
  });
});
