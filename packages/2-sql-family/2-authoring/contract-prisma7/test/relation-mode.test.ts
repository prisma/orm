import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import type { ContractSourceDiagnostic } from '@internal/config/config-types';
import { prisma7PostgresBinding } from '@internal/target-postgres/prisma7-binding';
import { PostgresContractSerializer } from '@internal/target-postgres/runtime';
import { join } from 'pathe';
import { describe, expect, it, onTestFinished } from 'vitest';
import { prisma7Contract } from '../src/provider';
import {
  fixtureSchemaText,
  fixturesDir,
  interpretSchemaText,
  interpretSchemaTextResult,
  postgresSourceContext,
  requiredCapabilities,
} from './support';

const fixtureRelations = `
  onDelete: Cascade: Post.author, Profile.user, Draft.author, Audit.user
  onDelete: Restrict: User.manager
  onUpdate: Restrict: User.manager, Profile.user
  onDelete: SetNull (the Prisma 7 default): Comment.author
  onDelete: Restrict (the Prisma 7 default): Comment.post
  onUpdate: Cascade (the Prisma 7 default): Post.author, Comment.author, Comment.post, Draft.author, Audit.user`;

function warningMessage(property: string, relations: string): string {
  return `${property} = "prisma": the database has no foreign keys, so the Prisma 7 client carries out onDelete and onUpdate itself. Prisma 8 does not. A delete or key change that Prisma 7 would refuse (Restrict) succeeds, and Cascade and SetNull change no related rows, so rows can be left pointing at a row that is gone. include then gives null for that row, even for a required relation. Before you delete a row or change its key through Prisma 8, check or change the related rows in your own code, in the same transaction. That still misses a row another transaction adds at the same time, which a foreign key would refuse. Relations:${relations}`;
}

async function loadWithWarnings(schemaPath: string): Promise<{
  readonly ok: boolean;
  readonly warnings: readonly ContractSourceDiagnostic[];
}> {
  const warnings: ContractSourceDiagnostic[] = [];
  const result = await prisma7Contract(schemaPath, {
    binding: prisma7PostgresBinding,
    requiredCapabilities,
  }).source.load({
    ...postgresSourceContext([schemaPath]),
    reportWarning: (warning) => warnings.push(warning),
  });
  return { ok: result.ok, warnings };
}

function warningsFor(text: string): readonly ContractSourceDiagnostic[] {
  const warnings: ContractSourceDiagnostic[] = [];
  interpretSchemaTextResult(text, undefined, undefined, undefined, undefined, (warning) =>
    warnings.push(warning),
  );
  return warnings;
}

function withoutForeignKeysAndHashes(text: string): unknown {
  const serialized = new PostgresContractSerializer().serializeContract(interpretSchemaText(text));
  return JSON.parse(
    JSON.stringify(serialized, (key, value: unknown) => {
      if (key === 'foreignKeys') return [];
      return key.endsWith('Hash') ? undefined : value;
    }),
  );
}

const parentAndChild = (datasourceLine: string, relation: string) => `datasource db {
  provider = "postgresql"
  ${datasourceLine}
}

model User {
  id    Int    @id
  posts Post[]
}

model Post {
  id       Int  @id
  authorId Int
  author   User @relation(${relation})
}
`;

