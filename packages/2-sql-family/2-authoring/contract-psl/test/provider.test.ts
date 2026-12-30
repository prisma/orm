import { Buffer } from 'node:buffer';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { applySpecifierDefaultControlPolicy } from '@internal/contract/apply-specifier-default-control-policy';
import type { Contract } from '@internal/contract/types';
import { EMPTY_GENERATOR_FUNCTIONS } from '@internal/framework-components/components';
import { hasPslInterpreter } from '@internal/psl-parser/interpret';
import { join } from 'pathe';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createTestSqlNamespace } from '../../../1-core/contract/test/test-support';
import { prismaContract } from '../src/exports/provider';
import {
  createPostgresTestContext,
  modelsOf,
  pgvectorAuthoringContributions,
  pgvectorExtensionPack,
  postgresTarget,
} from './fixtures';
import { sqlStorageFromSuccessfulSqlInterpretation } from './interpret-sql-contract-storage';
import { unboundTables } from './unbound-tables';

describe('prismaContract provider helper', () => {
  const originalCwd = process.cwd();
  const tempDirs: string[] = [];
  const baseOptions = {
    target: postgresTarget,
    createNamespace: createTestSqlNamespace,
    requiredCapabilities: ['db.returning'],
  } as const;

  afterEach(async () => {
    process.chdir(originalCwd);
    for (const dir of tempDirs) {
      await rm(dir, { recursive: true, force: true });
    }
    tempDirs.length = 0;
  });

  describe('source format discriminator', () => {
    it('tags the source as PSL', () => {
      const contract = prismaContract('./src/contract/schema.prisma', baseOptions);
      expect(contract.source.format).toBe('psl');
    });
  });

  describe('output derivation (TML-2461)', () => {
    it('derives output colocated with schema path when output is not provided', () => {
      const contract = prismaContract('./src/contract/schema.prisma', baseOptions);
      expect(contract.output).toBe('./src/contract/contract.json');
    });

    it('honours an explicit output over the derived default', () => {
      const contract = prismaContract('./src/contract/schema.prisma', {
        ...baseOptions,
        output: 'src/generated/contract.json',
      });
      expect(contract.output).toBe('src/generated/contract.json');
    });

    it('derives output for a non-"schema" filename by replacing the extension', () => {
      const contract = prismaContract('./prisma/main.prisma', baseOptions);
      expect(contract.output).toBe('./prisma/main.json');
    });

    it('does not rewrite filenames that merely end in "schema"', () => {
      const contract = prismaContract('./prisma/my-schema.prisma', baseOptions);
      expect(contract.output).toBe('./prisma/my-schema.json');
    });

    it('derives output from the static prefix directory of a glob', () => {
      const contract = prismaContract('./prisma/**/*.prisma', baseOptions);
      expect(contract.output).toBe('./prisma/contract.json');
    });

    it('derives output from the static prefix directory of a single-star glob', () => {
      const contract = prismaContract('./prisma/*.prisma', baseOptions);
      expect(contract.output).toBe('./prisma/contract.json');
    });

    it('derives a bare contract.json for a rootless glob', () => {
      const contract = prismaContract('**/*.prisma', baseOptions);
      expect(contract.output).toBe('contract.json');
    });

    it('derives the same output from a backslash-separated glob as its forward-slash twin', () => {
      const forwardSlash = prismaContract('./prisma/**/*.prisma', baseOptions);
      const backslash = prismaContract('.\\prisma\\**\\*.prisma', baseOptions);
      expect(backslash.output).toBe(forwardSlash.output);
      expect(backslash.output).toBe('./prisma/contract.json');
    });
  });

  describe('the data types of the stack it is loaded with', () => {
    it('reads a number default through the cast its column type declares', async () => {
      const tempDir = await mkdtemp(join(tmpdir(), 'psl-provider-data-types-'));
      tempDirs.push(tempDir);
      const schemaPath = join(tempDir, 'schema.prisma');
      await writeFile(
        schemaPath,
        `// use prisma-8

model Account {
  id      Int    @id
  balance BigInt @default(42)
}
`,
        'utf-8',
      );

      process.chdir(tempDir);
      const config = prismaContract('./schema.prisma', baseOptions);
      const result = await config.source.load(
        createPostgresTestContext({ resolvedInputs: [schemaPath] }),
      );

      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect(
        unboundTables(sqlStorageFromSuccessfulSqlInterpretation(result.value))['Account']?.columns[
          'balance'
        ]?.default,
      ).toEqual({ kind: 'literal', value: '42' });
    });
  });

  describe('defaultControlPolicy specifier precedence', () => {
    it('applies the specifier default when the interpreted contract omits one', async () => {
      const tempDir = await mkdtemp(join(tmpdir(), 'psl-provider-policy-'));
      tempDirs.push(tempDir);
      const schemaPath = join(tempDir, 'schema.prisma');
      await writeFile(
        schemaPath,
        `// use prisma-8
model User {
  id Int @id
}
`,
        'utf-8',
      );

      process.chdir(tempDir);
      const config = prismaContract('./schema.prisma', {
        ...baseOptions,
        defaultControlPolicy: 'external',
      });
      const result = await config.source.load(
        createPostgresTestContext({ resolvedInputs: [schemaPath] }),
      );

      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect(result.value.defaultControlPolicy).toBe('external');
    });

    it('leaves defaultControlPolicy unset when the specifier omits it', async () => {
      const tempDir = await mkdtemp(join(tmpdir(), 'psl-provider-policy-'));
      tempDirs.push(tempDir);
      const schemaPath = join(tempDir, 'schema.prisma');
      await writeFile(
        schemaPath,
        `// use prisma-8
model User {
  id Int @id
}
`,
        'utf-8',
      );

      process.chdir(tempDir);
      const config = prismaContract('./schema.prisma', baseOptions);
      const result = await config.source.load(
        createPostgresTestContext({ resolvedInputs: [schemaPath] }),
      );

      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect(result.value).not.toHaveProperty('defaultControlPolicy');
    });

    it('keeps an existing defaultControlPolicy on the loaded contract', () => {
      const loaded = {
        targetFamily: 'sql',
        target: 'postgres',
        defaultControlPolicy: 'managed',
      } as Contract;
      const applied = applySpecifierDefaultControlPolicy(loaded, 'external');
      expect(applied.defaultControlPolicy).toBe('managed');
    });
  });

  describe('given a valid schema', () => {
    it('returns contract config and emits SQL Contract from schema path', async () => {
      const tempDir = await mkdtemp(join(tmpdir(), 'psl-provider-'));
      tempDirs.push(tempDir);
      const schemaPath = join(tempDir, 'schema.prisma');
      await writeFile(
        schemaPath,
        `// use prisma-8
model User {
  id Int @id
  email String
}
`,
        'utf-8',
      );

      process.chdir(tempDir);
      const contract = prismaContract('./schema.prisma', {
        ...baseOptions,
        output: 'output/contract.json',
      });

      expect(contract.output).toBe('output/contract.json');
      expect(contract.source.inputs).toEqual(['./schema.prisma']);
      const result = await contract.source.load(
        createPostgresTestContext({ resolvedInputs: [schemaPath] }),
      );
      expect(result.ok).toBe(true);
      if (!result.ok) return;

      expect(result.value).toMatchObject({
        targetFamily: 'sql',
        target: 'postgres',
        storage: {
          namespaces: {
            public: {
              entries: {
                table: {
                  User: expect.any(Object),
                },
              },
            },
          },
        },
      });
    });

    it('resolves relative schema paths from configDir when cwd differs', async () => {
      const configDir = await mkdtemp(join(tmpdir(), 'psl-provider-config-'));
      const cwdDir = await mkdtemp(join(tmpdir(), 'psl-provider-cwd-'));
      tempDirs.push(configDir, cwdDir);
      const schemaPath = join(configDir, 'schema.prisma');
      await writeFile(
        schemaPath,
        `// use prisma-8
model User {
  id Int @id
  email String
}
`,
        'utf-8',
      );

      process.chdir(cwdDir);
      const contract = prismaContract('./schema.prisma', baseOptions);
      const result = await contract.source.load(
        createPostgresTestContext({ resolvedInputs: [schemaPath] }),
      );

      expect(result.ok).toBe(true);
      if (!result.ok) return;

      expect(result.value).toMatchObject({
        storage: {
          namespaces: {
            public: {
              entries: {
                table: {
                  User: expect.any(Object),
                },
              },
            },
          },
        },
      });
    });

    it('interprets relation backrelation lists and emits relation metadata', async () => {
      const tempDir = await mkdtemp(join(tmpdir(), 'psl-provider-'));
      tempDirs.push(tempDir);
      const schemaPath = join(tempDir, 'schema.prisma');
      await writeFile(
        schemaPath,
        `// use prisma-8
model User {
  id Int @id
  posts Post[]
}

model Post {
  id Int @id
  userId Int
  user User @relation(fields: [userId], references: [id])
}
`,
        'utf-8',
      );

      process.chdir(tempDir);
      const contract = prismaContract('./schema.prisma', baseOptions);
      const result = await contract.source.load(
        createPostgresTestContext({ resolvedInputs: [schemaPath] }),
      );
      expect(result.ok).toBe(true);
      if (!result.ok) return;

      const models = modelsOf(result.value) as Record<
        string,
        { relations?: Record<string, unknown> }
      >;
      expect(models['User']?.relations).toMatchObject({
        posts: {
          cardinality: '1:N',
          on: {
            localFields: ['id'],
            targetFields: ['userId'],
          },
        },
      });
      expect(models['Post']?.relations).toMatchObject({
        user: {
          cardinality: 'N:1',
          on: {
            localFields: ['userId'],
            targetFields: ['id'],
          },
        },
      });
    });
  });

  describe('given unsupported constructs in schema', () => {
    it('returns unsupported construct diagnostics with source span context', async () => {
      const tempDir = await mkdtemp(join(tmpdir(), 'psl-provider-'));
      tempDirs.push(tempDir);
      const schemaPath = join(tempDir, 'schema.prisma');
      await writeFile(
        schemaPath,
        `// use prisma-8
    model User {
      id Int @id
      things Unknown[]
    }
    `,
        'utf-8',
      );

      process.chdir(tempDir);
      const contract = prismaContract('./schema.prisma', {
        ...baseOptions,
        requiredCapabilities: ['db.scalarList'],
      });
      const result = await contract.source.load(
        createPostgresTestContext({ resolvedInputs: [schemaPath] }),
      );

      expect(result.ok).toBe(false);
      if (result.ok) return;

      expect(result.failure.summary).toBe('Schema has 1 error');
      expect(result.failure.diagnostics).toHaveLength(1);
      expect(result.failure.diagnostics).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            code: 'PSL_UNRESOLVED_REFERENCE',
            sourceId: schemaPath,
            message: expect.stringContaining('Unknown'),
            span: expect.objectContaining({
              start: expect.objectContaining({ line: 4 }),
            }),
          }),
        ]),
      );
    });

    it('returns diagnostics when navigation list fields declare unsupported attributes', async () => {
      const tempDir = await mkdtemp(join(tmpdir(), 'psl-provider-'));
      tempDirs.push(tempDir);
      const schemaPath = join(tempDir, 'schema.prisma');
      await writeFile(
        schemaPath,
        `// use prisma-8
model User {
  id Int @id
  posts Post[] @unique
}

model Post {
  id Int @id
  userId Int
  user User @relation(fields: [userId], references: [id])
}
`,
        'utf-8',
      );

      process.chdir(tempDir);
      const contract = prismaContract('./schema.prisma', baseOptions);
      const result = await contract.source.load(
        createPostgresTestContext({ resolvedInputs: [schemaPath] }),
      );

      expect(result.ok).toBe(false);
      if (result.ok) return;

      expect(result.failure.summary).toBe('PSL to SQL contract interpretation failed');
      expect(result.failure.diagnostics).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            code: 'PSL_UNSUPPORTED_FIELD_ATTRIBUTE',
            sourceId: schemaPath,
            message: expect.stringContaining('User.posts'),
            span: expect.objectContaining({
              start: expect.objectContaining({ line: 4 }),
            }),
          }),
        ]),
      );
    });
  });

  describe('given a syntactically invalid schema', () => {
    it('surfaces parse() diagnostics via the combined interpret path in one run', async () => {
      const tempDir = await mkdtemp(join(tmpdir(), 'psl-provider-'));
      tempDirs.push(tempDir);
      const schemaPath = join(tempDir, 'schema.prisma');
      await writeFile(
        schemaPath,
        `// use prisma-8
model User {
  id Int @id
`,
        'utf-8',
      );

      process.chdir(tempDir);
      const contract = prismaContract('./schema.prisma', baseOptions);
      const result = await contract.source.load(
        createPostgresTestContext({ resolvedInputs: [schemaPath] }),
      );

      expect(result.ok).toBe(false);
      if (result.ok) return;
      expect(result.failure.diagnostics).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            code: 'PSL_UNTERMINATED_BLOCK',
            sourceId: schemaPath,
            span: expect.objectContaining({
              start: expect.objectContaining({ line: expect.any(Number) }),
            }),
          }),
        ]),
      );
    });

    it('surfaces buildSymbolTable duplicate-declaration diagnostics via the combined path', async () => {
      const tempDir = await mkdtemp(join(tmpdir(), 'psl-provider-'));
      tempDirs.push(tempDir);
      const schemaPath = join(tempDir, 'schema.prisma');
      await writeFile(
        schemaPath,
        `// use prisma-8
model User {
  id Int @id
}
model User {
  id Int @id
}
`,
        'utf-8',
      );

      process.chdir(tempDir);
      const contract = prismaContract('./schema.prisma', baseOptions);
      const result = await contract.source.load(
        createPostgresTestContext({ resolvedInputs: [schemaPath] }),
      );

      expect(result.ok).toBe(false);
      if (result.ok) return;
      expect(result.failure.diagnostics).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            code: 'PSL_DUPLICATE_DECLARATION',
            sourceId: schemaPath,
          }),
        ]),
      );
    });

    it('surfaces BOTH a symbol-table error and an interpreter error in one combined run', async () => {
      const tempDir = await mkdtemp(join(tmpdir(), 'psl-provider-'));
      tempDirs.push(tempDir);
      const schemaPath = join(tempDir, 'schema.prisma');
      await writeFile(
        schemaPath,
        `// use prisma-8
model Dup {
  id Int @id
}
model Dup {
  id Int @id
}
model Other {
  id Int @id
  bad Mystery
}
`,
        'utf-8',
      );

      process.chdir(tempDir);
      const contract = prismaContract('./schema.prisma', baseOptions);
      const result = await contract.source.load(
        createPostgresTestContext({ resolvedInputs: [schemaPath] }),
      );

      expect(result.ok).toBe(false);
      if (result.ok) return;
      expect(result.failure.diagnostics.map((d) => d.code)).toEqual([
        'PSL_DUPLICATE_DECLARATION',
        'PSL_UNRESOLVED_REFERENCE',
      ]);
    });

    it('returns PSL_SCHEMA_READ_FAILED naming the file when it is not valid UTF-8', async () => {
      const tempDir = await mkdtemp(join(tmpdir(), 'psl-provider-utf8-'));
      tempDirs.push(tempDir);
      const schemaPath = join(tempDir, 'schema.prisma');
      await writeFile(
        schemaPath,
        Buffer.concat([
          Buffer.from('// use prisma-8\nmodel User {\n  id Int @id // invalid byte: ', 'utf-8'),
          Buffer.from([0x97]),
          Buffer.from('\n}\n', 'utf-8'),
        ]),
      );

      process.chdir(tempDir);
      const contract = prismaContract('./schema.prisma', baseOptions);
      const result = await contract.source.load(
        createPostgresTestContext({ resolvedInputs: [schemaPath] }),
      );

      expect(result.ok).toBe(false);
      if (result.ok) return;
      expect(result.failure).toMatchObject({
        summary: 'Failed to read Prisma schema files',
        diagnostics: [
          {
            code: 'PSL_SCHEMA_READ_FAILED',
            message: expect.stringContaining(schemaPath),
            sourceId: schemaPath,
          },
        ],
      });
    });

    it('refuses a folder given as the schema path, naming a glob to use instead', async () => {
      const tempDir = await mkdtemp(join(tmpdir(), 'psl-provider-folder-'));
      tempDirs.push(tempDir);
      const folder = join(tempDir, 'prisma');
      await mkdir(folder);
      await writeFile(join(folder, 'schema.prisma'), '// use prisma-8\n', 'utf-8');

      process.chdir(tempDir);
      const contract = prismaContract('./prisma', baseOptions);
      const result = await contract.source.load(
        createPostgresTestContext({ resolvedInputs: [folder] }),
      );

      expect(result.ok).toBe(false);
      if (result.ok) return;
      expect(result.failure).toEqual({
        summary: 'Failed to read Prisma schema files',
        diagnostics: [
          {
            code: 'PSL_SCHEMA_READ_FAILED',
            message: `${folder} is a folder. A Prisma 8 schema's path names a .prisma file or a glob: for the files in this folder, use './prisma/*.prisma'`,
            sourceId: folder,
          },
        ],
      });
    });

    it('reports only the read failure when the file carrying the directive is not valid UTF-8', async () => {
      const tempDir = await mkdtemp(join(tmpdir(), 'psl-provider-utf8-'));
      tempDirs.push(tempDir);
      const schemaPath = join(tempDir, 'schema.prisma');
      const draftPath = join(tempDir, 'draft.prisma');
      await writeFile(
        schemaPath,
        Buffer.concat([
          Buffer.from('// use prisma-8\nmodel User {\n  id Int @id // ', 'utf-8'),
          Buffer.from([0x97]),
          Buffer.from('\n}\n', 'utf-8'),
        ]),
      );
      await writeFile(draftPath, 'model Draft {\n  id Int @id\n}\n', 'utf-8');

      process.chdir(tempDir);
      const contract = prismaContract('./*.prisma', baseOptions);
      const result = await contract.source.load(
        createPostgresTestContext({ resolvedInputs: [schemaPath, draftPath] }),
      );

      expect(result.ok).toBe(false);
      if (result.ok) return;
      expect(result.failure.diagnostics.map((d) => d.code)).toEqual(['PSL_SCHEMA_READ_FAILED']);
    });

    it('loads the opted-in file when a file without the directive has an invalid byte', async () => {
      const tempDir = await mkdtemp(join(tmpdir(), 'psl-provider-utf8-'));
      tempDirs.push(tempDir);
      const schemaPath = join(tempDir, 'schema.prisma');
      const otherPath = join(tempDir, 'other.prisma');
      await writeFile(schemaPath, '// use prisma-8\nmodel User {\n  id Int @id\n}\n', 'utf-8');
      await writeFile(
        otherPath,
        Buffer.concat([Buffer.from('// notes: ', 'utf-8'), Buffer.from([0x97])]),
      );

      process.chdir(tempDir);
      const contract = prismaContract('./*.prisma', baseOptions);
      const result = await contract.source.load(
        createPostgresTestContext({ resolvedInputs: [schemaPath, otherPath] }),
      );

      expect(result.ok).toBe(true);
    });

    it('keeps a leading byte-order mark in the text it reads', async () => {
      const tempDir = await mkdtemp(join(tmpdir(), 'psl-provider-utf8-'));
      tempDirs.push(tempDir);
      const schemaPath = join(tempDir, 'schema.prisma');
      const text = '\uFEFF// use prisma-8\nmodel User {\n  id Int @id\n}\n';
      await writeFile(schemaPath, text, 'utf-8');

      process.chdir(tempDir);
      const contract = prismaContract('./schema.prisma', baseOptions);
      const { source } = contract;
      if (!hasPslInterpreter(source)) throw new Error('expected an interpret-capable source');
      const interpret = vi.spyOn(source, 'interpret');
      await source.load(createPostgresTestContext({ resolvedInputs: [schemaPath] }));

      expect(interpret.mock.calls[0]?.[0].sources.sourceFileNamed(schemaPath).text).toBe(text);
    });
  });

  describe('given namespaced extension constructors in schema', () => {
    it('reports an unresolved namespace-qualified type constructor', async () => {
      const tempDir = await mkdtemp(join(tmpdir(), 'psl-provider-'));
      tempDirs.push(tempDir);
      const schemaPath = join(tempDir, 'schema.prisma');
      await writeFile(
        schemaPath,
        `// use prisma-8
model Document {
  id Int @id
  embedding pgvector.Vector(length: 1536)
}
`,
        'utf-8',
      );

      process.chdir(tempDir);
      const contract = prismaContract('./schema.prisma', baseOptions);
      const result = await contract.source.load(
        createPostgresTestContext({ resolvedInputs: [schemaPath] }),
      );

      expect(result.ok).toBe(false);
      if (result.ok) return;

      expect(result.failure.summary).toBe('Schema has 1 error');
      expect(result.failure.diagnostics).toHaveLength(1);
      expect(result.failure.diagnostics).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            code: 'PSL_UNRESOLVED_REFERENCE',
            sourceId: schemaPath,
            message: 'Cannot find type "pgvector.Vector"',
            span: expect.objectContaining({
              start: expect.objectContaining({ line: 4 }),
            }),
          }),
        ]),
      );
    });

    it('interprets namespaced extension constructors when extension is composed', async () => {
      const tempDir = await mkdtemp(join(tmpdir(), 'psl-provider-'));
      tempDirs.push(tempDir);
      const schemaPath = join(tempDir, 'schema.prisma');
      await writeFile(
        schemaPath,
        `// use prisma-8
model Document {
  id Int @id
  embedding pgvector.Vector(length: 1536)
}
`,
        'utf-8',
      );

      process.chdir(tempDir);
      const contract = prismaContract('./schema.prisma', {
        ...baseOptions,
        composedExtensionPackRefs: [pgvectorExtensionPack],
      });
      const result = await contract.source.load(
        createPostgresTestContext({
          composedExtensions: ['pgvector'],
          authoringContributions: pgvectorAuthoringContributions,
          resolvedInputs: [schemaPath],
        }),
      );

      expect(result.ok).toBe(true);
      if (!result.ok) return;
      const storage = sqlStorageFromSuccessfulSqlInterpretation(result.value);
      expect(unboundTables(storage)).toMatchObject({
        Document: {
          columns: {
            embedding: {
              codecId: 'pg/vector@1',
              typeParams: { length: 1536 },
            },
          },
        },
      });
      expect(result.value.extensions).toMatchObject({
        pgvector: {
          version: pgvectorExtensionPack.version,
        },
      });
    });
  });

  describe('given unsupported legacy extension attributes in schema', () => {
    it('returns unsupported attribute diagnostics even when the extension is composed', async () => {
      const tempDir = await mkdtemp(join(tmpdir(), 'psl-provider-'));
      tempDirs.push(tempDir);
      const schemaPath = join(tempDir, 'schema.prisma');
      await writeFile(
        schemaPath,
        `// use prisma-8
types {
  Embedding1536 = Bytes @pgvector.column(length: 1536)
}

model Document {
  id Int @id
  embedding Embedding1536
}
`,
        'utf-8',
      );

      process.chdir(tempDir);
      const contract = prismaContract('./schema.prisma', {
        ...baseOptions,
        composedExtensionPackRefs: [pgvectorExtensionPack],
      });
      const result = await contract.source.load(
        createPostgresTestContext({
          composedExtensions: ['pgvector'],
          authoringContributions: pgvectorAuthoringContributions,
          resolvedInputs: [schemaPath],
        }),
      );

      expect(result.ok).toBe(false);
      if (result.ok) return;

      expect(result.failure.summary).toBe('PSL to SQL contract interpretation failed');
      expect(result.failure.diagnostics).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            code: 'PSL_UNSUPPORTED_NAMED_TYPE_ATTRIBUTE',
            sourceId: schemaPath,
            message: expect.stringContaining('pgvector.column'),
          }),
        ]),
      );
    });
  });

  describe('given supported default functions in schema', () => {
    it('maps function defaults to execution or storage defaults', async () => {
      const tempDir = await mkdtemp(join(tmpdir(), 'psl-provider-'));
      tempDirs.push(tempDir);
      const schemaPath = join(tempDir, 'schema.prisma');
      await writeFile(
        schemaPath,
        `// use prisma-8
model User {
  id Int @id
  cuid2 String @onCreate(cuid(2))
  uuidV7 String @onCreate(uuid(7))
  nanoid16 String @onCreate(nanoid(16))
  dbExpr String @default(sql\`gen_random_uuid()\`)
}
`,
        'utf-8',
      );

      process.chdir(tempDir);
      const contract = prismaContract('./schema.prisma', baseOptions);
      const result = await contract.source.load(
        createPostgresTestContext({ resolvedInputs: [schemaPath] }),
      );

      expect(result.ok).toBe(true);
      if (!result.ok) return;

      expect(result.value.execution).toMatchObject({
        mutations: {
          defaults: [
            {
              ref: { namespace: 'public', entry: 'User', field: 'cuid2' },
              onCreate: { kind: 'generator', id: 'cuid2' },
            },
            {
              ref: { namespace: 'public', entry: 'User', field: 'nanoid16' },
              onCreate: { kind: 'generator', id: 'nanoid', params: { size: 16 } },
            },
            {
              ref: { namespace: 'public', entry: 'User', field: 'uuidV7' },
              onCreate: { kind: 'generator', id: 'uuidv7' },
            },
          ],
        },
      });
      expect(result.value.storage).toMatchObject({
        namespaces: {
          public: {
            entries: {
              table: {
                User: {
                  columns: {
                    dbExpr: {
                      default: {
                        kind: 'function',
                        expression: 'gen_random_uuid()',
                      },
                    },
                  },
                },
              },
            },
          },
        },
      });
    });
  });

  describe('given unsupported default functions', () => {
    it('returns actionable default function diagnostics with spans', async () => {
      const tempDir = await mkdtemp(join(tmpdir(), 'psl-provider-'));
      tempDirs.push(tempDir);
      const schemaPath = join(tempDir, 'schema.prisma');
      await writeFile(
        schemaPath,
        `// use prisma-8
model User {
  id Int @id
  cuidValue String @onCreate(cuid())
}
`,
        'utf-8',
      );

      process.chdir(tempDir);
      const contract = prismaContract('./schema.prisma', baseOptions);
      const result = await contract.source.load(
        createPostgresTestContext({ resolvedInputs: [schemaPath] }),
      );

      expect(result.ok).toBe(false);
      if (result.ok) return;

      expect(result.failure.summary).toBe('PSL to SQL contract interpretation failed');
      expect(result.failure.diagnostics).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            code: 'PSL_INVALID_ATTRIBUTE_SYNTAX',
            sourceId: schemaPath,
            span: expect.objectContaining({
              start: expect.objectContaining({ line: 4 }),
            }),
          }),
        ]),
      );
    });
  });

  describe('given provider inputs without assembled mutation defaults', () => {
    it('rejects a default function call as invalid syntax when the registry is empty', async () => {
      const tempDir = await mkdtemp(join(tmpdir(), 'psl-provider-'));
      tempDirs.push(tempDir);
      const schemaPath = join(tempDir, 'schema.prisma');
      await writeFile(
        schemaPath,
        `// use prisma-8
model User {
  id Int @id
  externalId String @default(uuid())
}
`,
        'utf-8',
      );

      process.chdir(tempDir);
      const contract = prismaContract('./schema.prisma', baseOptions);
      const result = await contract.source.load(
        createPostgresTestContext({
          controlMutationDefaults: {
            defaultFunctionRegistry: new Map(),
            generatorDescriptors: [],
          },
          generatorFunctions: EMPTY_GENERATOR_FUNCTIONS,
          resolvedInputs: [schemaPath],
        }),
      );

      expect(result.ok).toBe(false);
      if (result.ok) return;
      expect(result.failure.diagnostics).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            code: 'PSL_INVALID_ATTRIBUTE_SYNTAX',
            message: expect.stringContaining('Expected one of'),
          }),
        ]),
      );
    });
  });

  describe('given a broken codec configuration', () => {
    it('returns diagnostics when a field uses a type with no registered constructor', async () => {
      const tempDir = await mkdtemp(join(tmpdir(), 'psl-provider-'));
      tempDirs.push(tempDir);
      const schemaPath = join(tempDir, 'schema.prisma');
      await writeFile(
        schemaPath,
        '// use prisma-8\nmodel User {\n  id Int @id\n  data Bytes\n}\n',
        'utf-8',
      );

      process.chdir(tempDir);
      const contract = prismaContract('./schema.prisma', baseOptions);

      const result = await contract.source.load(
        createPostgresTestContext({
          authoringContributions: {
            dataTypes: {},
            type: {
              Int: {
                kind: 'typeConstructor',
                output: { codecId: 'pg/int4@1' },
              },
            },
            entityTypes: {},
            pslBlockDescriptors: {},
            modelAttributes: {},
            attributeSpecs: { model: {}, field: {} },
          },
          pslDiagnostics: undefined,
          resolvedInputs: [schemaPath],
        }),
      );
      expect(result.ok).toBe(false);
      if (result.ok) return;
      expect(result.failure.diagnostics).toHaveLength(1);
      expect(result.failure.diagnostics.map(({ code, message }) => ({ code, message }))).toEqual([
        { code: 'PSL_UNRESOLVED_REFERENCE', message: 'Cannot find type "Bytes"' },
      ]);
    });
  });

  describe('scalar derivation from the unified namespace', () => {
    it('resolves base scalars from top-level zero-arg constructors', async () => {
      const tempDir = await mkdtemp(join(tmpdir(), 'psl-provider-'));
      tempDirs.push(tempDir);
      const schemaPath = join(tempDir, 'schema.prisma');
      await writeFile(
        schemaPath,
        '// use prisma-8\nmodel User {\n  id Int @id\n  name String\n}\n',
        'utf-8',
      );

      process.chdir(tempDir);
      const contract = prismaContract('./schema.prisma', baseOptions);
      const result = await contract.source.load(
        createPostgresTestContext({
          resolvedInputs: [schemaPath],
        }),
      );

      expect(result.ok).toBe(true);
      if (!result.ok) return;
      const storage = sqlStorageFromSuccessfulSqlInterpretation(result.value);
      expect(unboundTables(storage)).toMatchObject({
        User: {
          columns: {
            id: { codecId: 'pg/int4@1' },
            name: { codecId: 'pg/text@1' },
          },
        },
      });
    });
  });

  describe('given a missing schema file', () => {
    it('returns PSL_SCHEMA_READ_FAILED diagnostics when schema file is missing', async () => {
      const tempDir = await mkdtemp(join(tmpdir(), 'psl-provider-'));
      tempDirs.push(tempDir);
      const missingSchemaPath = join(tempDir, 'missing.prisma');

      process.chdir(tempDir);
      const contract = prismaContract('./missing.prisma', baseOptions);
      const result = await contract.source.load(
        createPostgresTestContext({ resolvedInputs: [missingSchemaPath] }),
      );

      expect(result.ok).toBe(false);
      if (result.ok) return;

      expect(result.failure.summary).toBe('Failed to read Prisma schema files');
      expect(result.failure.diagnostics).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            code: 'PSL_SCHEMA_READ_FAILED',
            sourceId: missingSchemaPath,
          }),
        ]),
      );
    });
  });
});
