import { prisma7PostgresBinding } from '@internal/target-postgres/prisma7-binding';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Prisma7TargetBinding } from '../src/target-binding';
import { interpretSchemaText, interpretSchemaTextResult, serializedTable } from './support';

afterEach(() => {
  vi.restoreAllMocks();
});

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
        where: '(deleted = false)',
      },
    ]);
  });

  it('lowers @@index(..., where: { ... }) with mapped column, camelCase column, null, number, string, and enum values', async () => {
    const contract = await interpretSchemaText(
      schema(`enum Status {
  ACTIVE
  ARCHIVED @map("old one")
}

model Post {
  id        Int       @id
  slug      String
  isDeleted Boolean   @map("is_deleted")
  deletedAt DateTime?
  priority  Int
  kind      String
  status    Status

  @@index([slug], where: { isDeleted: false, deletedAt: null, priority: 0, kind: "news", status: "old one" })
}`),
    );
    const indexes = serializedTable(contract, 'Post').indexes;
    expect(indexes).toEqual([
      {
        columns: ['slug'],
        name: 'Post_slug_idx',
        unique: false,
        where: `((is_deleted = false) AND ("deletedAt" IS NULL) AND (priority = 0) AND (kind = 'news'::text) AND (status = 'old one'::"Status"))`,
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
        where: '(deleted = false)',
      },
    ]);
  });

  it('reads { not: ... }', async () => {
    const contract = await interpretSchemaText(
      schema(`model Item {
  id      Int     @id
  code    String?
  deleted Boolean

  @@index([id], where: { deleted: { not: true }, code: { not: null } })
}`),
    );
    expect(serializedTable(contract, 'Item').indexes).toEqual([
      {
        columns: ['id'],
        name: 'Item_id_idx',
        unique: false,
        where: '((deleted <> true) AND (code IS NOT NULL))',
      },
    ]);
  });

  it('reads the columns of @ignore and Unsupported fields', async () => {
    const contract = await interpretSchemaText(
      schema(`model Item {
  id     Int                      @id
  hidden Boolean                  @ignore
  search Unsupported("tsvector")? @map("search_text")

  @@index([id], where: { hidden: false, search: { not: null } })
}`),
    );
    expect(serializedTable(contract, 'Item').indexes).toEqual([
      {
        columns: ['id'],
        name: 'Item_id_idx',
        unique: false,
        where: '((hidden = false) AND (search_text IS NOT NULL))',
      },
    ]);
  });

  it('gives no warning that advises name:, which a Prisma 7 schema cannot use for the database name', () => {
    const emitWarning = vi.spyOn(process, 'emitWarning').mockImplementation(() => {});
    interpretSchemaText(
      schema(`model Item {
  id      Int     @id
  deleted Boolean

  @@index([id], where: { deleted: false })
  @@index([id], map: "Item_raw", where: raw("deleted"))
}`),
    );
    expect(emitWarning.mock.calls).toEqual([]);
  });

  it('refuses a singular back-relation over a partial unique index', () => {
    const result = interpretSchemaTextResult(
      schema(`model Parent {
  id    Int    @id
  child Child?
}

model Child {
  id       Int     @id
  live     Boolean
  parentId Int     @unique(where: { live: true })
  parent   Parent  @relation(fields: [parentId], references: [id])
}`),
    );
    expect(result.ok ? [] : result.failure.diagnostics).toMatchObject([
      {
        code: 'PSL.PRISMA7_RELATION_UNRESOLVED',
        message: expect.stringMatching(
          /is not unique\..* A unique index with "where" does not count, because it covers only some rows\.$/,
        ),
      },
    ]);
  });

  describe('a predicate the binding states no text for', () => {
    const messagesFor = (where: string, binding?: Prisma7TargetBinding) => {
      const result = interpretSchemaTextResult(
        schema(`model Item {
  id     Int      @id
  at     DateTime
  ref    String   @db.Uuid
  live   Boolean
  status Status

  @@index([id], where: ${where})
}

enum Status {
  ACTIVE
  OLD    @map("old one")
}`),
        binding,
      );
      return result.ok ? [] : result.failure.diagnostics.map(({ message }) => message);
    };
    const edit =
      'Once Prisma 7 has migrated the index, copy the `where: raw("...")` that its `prisma db pull --print` shows; it is already escaped. Prisma 7 plans no migration for this edit.';

    it('names the one field it is about', () => {
      expect(messagesFor('{ live: true, at: "2020-01-01T00:00:00Z" }')).toEqual([
        `Model "Item": Prisma 8 cannot work out the text the database stores for index argument "where" on field "at". ${edit}`,
      ]);
    });

    it('names every field it is about', () => {
      expect(messagesFor('{ at: { not: "2020-01-01T00:00:00Z" }, live: true, ref: "x" }')).toEqual([
        `Model "Item": Prisma 8 cannot work out the text the database stores for index argument "where" on fields "at", "ref". ${edit}`,
      ]);
    });

    it('names every field when the binding states each comparison but not the whole', () => {
      const binding: Prisma7TargetBinding = {
        ...prisma7PostgresBinding,
        indexPredicate: (comparisons) => (comparisons.length === 1 ? 'stated' : undefined),
      };
      expect(messagesFor('{ live: true, ref: null }', binding)).toEqual([
        `Model "Item": Prisma 8 cannot work out the text the database stores for index argument "where" on fields "live", "ref". ${edit}`,
      ]);
    });

    it('lists the values of the enum for a value it does not have', () => {
      expect(messagesFor('{ status: "OLD" }')).toEqual([
        'Model "Item": index argument "where" compares field "status" with "OLD", which is not a value of enum "Status" in the database. Write one of "ACTIVE", "old one".',
      ]);
    });
  });

  it('reports a field that did not load once', () => {
    const result = interpretSchemaTextResult(
      schema(`model Item {
  id   Int     @id
  kind Unknown

  @@index([id], where: { kind: null })
}`),
    );
    expect(result.ok ? [] : result.failure.diagnostics.map(({ code }) => code)).toEqual([
      'PSL.PRISMA7_UNSUPPORTED_TYPE',
    ]);
  });

  it('reads only raw("...") with a binding that states no predicate', () => {
    const { indexPredicate: _stated, ...binding } = prisma7PostgresBinding;
    const loads = (where: string) =>
      interpretSchemaTextResult(
        schema(`model Item {
  id      Int     @id
  deleted Boolean

  @@index([id], where: ${where})
}`),
        binding,
      ).ok;
    expect([loads('raw("(deleted = false)")'), loads('{ deleted: false }')]).toEqual([true, false]);
  });

  it.each([
    ['empty object', '@@index([code], where: {})'],
    ['empty raw string', '@@index([code], where: raw("   "))'],
    ['non-scalar field in where', '@@index([code], where: { missing: false })'],
    ['unquoted enum member', '@@index([code], where: { status: ACTIVE })'],
    ['operator other than not', '@@index([code], where: { code: { gt: "a" } })'],
    ['nested not', '@@index([code], where: { code: { not: { not: "a" } } })'],
    ['string', '@@index([code], where: "deleted = false")'],
    ['column type without a stated text', '@@index([code], where: { at: "2020-01-01T00:00:00Z" })'],
    ['where on primary key', '@@id([id], where: { deleted: false })'],
  ])('refuses invalid where (%s) with PSL.PRISMA7_INDEX_ARGUMENT_UNSUPPORTED', (_label, attr) => {
    const result = interpretSchemaTextResult(
      schema(`model Item {
  id      Int     @id
  code    String
  deleted Boolean @default(false)
  status  Status
  at      DateTime

  ${attr}
}

enum Status {
  ACTIVE
}`),
    );
    expect(result.ok).toBe(false);
    expect(result.ok ? [] : result.failure.diagnostics.map((d) => d.code)).toEqual([
      'PSL.PRISMA7_INDEX_ARGUMENT_UNSUPPORTED',
    ]);
  });
});