describe('relationMode = "prisma"', () => {
  it.each([
    { caseName: 'relation-mode', property: 'relationMode', endColumn: 26 },
    { caseName: 'referential-integrity', property: 'referentialIntegrity', endColumn: 34 },
  ])(
    '$property warns once, at the property, with the actions of every relation',
    async ({ caseName, property, endColumn }) => {
      const { ok, warnings } = await loadWithWarnings(join(fixturesDir, caseName, 'schema.prisma'));
      expect(ok).toBe(true);
      expect(warnings).toEqual([
        {
          code: 'PSL.PRISMA7_REFERENTIAL_ACTIONS_NOT_APPLIED',
          severity: 'warning',
          message: warningMessage(property, fixtureRelations),
          sourceId: join(fixturesDir, caseName, 'schema.prisma'),
          span: {
            start: expect.objectContaining({ line: 3, column: 3 }),
            end: expect.objectContaining({ line: 3, column: endColumn }),
          },
        },
      ]);
    },
  );

  it('gives the contract of the same schema without the setting, less its foreign keys', () => {
    const text = fixtureSchemaText('relation-mode');
    const withForeignKeys = text.replace(/^ *relationMode.*\n/m, '');
    expect(withForeignKeys).not.toContain('relationMode');
    expect(JSON.stringify(interpretSchemaText(withForeignKeys))).toContain('post_written_by');

    expect(withoutForeignKeysAndHashes(text)).toEqual(withoutForeignKeysAndHashes(withForeignKeys));
  });

  it('locates the warning in the file of the datasource and lists the relations of every file', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'prisma7-relation-mode-'));
    onTestFinished(() => rmSync(directory, { recursive: true, force: true }));
    const schemaPath = join(directory, 'schema');
    mkdirSync(schemaPath);
    const files = {
      'comment.prisma': `model Comment {
  id     Int  @id
  postId Int
  post   Post @relation(fields: [postId], references: [id], onDelete: Cascade)
}
`,
      'datasource.prisma': `datasource db {
  provider = "postgresql"

  relationMode = "prisma"
}
`,
      'post.prisma': `model User {
  id    Int    @id
  posts Post[]
}

model Post {
  id       Int       @id
  authorId Int?
  author   User?     @relation(fields: [authorId], references: [id])
  comments Comment[]
}
`,
    };
    for (const [name, text] of Object.entries(files)) writeFileSync(join(schemaPath, name), text);

    const { ok, warnings } = await loadWithWarnings(schemaPath);
    expect(ok).toBe(true);
    expect(warnings).toEqual([
      {
        code: 'PSL.PRISMA7_REFERENTIAL_ACTIONS_NOT_APPLIED',
        severity: 'warning',
        message: warningMessage(
          'relationMode',
          `
  onDelete: Cascade: Comment.post
  onDelete: SetNull (the Prisma 7 default): Post.author
  onUpdate: Cascade (the Prisma 7 default): Comment.post, Post.author`,
        ),
        sourceId: join(schemaPath, 'datasource.prisma'),
        span: {
          start: expect.objectContaining({ line: 4, column: 3 }),
          end: expect.objectContaining({ line: 4, column: 26 }),
        },
      },
    ]);
  });

  it('lists Restrict for an optional relation when one of its foreign key fields is required', () => {
    expect(
      warningsFor(`datasource db {
  provider     = "postgresql"
  relationMode = "prisma"
}

model Place {
  country String
  city    String
  visits  Visit[]
  notes   Note[]

  @@id([country, city])
}

model Visit {
  id      Int     @id
  country String?
  city    String
  place   Place?  @relation(fields: [country, city], references: [country, city])
}

model Note {
  id      Int    @id
  country String
  city    String
  place   Place? @relation(fields: [country, city], references: [country, city]) @ignore
}
`).map(({ message }) => message),
    ).toEqual([
      warningMessage(
        'relationMode',
        `
  onDelete: Restrict (the Prisma 7 default): Visit.place, Note.place
  onUpdate: Cascade (the Prisma 7 default): Visit.place, Note.place`,
      ),
    ]);
  });

  it('does not report SetNull over a required field, which Prisma 7 itself refuses in this mode', () => {
    const text = parentAndChild(
      'relationMode = "prisma"',
      'fields: [authorId], references: [id], onDelete: SetNull',
    );
    expect(interpretSchemaTextResult(text).ok).toBe(true);
    expect(warningsFor(text).map(({ message }) => message)).toEqual([
      warningMessage(
        'relationMode',
        `
  onDelete: SetNull: Post.author
  onUpdate: Cascade (the Prisma 7 default): Post.author`,
      ),
    ]);
  });

  it.each([['relationMode = "foreignKeys"'], ['referentialIntegrity = "foreignKeys"'], ['']])(
    'keeps the foreign keys and does not warn with "%s"',
    (datasourceLine) => {
      const text = parentAndChild(datasourceLine, 'fields: [authorId], references: [id]');
      expect(JSON.stringify(interpretSchemaText(text))).toContain('"onDelete":"restrict"');
      expect(warningsFor(text)).toEqual([]);
    },
  );

  it('does not warn when no relation holds foreign key fields', () => {
    expect(
      warningsFor(`datasource db {
  provider     = "postgresql"
  relationMode = "prisma"
}

model Post {
  id   Int   @id
  tags Tag[]
}

model Tag {
  id    Int    @id
  posts Post[]
}
`),
    ).toEqual([]);
  });
});
