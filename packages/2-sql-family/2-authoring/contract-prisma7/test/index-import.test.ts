import { describe, expect, it } from 'vitest';
import { interpretSchemaText, interpretSchemaTextResult } from './support';

const datasource = 'datasource db { provider = "postgresql" }';

describe('Prisma 7 index import', () => {
  it('preserves partial index predicates, uniqueness and physical names', () => {
    const contract = interpretSchemaText(`${datasource}
      model Post {
        id Int @id
        title String @map("title_text")
        deletedAt DateTime?
        @@index([title], where: raw("deleted_at IS NULL"), map: "active_title")
        @@unique([title], where: raw("deleted_at IS NOT NULL"), map: "retired_title")
        @@map("posts")
      }
    `);
    expect(contract.storage.namespaces['public']?.entries['table']).toMatchObject({
      posts: {
        indexes: expect.arrayContaining([
          {
            name: 'active_title',
            columns: ['title_text'],
            unique: false,
            where: 'deleted_at IS NULL',
          },
          {
            name: 'retired_title',
            columns: ['title_text'],
            unique: true,
            where: 'deleted_at IS NOT NULL',
          },
        ]),
      },
    });
  });

  it('renders ordered columns using their quoted physical names', () => {
    const contract = interpretSchemaText(`${datasource}
      model Post {
        id Int @id
        title String @map("title\\"text")
        createdAt DateTime @map("created_at")
        @@index([title(sort: Desc), createdAt(sort: Asc)], map: "ordered_posts")
        @@map("posts")
      }
    `);
    expect(contract.storage.namespaces['public']?.entries['table']).toMatchObject({
      posts: {
        indexes: [
          { name: 'ordered_posts', expression: '"title""text" DESC, "created_at"', unique: false },
        ],
      },
    });
  });

  it('does not use a partial unique index to prove a one-to-one back-reference', () => {
    const result = interpretSchemaTextResult(`${datasource}
      model Parent {
        id Int @id
        child Child?
      }
      model Child {
        id Int @id
        parentId Int
        active Boolean
        parent Parent @relation(fields: [parentId], references: [id])
        @@unique([parentId], where: raw("active"))
      }
    `);
    expect(result.ok).toBe(false);
    if (result.ok) throw new Error('A partial unique index cannot prove a single child');
    expect(result.failure.diagnostics).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ code: 'PSL.PRISMA7_RELATION_UNRESOLVED' }),
      ]),
    );
  });

  it.each([
    '@@index([title(length: 10)])',
    '@@index([title(sort: Sideways)])',
    '@@index([title], where: raw())',
    '@@index([title], where: raw("title IS NOT NULL", "extra"))',
    '@@index([title], where: "title IS NOT NULL")',
    '@@id([title(sort: Desc)])',
  ])('refuses an unsupported index without weakening it: %s', (attribute) => {
    const result = interpretSchemaTextResult(`${datasource}
      model Post {
        title String
        ${attribute}
      }
    `);
    expect(result.ok).toBe(false);
    if (result.ok) throw new Error('Unsupported index was silently accepted');
    expect(result.failure.diagnostics).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ code: 'PSL.PRISMA7_INDEX_ARGUMENT_UNSUPPORTED' }),
      ]),
    );
  });
});
