import { mkdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { expandContractInputs } from '@internal/config-loader';
import { computeProfileHash } from '@internal/contract/hashing';
import type {
  CodecInstanceContext,
  CodecLookupWithDescriptors,
  DataTypeLookup,
  DataTypeValue,
} from '@internal/framework-components/codec';
import { dataTypeId } from '@internal/framework-components/codec';
import { sqlDataType } from '@internal/sql-contract/data-type';
import { prisma7PostgresBinding } from '@internal/target-postgres/prisma7-binding';
import { structuredError } from '@internal/utils/structured-error';
import { join } from 'pathe';
import { describe, expect, it } from 'vitest';
import { prisma7Contract } from '../src/provider';
import { postgresSourceContext } from './support';

const postgres = { binding: prisma7PostgresBinding };

/**
 * A stack whose text columns store a null default: their descriptor names a data type whose cast
 * from the written text returns null, and hands back a codec that reads null, so the reader builds
 * a contract the emit checks refuse. The column's codec is built from its descriptor, so the
 * descriptor's factory is what has to hand back the broken codec.
 */
const BROKEN_TEXT = dataTypeId('demo/broken-text');

const brokenText = sqlDataType(BROKEN_TEXT, {
  read: (json) => json,
  texts: [{ text: 'text', written: true }],
  casts: { 'pg/text': () => null },
});

function withTextDefaultsCastToNull(
  lookup: CodecLookupWithDescriptors,
): CodecLookupWithDescriptors {
  const descriptorFor = (id: string) => {
    const descriptor = lookup.descriptorFor(id);
    if (id !== 'pg/text@1' || descriptor === undefined) return descriptor;
    return Object.assign(Object.create(Object.getPrototypeOf(descriptor)), descriptor, {
      dataType: BROKEN_TEXT,
      factory: (params: unknown) => (ctx: CodecInstanceContext) => {
        const codec = descriptor.factory(params)(ctx);
        return Object.assign(Object.create(Object.getPrototypeOf(codec)), codec, {
          dataType: brokenText,
          fromDataTypeValue: (value: DataTypeValue) => value.value,
        });
      },
    });
  };
  return Object.assign(Object.create(Object.getPrototypeOf(lookup)), lookup, { descriptorFor });
}

function withBrokenTextType(lookup: DataTypeLookup): DataTypeLookup {
  return {
    get: (id) => (id === BROKEN_TEXT ? brokenText : lookup.get(id)),
    has: (id) => id === BROKEN_TEXT || lookup.has(id),
  };
}

function scratchDir(name: string): string {
  const dir = join(tmpdir(), `prisma7-provider-${name}-${process.pid}-${Date.now()}`);
  mkdirSync(dir, { recursive: true });
  return dir;
}

describe('prisma7Contract', () => {
  it('has only the fields every contract source can declare: format, inputs, parser options and a loader', () => {
    expect(Object.keys(prisma7Contract('prisma/schema.prisma', postgres).source).sort()).toEqual([
      'format',
      'inputs',
      'load',
      'parserOptions',
    ]);
  });

  it('declares the psl format, the input path, and the prisma-7 grammar', () => {
    expect(prisma7Contract('prisma/schema.prisma', postgres)).toMatchObject({
      source: {
        format: 'psl',
        inputs: ['prisma/schema.prisma'],
        parserOptions: { grammar: 'prisma-7' },
      },
    });
  });

  it('writes contract.json beside the schema file or directory, whatever either is named', () => {
    const outputOf = (path: string) => prisma7Contract(path, postgres).output;
    expect(outputOf('prisma/schema.prisma')).toBe('prisma/contract.json');
    expect(outputOf('prisma/schema-single.prisma')).toBe('prisma/contract.json');
    expect(outputOf('prisma/schema')).toBe('prisma/contract.json');
    expect(outputOf('prisma/models/')).toBe('prisma/contract.json');
    expect(outputOf('schema.prisma')).toBe('contract.json');
  });

  it('lets options.output override the default', () => {
    expect(
      prisma7Contract('prisma/schema.prisma', { ...postgres, output: 'out/c.json' }).output,
    ).toBe('out/c.json');
  });

  it('lists the capabilities of the stack it is loaded with, and the profile hash of that list', async () => {
    const schemaPath = join(scratchDir('capabilities'), 'schema.prisma');
    writeFileSync(
      schemaPath,
      'datasource db {\n  provider = "postgresql"\n}\nmodel Post {\n  id Int @id\n}\n',
    );
    const context = postgresSourceContext([schemaPath]);
    const result = await prisma7Contract(schemaPath, postgres).source.load(context);

    expect(
      result.ok
        ? {
            requiredCapabilities: result.value.requiredCapabilities,
            profileHash: result.value.profileHash,
          }
        : result.failure,
    ).toEqual({
      requiredCapabilities: context.capabilities,
      profileHash: computeProfileHash({
        target: 'postgres',
        targetFamily: 'sql',
        requiredCapabilities: context.capabilities,
      }),
    });
  });

  it('rejects a top-level model named like the default namespace', async () => {
    const schemaPath = join(scratchDir('default-namespace-name'), 'schema.prisma');
    writeFileSync(
      schemaPath,
      'datasource db {\n  provider = "postgresql"\n}\nmodel public {\n  id Int @id\n}\n',
    );
    const result = await prisma7Contract(schemaPath, postgres).source.load(
      postgresSourceContext([schemaPath]),
    );

    expect(
      result.ok ? [] : result.failure.diagnostics.map(({ code, message }) => [code, message]),
    ).toEqual([['PSL_DUPLICATE_DECLARATION', 'Duplicate declaration of "public"']]);
  });

  it('reads every .prisma file under a directory input, nested directories included, sorted by path', async () => {
    const dir = scratchDir('directory');
    writeFileSync(
      join(dir, 'b-models.prisma'),
      'model Post {\n  id Int\n  title String @map("post_title")\n}\n',
    );
    writeFileSync(
      join(dir, 'a-datasource.prisma'),
      'datasource db {\n  provider = "postgresql"\n}\n',
    );
    writeFileSync(join(dir, 'notes.txt'), 'model Ignored {\n  id Int\n}\n');
    mkdirSync(join(dir, 'nested', 'deep'), { recursive: true });
    writeFileSync(join(dir, 'nested', 'c.prisma'), 'model Nested {\n  id Int\n}\n');
    writeFileSync(join(dir, 'nested', 'deep', 'd.prisma'), 'model Deep {\n  id Int\n}\n');
    writeFileSync(join(dir, 'nested', 'deep', 'readme.md'), 'model NotPrisma {\n  id Int\n}\n');

    const config = prisma7Contract('prisma/schema', postgres);
    const result = await config.source.load(postgresSourceContext([dir]));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(Object.keys(result.value.domain.namespaces['public']?.models ?? {}).sort()).toEqual([
      'Deep',
      'Nested',
      'Post',
    ]);
  });

  it('keeps a directory input intact through the same resolution helper every assembly site uses', async () => {
    const dir = scratchDir('directory-through-assembly-site');
    writeFileSync(
      join(dir, 'datasource.prisma'),
      'datasource db {\n  provider = "postgresql"\n}\n',
    );
    writeFileSync(join(dir, 'a.prisma'), 'model A {\n  id Int\n}\n');
    writeFileSync(join(dir, 'b.prisma'), 'model B {\n  id Int\n}\n');
    writeFileSync(join(dir, 'c.prisma'), 'model C {\n  id Int\n}\n');

    // `dir` stands in for the absolute path the orm config schema would have
    // produced from a relative schema path resolved against the config
    // directory — expandContractInputs only ever sees already-absolute
    // patterns in production.
    const config = prisma7Contract(dir, postgres);
    const resolvedInputs = await expandContractInputs(config.source.inputs);
    expect(resolvedInputs).toEqual([dir]);

    const result = await config.source.load(postgresSourceContext(resolvedInputs));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(Object.keys(result.value.domain.namespaces['public']?.models ?? {}).sort()).toEqual([
      'A',
      'B',
      'C',
    ]);
  });

  it('names a nested file by its path under the directory in diagnostics', async () => {
    const dir = scratchDir('nested-diagnostic');
    writeFileSync(join(dir, 'schema.prisma'), 'datasource db {\n  provider = "postgresql"\n}\n');
    mkdirSync(join(dir, 'models'));
    writeFileSync(join(dir, 'models', 'broken.prisma'), 'model Broken {\n  id Int\n');

    const config = prisma7Contract('prisma/schema', postgres);
    const result = await config.source.load(postgresSourceContext([dir]));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.failure.diagnostics).toContainEqual(
      expect.objectContaining({
        code: 'PSL_UNTERMINATED_BLOCK',
        sourceId: 'prisma/schema/models/broken.prisma',
      }),
    );
  });

  it('reports a diagnostic with the file id when a file in the directory is malformed', async () => {
    const dir = scratchDir('malformed');
    writeFileSync(join(dir, 'schema.prisma'), 'datasource db {\n  provider = "postgresql"\n}\n');
    writeFileSync(join(dir, 'broken.prisma'), 'model Broken {\n  id Int\n');

    const config = prisma7Contract('prisma/schema', postgres);
    const result = await config.source.load(postgresSourceContext([dir]));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.failure.diagnostics).toContainEqual(
      expect.objectContaining({
        code: 'PSL_UNTERMINATED_BLOCK',
        sourceId: 'prisma/schema/broken.prisma',
      }),
    );
  });

  it('skips a directory whose name ends in .prisma, as Prisma 7 does', async () => {
    const dir = scratchDir('dot-prisma-directory');
    writeFileSync(
      join(dir, 'schema.prisma'),
      'datasource db {\n  provider = "postgresql"\n}\n\nmodel A {\n  id Int @id\n}\n',
    );
    mkdirSync(join(dir, 'extra.prisma'));

    const config = prisma7Contract('prisma/schema', postgres);
    const result = await config.source.load(postgresSourceContext([dir]));
    expect(result.ok).toBe(true);
  });

  it('reads .prisma files and directories reached through symbolic links', async () => {
    const shared = scratchDir('symlink-target');
    mkdirSync(join(shared, 'models'));
    writeFileSync(join(shared, 'b.prisma'), 'model B {\n  id Int @id\n}\n');
    writeFileSync(join(shared, 'models', 'c.prisma'), 'model C {\n  id Int @id\n}\n');
    const dir = scratchDir('symlinks');
    writeFileSync(
      join(dir, 'schema.prisma'),
      'datasource db {\n  provider = "postgresql"\n}\n\nmodel A {\n  id Int @id\n}\n',
    );
    symlinkSync(join(shared, 'b.prisma'), join(dir, 'b.prisma'));
    symlinkSync(join(shared, 'models'), join(dir, 'linked'));

    const config = prisma7Contract('prisma/schema', postgres);
    const result = await config.source.load(postgresSourceContext([dir]));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(Object.keys(result.value.domain.namespaces['public']?.models ?? {}).sort()).toEqual([
      'A',
      'B',
      'C',
    ]);
  });

  it('returns PSL.PRISMA7_SCHEMA_READ_FAILED at the input path when a directory holds no .prisma file', async () => {
    const dir = scratchDir('empty');
    writeFileSync(join(dir, 'notes.txt'), 'not a schema\n');

    const config = prisma7Contract('prisma/schema', postgres);
    const result = await config.source.load(postgresSourceContext([dir]));
    expect(result).toMatchObject({
      ok: false,
      failure: {
        diagnostics: [
          {
            code: 'PSL.PRISMA7_SCHEMA_READ_FAILED',
            sourceId: 'prisma/schema',
            message: 'The schema directory "prisma/schema" contains no .prisma file.',
          },
        ],
      },
    });
  });

  it('returns a structured error thrown while the contract is built as PSL.PRISMA7_CONTRACT_INVALID at the input path', async () => {
    const dir = scratchDir('contract-invalid');
    const schemaFile = join(dir, 'schema.prisma');
    writeFileSync(
      schemaFile,
      'datasource db {\n  provider = "postgresql"\n}\n\nmodel A {\n  id Int @id\n}\n',
    );
    const config = prisma7Contract('prisma/schema.prisma', {
      binding: {
        ...prisma7PostgresBinding,
        createNamespace: () => {
          throw structuredError('CONTRACT.VALIDATION_FAILED', 'the target rejected the namespace');
        },
      },
    });
    const result = await config.source.load(postgresSourceContext([schemaFile]));
    expect(result).toMatchObject({
      ok: false,
      failure: {
        diagnostics: [
          {
            code: 'PSL.PRISMA7_CONTRACT_INVALID',
            sourceId: 'prisma/schema.prisma',
            message:
              'This schema gives a contract that Prisma 8 rejects, and the Prisma 7 contract source has no specific diagnostic for the cause: the target rejected the namespace. This is a bug in Prisma ORM; please report it with this schema.',
          },
        ],
      },
    });
  });

  it('returns a contract that fails the checks contract emit runs as PSL.PRISMA7_CONTRACT_INVALID at the input path', async () => {
    const dir = scratchDir('contract-check-failed');
    const schemaFile = join(dir, 'schema.prisma');
    writeFileSync(
      schemaFile,
      'datasource db {\n  provider = "postgresql"\n}\n\nmodel A {\n  id   Int    @id\n  name String @default("x")\n}\n',
    );
    const context = postgresSourceContext([schemaFile]);
    const result = await prisma7Contract('prisma/schema.prisma', postgres).source.load({
      ...context,
      codecLookup: withTextDefaultsCastToNull(context.codecLookup),
      dataTypes: { ...context.dataTypes, lookup: withBrokenTextType(context.dataTypes.lookup) },
    });
    expect(result).toMatchObject({
      ok: false,
      failure: {
        diagnostics: [
          {
            code: 'PSL.PRISMA7_CONTRACT_INVALID',
            sourceId: 'prisma/schema.prisma',
            message:
              'This schema gives a contract that Prisma 8 rejects, and the Prisma 7 contract source has no specific diagnostic for the cause: Namespace "public" table "A" column "name" is NOT NULL but has a literal null default. This is a bug in Prisma ORM; please report it with this schema.',
          },
        ],
      },
    });
  });

  it('rethrows an error that is not structured, because it is a bug rather than a problem in the schema', async () => {
    const dir = scratchDir('unstructured-error');
    const schemaFile = join(dir, 'schema.prisma');
    writeFileSync(
      schemaFile,
      'datasource db {\n  provider = "postgresql"\n}\n\nmodel A {\n  id Int @id\n}\n',
    );
    const config = prisma7Contract('prisma/schema.prisma', {
      binding: {
        ...prisma7PostgresBinding,
        createNamespace: () => {
          throw new TypeError('broken namespace factory');
        },
      },
    });
    await expect(config.source.load(postgresSourceContext([schemaFile]))).rejects.toThrow(
      'broken namespace factory',
    );
  });

  it('returns PSL.PRISMA7_SCHEMA_READ_FAILED when the input does not exist', async () => {
    const config = prisma7Contract('prisma/missing.prisma', postgres);
    const result = await config.source.load(
      postgresSourceContext([join(scratchDir('missing'), 'missing.prisma')]),
    );
    expect(result).toMatchObject({
      ok: false,
      failure: {
        summary: 'Failed to read Prisma 7 schema at "prisma/missing.prisma"',
        diagnostics: [
          {
            code: 'PSL.PRISMA7_SCHEMA_READ_FAILED',
            message:
              'There is no file or directory at "prisma/missing.prisma". Fix the path passed to prisma7Schema() in prisma.config.ts.',
            sourceId: 'prisma/missing.prisma',
          },
        ],
      },
    });
  });
});
