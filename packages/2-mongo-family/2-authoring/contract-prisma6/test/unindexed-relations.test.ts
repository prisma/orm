import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import type { ContractSourceDiagnostic } from '@internal/config/config-types';
import { prisma6MongoBinding } from '@internal/target-mongo/prisma6-binding';
import { join } from 'pathe';
import { describe, expect, it } from 'vitest';
import { prisma6Contract } from '../src/provider';
import { fixturesDir, mongoSourceContext } from './support';

async function warningsFrom(
  written: string,
  schemaPath: string,
): Promise<readonly ContractSourceDiagnostic[]> {
  const warnings: ContractSourceDiagnostic[] = [];
  const result = await prisma6Contract(written, {
    binding: prisma6MongoBinding,
  }).source.load({
    ...mongoSourceContext([schemaPath]),
    reportWarning: (warning) => warnings.push(warning),
  });
  expect(result.ok).toBe(true);
  return warnings;
}

const warningsOf = (caseName: string) =>
  warningsFrom(`${caseName}/schema.prisma`, join(fixturesDir, caseName, 'schema.prisma'));

async function warningsOfSchema(schema: string): Promise<readonly ContractSourceDiagnostic[]> {
  const directory = await mkdtemp(join(tmpdir(), 'prisma6-relations-'));
  try {
    const schemaPath = join(directory, 'schema.prisma');
    await writeFile(schemaPath, schema);
    return await warningsFrom('schema.prisma', schemaPath);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

const sharedFields = (indexes: string) => `datasource db {
  provider = "mongodb"
}

model User {
  id      String @id @default(auto()) @map("_id") @db.ObjectId
  orgId   String @db.ObjectId
  written Post[] @relation("author")
  edited  Post[] @relation("editor")
  joined  Post[] @relation("member")

  @@unique([orgId, id])
}

model Org {
  id    String @id @default(auto()) @map("_id") @db.ObjectId
  posts Post[]
}

model Post {
  id       String @id @default(auto()) @map("_id") @db.ObjectId
  orgId    String @db.ObjectId
  memberId String @db.ObjectId
  authorId String @db.ObjectId
  org      Org    @relation(fields: [orgId], references: [id])
  author   User   @relation("author", fields: [authorId], references: [id])
  editor   User   @relation("editor", fields: [authorId], references: [id])
  member   User   @relation("member", fields: [orgId, memberId], references: [orgId, id])
${indexes}
}
`;

describe('a Prisma 6 schema with relations no index serves', () => {
  it('gets one warning with the line to add for each, by the names of the schema', async () => {
    expect(await warningsOf('relations')).toEqual([
      {
        code: 'PSL.PRISMA6_MONGO_RELATION_WITHOUT_INDEX',
        severity: 'warning',
        sourceId: 'relations/schema.prisma',
        message: `No index serves some relations. A Prisma 8 include from the other side can then read the whole collection for each parent document. Add these lines to the Prisma 6 schema; its db push creates the indexes:
- @@index([authorId]) in model "Post", for Post.author
- @@index([coauthorId]) in model "Post", for Post.coauthor`,
      },
    ]);
  });

  it('gets one line for relations one index serves, and the lines it gives are accepted and leave no warning', async () => {
    const [warning, ...others] = await warningsOfSchema(sharedFields(''));
    const lines = warning?.message.split('\n').slice(1);

    expect({ lines, others }).toEqual({
      lines: [
        '- @@index([orgId, memberId]) in model "Post", for Post.org, Post.member',
        '- @@index([authorId]) in model "Post", for Post.author, Post.editor',
      ],
      others: [],
    });
    expect(
      await warningsOfSchema(sharedFields('@@index([orgId, memberId])\n  @@index([authorId])')),
    ).toEqual([]);
  });

  it('gets no warning when an index serves each relation', async () => {
    expect(await warningsOf('relations-indexed')).toEqual([]);
  });
});
