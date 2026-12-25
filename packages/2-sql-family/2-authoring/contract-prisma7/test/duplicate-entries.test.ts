import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { prisma7PostgresBinding } from '@internal/target-postgres/prisma7-binding';
import { join } from 'pathe';
import { afterEach, describe, expect, it } from 'vitest';
import { prisma7Contract } from '../src/provider';
import { postgresSourceContext, requiredCapabilities } from './support';

let dir: string | undefined;

afterEach(async () => {
  if (dir !== undefined) await rm(dir, { recursive: true, force: true });
  dir = undefined;
});

async function loadSchema(schema: string) {
  dir = await mkdtemp(join(tmpdir(), 'prisma7-duplicates-'));
  const schemaPath = join(dir, 'schema.prisma');
  await writeFile(schemaPath, schema);
  return prisma7Contract(schemaPath, {
    binding: prisma7PostgresBinding,
    requiredCapabilities,
  }).source.load(postgresSourceContext([schemaPath]));
}

const fk = '@relation(fields: [pid], references: [id])';
it.each([
  ['@relation', fk],
  [fk, '@relation'],
  [fk, `${fk} ${fk}`],
])('rejects a second @relation in %s %s', async (first, rest) => {
  const prefix = `  parent Parent ${first} `;
  const result = await loadSchema(`datasource db {
  provider = "postgresql"
}
model Parent {
  id Int @id
  children Child[]
}
model Child {
  id Int @id
  pid Int
${prefix}${rest}
}`);
  expect(result.ok ? [] : result.failure.diagnostics).toMatchObject([
    {
      code: 'PSL_DUPLICATE_ATTRIBUTE',
      message: '`@relation` declared more than once on field "Child.parent".',
      span: { start: { column: prefix.length + 1 } },
    },
  ]);
});

it('rejects a second native type even when the names differ', async () => {
  const result = await loadSchema(`datasource db {
  provider = "postgresql"
}
model X {
  id Int @id
  n Int @db.SmallInt @db.Integer @db.Integer
}`);
  expect(result.ok ? [] : result.failure.diagnostics).toMatchObject([
    {
      code: 'PSL_DUPLICATE_ATTRIBUTE',
      message: 'Native type declared more than once on field "X.n".',
      span: { start: { line: 6, column: 22 } },
    },
  ]);
});

it('reports duplicate attributes on models, fields, enums and members', async () => {
  const result = await loadSchema(`datasource db {
  provider = "postgresql"
}
model X {
  id Int @id
  n Int @default(1) @map("a") @default("oops") @map("b")
  key String @unique @unique @unique
  @@map("first")
  @@map("last")
}
enum Role {
  Admin @map("a") @map("b")
  @@map("first")
  @@map("last")
}`);
  expect(result.ok ? [] : result.failure.diagnostics).toMatchObject([
    { code: 'PSL_DUPLICATE_ATTRIBUTE', span: { start: { line: 6, column: 31 } } },
    { code: 'PSL_DUPLICATE_ATTRIBUTE', span: { start: { line: 6, column: 48 } } },
    { code: 'PSL_DUPLICATE_ATTRIBUTE', span: { start: { line: 7, column: 22 } } },
    { code: 'PSL_DUPLICATE_ATTRIBUTE', span: { start: { line: 9, column: 3 } } },
    { code: 'PSL_DUPLICATE_ATTRIBUTE', span: { start: { line: 12, column: 19 } } },
    { code: 'PSL_DUPLICATE_ATTRIBUTE', span: { start: { line: 14, column: 3 } } },
  ]);
});

describe('prisma7-owned duplicate block entries', () => {
  it('reports a duplicate enum member name once, first occurrence wins', async () => {
    const result = await loadSchema(
      [
        'datasource db {',
        '  provider = "postgresql"',
        '}',
        '',
        'enum Role {',
        '  Admin',
        '  Admin',
        '  User',
        '}',
        '',
        'model A {',
        '  id   Int  @id',
        '  role Role',
        '}',
        '',
      ].join('\n'),
    );

    expect(result.ok).toBe(false);
    if (result.ok) return;
    const duplicates = result.failure.diagnostics.filter(
      (diagnostic) => diagnostic.code === 'PSL_EXTENSION_DUPLICATE_PARAMETER',
    );
    expect(duplicates).toEqual([
      expect.objectContaining({
        message: 'Duplicate parameter "Admin" in "enum" block "Role"; first occurrence wins',
      }),
    ]);
  });

  it('reports a duplicate datasource property once, anchored on the later entry', async () => {
    const result = await loadSchema(
      [
        'datasource db {',
        '  provider = "postgresql"',
        '  provider = "mysql"',
        '}',
        '',
        'model A {',
        '  id Int @id',
        '}',
        '',
      ].join('\n'),
    );

    expect(result.ok).toBe(false);
    if (result.ok) return;
    const duplicates = result.failure.diagnostics.filter(
      (diagnostic) => diagnostic.code === 'PSL_EXTENSION_DUPLICATE_PARAMETER',
    );
    expect(duplicates).toEqual([
      expect.objectContaining({
        message: 'Duplicate parameter "provider" in "datasource" block "db"; first occurrence wins',
        span: expect.objectContaining({ start: expect.objectContaining({ line: 3 }) }),
      }),
    ]);
  });

  it('reads the first datasource provider through the structural getter', async () => {
    const result = await loadSchema(
      [
        'datasource db {',
        '  provider = "postgresql"',
        '}',
        '',
        'model A {',
        '  id Int @id',
        '}',
        '',
      ].join('\n'),
    );

    expect(result.ok).toBe(true);
  });
});
