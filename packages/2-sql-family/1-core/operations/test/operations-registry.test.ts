import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  createSqlOperationRegistry,
  reservedQueryOperationNames,
  type SqlOperationDescriptor,
} from '../src/sql-operations';

const extensionsDirectory = new URL('../../../../3-extensions/', import.meta.url);

/** The extensions this repository releases to SQL stacks, by directory name, which is each one's package id. */
const ourExtensionIds = readdirSync(extensionsDirectory).filter((directory) =>
  existsSync(new URL(`${directory}/src/exports/runtime.ts`, extensionsDirectory)),
);

const noopImpl = () => ({ returnType: { codecId: 'pg/bool@1', nullable: false } });

const descriptor = (overrides?: Partial<SqlOperationDescriptor>): SqlOperationDescriptor => ({
  self: { codecId: 'pg/vector@1' },
  impl: noopImpl,
  ...overrides,
});

const RENAME_ADVICE =
  'Compose only one of these packages, or rename the operation in one of them; an extension avoids this by giving its operations a prefix of its own.';

describe('SqlOperationRegistry', () => {
  it('keys operations by name and codec', () => {
    const registry = createSqlOperationRegistry();
    registry.register('cosineDistance', descriptor(), 'pgvector');
    registry.register('l2Distance', descriptor({ self: { traits: ['order'] } }), 'pgvector');

    const settled = registry.settle(
      [{ codecId: 'pg/int4@1', traits: ['equality', 'order'] }],
      'pgvector',
    );
    expect({
      byCodecId: [...settled.byCodecId].map(([codecId, ops]) => [codecId, [...ops.keys()]]),
      byName: [...settled.byName.keys()],
    }).toEqual({
      byCodecId: [
        ['pg/vector@1', ['cosineDistance']],
        ['pg/int4@1', ['l2Distance']],
      ],
      byName: ['cosineDistance', 'l2Distance'],
    });
  });

  it('lists the operations extensions provide apart from those of the target and its adapter', () => {
    const registry = createSqlOperationRegistry();
    const fromTarget = descriptor({ self: { codecId: 'pg/float8@1' } });
    const fromExtension = descriptor({ self: { codecId: 'acme/shape@1' } });
    registry.register('distance', fromTarget, 'postgres');
    registry.register('distance', fromExtension, 'acme');

    expect([...registry.settle([], 'postgres').fnsFallback]).toEqual([
      ['distance', [fromExtension]],
    ]);
  });

  it.each([
    ['pgvector', 'cosineDistance'],
    ['postgis', 'stDistance'],
  ])(
    "lists %s's operation %s, which it has in 8.0, beside an extension's of its name",
    (packId, name) => {
      const registry = createSqlOperationRegistry();
      const ours = descriptor({ self: { codecId: 'pg/geometry@1' } });
      const fromExtension = descriptor({ self: { codecId: 'acme/shape@1' } });
      registry.register(name, ours, packId);
      registry.register(name, fromExtension, 'acme');

      expect([...registry.settle([], 'postgres').fnsFallback]).toEqual([
        [name, [ours, fromExtension]],
      ]);
    },
  );

  it('finds the extensions this repository releases', () => {
    expect(ourExtensionIds).toEqual(
      expect.arrayContaining(['arktype-json', 'citext', 'pgvector', 'postgis', 'supabase']),
    );
  });

  it.each(ourExtensionIds)('finds the extension in directory %s under that id', (directory) => {
    const sourceDirectory = new URL(`${directory}/src/`, extensionsDirectory);
    const sources = readdirSync(sourceDirectory, { recursive: true, encoding: 'utf8' })
      .filter((file) => file.endsWith('.ts'))
      .map((file) => readFileSync(new URL(file, sourceDirectory), 'utf8'));
    expect(sources.some((source) => source.includes(`id: '${directory}'`))).toBe(true);
  });

  it.each(ourExtensionIds)(
    'leaves out an operation %s adds after 8.0, which gives way to an extension that has its name',
    (packId) => {
      const registry = createSqlOperationRegistry();
      const fromExtension = descriptor({ self: { codecId: 'acme/shape@1' } });
      registry.register('similarTo', descriptor(), packId);
      registry.register('similarTo', fromExtension, 'acme');

      expect([...registry.settle([], 'postgres').fnsFallback]).toEqual([
        ['similarTo', [fromExtension]],
      ]);
    },
  );

  const targetOperationNames = [
    'add',
    'divide',
    'fullTextHeadline',
    'fullTextMatches',
    'fullTextRank',
    'ilike',
    'integerDivide',
    'multiply',
    'phrasetoTsquery',
    'plaintoTsquery',
    'subtract',
    'toTsquery',
    'websearchToTsquery',
  ];
  const builtinNames = [...reservedQueryOperationNames].filter(
    (name) => !targetOperationNames.includes(name),
  );

  it.each(builtinNames)(
    'refuses an operation named %s from any package, the target included',
    (name) => {
      for (const packId of ['acme', 'postgres']) {
        expect(() => createSqlOperationRegistry().register(name, descriptor(), packId)).toThrow(
          expect.objectContaining({
            code: 'CONTRACT.PACK_CONTRIBUTION_INVALID',
            message: `Package "${packId}" provides the query operation "${name}", which is the name of a built-in function, field method or aggregate. Rename the operation in "${packId}"; an extension avoids this by giving its operations a prefix of its own.`,
            meta: { operation: name, packIds: [packId] },
          }),
        );
      }
    },
  );

  it.each(targetOperationNames)(
    "refuses an extension's operation named %s, a target operation of 8.0",
    (name) => {
      const registry = createSqlOperationRegistry();
      registry.register(name, descriptor(), 'acme');

      expect(() => registry.settle([], 'postgres')).toThrow(
        expect.objectContaining({
          code: 'CONTRACT.PACK_CONTRIBUTION_INVALID',
          message: `Package "acme" provides the query operation "${name}", which is the name of a query operation a SQL target has in 8.0. An extension must not provide an operation its target provides, so these names are kept for the targets: rename the operation in "acme"; an extension avoids this by giving its operations a prefix of its own.`,
          meta: { operation: name, packIds: ['acme'] },
        }),
      );
    },
  );

  it.each(targetOperationNames)("keeps the target's own operation named %s", (name) => {
    const registry = createSqlOperationRegistry();
    registry.register(name, descriptor({ self: { traits: ['textual'] } }), 'postgres');

    expect(registry.settle([], 'postgres').byName.get(name)).toHaveLength(1);
  });

  it.each(['__proto__', 'constructor', 'toString', 'valueOf', 'hasOwnProperty', 'then'])(
    'refuses an operation named %s, which every object or promise has',
    (name) => {
      expect(() => createSqlOperationRegistry().register(name, descriptor(), 'acme')).toThrow(
        expect.objectContaining({
          code: 'CONTRACT.PACK_CONTRIBUTION_INVALID',
          message: `Package "acme" provides the query operation "${name}", a name every JavaScript object or promise already has. Rename the operation in "acme"; an extension avoids this by giving its operations a prefix of its own.`,
        }),
      );
    },
  );

  it('refuses two operations for list fields with one name', () => {
    const registry = createSqlOperationRegistry();
    registry.register('contains', descriptor({ self: { many: true } }), 'postgres');
    registry.register('contains', descriptor({ self: { many: true } }), 'acme');

    expect(() => registry.settle([], 'postgres')).toThrow(
      expect.objectContaining({
        code: 'CONTRACT.PACK_CONTRIBUTION_INVALID',
        message: `Packages "postgres" and "acme" both provide the query operation "contains" for list fields. List fields can have only one operation with a name. ${RENAME_ADVICE}`,
        meta: { operation: 'contains', packIds: ['postgres', 'acme'] },
      }),
    );
  });

  it('refuses an operation without self beside another with its name', () => {
    const registry = createSqlOperationRegistry();
    registry.register('parse', descriptor({ self: { traits: ['textual'] } }), 'acme');
    registry.register('parse', { impl: noopImpl }, 'postgres');

    expect(() => registry.settle([], 'postgres')).toThrow(
      expect.objectContaining({
        code: 'CONTRACT.PACK_CONTRIBUTION_INVALID',
        message: `Packages "acme" and "postgres" both provide the query operation "parse". The one from "postgres" applies to no field, so it is called only as fns.parse and must have a name of its own. ${RENAME_ADVICE}`,
        meta: { operation: 'parse', packIds: ['acme', 'postgres'] },
      }),
    );
  });

  it('names one package once when it provides both operations', () => {
    const forLists = createSqlOperationRegistry();
    forLists.register('contains', descriptor({ self: { many: true } }), 'postgres');
    forLists.register('contains', descriptor({ self: { many: true } }), 'postgres');
    const unbound = createSqlOperationRegistry();
    unbound.register('parse', descriptor({ self: { traits: ['textual'] } }), 'postgres');
    unbound.register('parse', { impl: noopImpl }, 'postgres');

    expect(() => forLists.settle([], 'postgres')).toThrow(
      expect.objectContaining({
        message: `Package "postgres" provides the query operation "contains" twice for list fields. List fields can have only one operation with a name. Rename one of them in "postgres".`,
        meta: { operation: 'contains', packIds: ['postgres'] },
      }),
    );
    expect(() => unbound.settle([], 'postgres')).toThrow(
      expect.objectContaining({
        message: `Package "postgres" provides the query operation "parse" twice. One of them applies to no field, so it is called only as fns.parse and must have a name of its own. Rename one of them in "postgres".`,
        meta: { operation: 'parse', packIds: ['postgres'] },
      }),
    );
  });
});
