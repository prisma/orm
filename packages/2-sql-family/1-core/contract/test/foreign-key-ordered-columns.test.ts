import { asNamespaceId, UNBOUND_NAMESPACE_ID } from '@internal/contract/types';
import type { AuthoringWarning } from '@internal/framework-components/authoring';
import { type IndexColumn, nameOf } from '@internal/sql-schema-ir/naming';
import { createContract } from '@repo/test-utils';
import { describe, expect, it } from 'vitest';
import { col, fk, table } from '../src/factories';
import {
  declaredBackingObjectName,
  declaredIndexesServeForeignKey,
  type ForeignKeyAuthoringInput,
  materializeForeignKeysAndIndexes,
} from '../src/foreign-key-materialization';
import { deduplicateIndexes, type IndexCandidate } from '../src/index-deduplication';
import { lowerAuthoredIndex } from '../src/index-naming';
import { Index } from '../src/ir/sql-index';
import type { SqlStorage } from '../src/types';
import { validateStorageSemantics } from '../src/validators';

const namespaceId = asNamespaceId('public');
const DESC = (name: string): IndexColumn => ({ name, direction: 'desc' });

function foreignKey(
  columns: readonly string[],
  index: ForeignKeyAuthoringInput['index'],
): ForeignKeyAuthoringInput {
  return {
    source: { namespaceId, tableName: 'post', columns },
    target: { namespaceId, tableName: 'user', columns: ['id'] },
    constraint: true,
    index,
  };
}

function declared(
  columns: readonly IndexColumn[],
  names: {
    readonly map?: string;
    readonly name?: string;
    readonly unique?: boolean;
    readonly opclasses?: Readonly<Record<string, string>>;
  } = {},
): IndexCandidate {
  return {
    index: lowerAuthoredIndex('post', {
      columns,
      opclasses: names.opclasses,
      where: undefined,
      unique: names.unique,
      map: names.map,
      name: names.name,
      type: undefined,
      options: undefined,
    }),
    origin: names.map !== undefined || names.name !== undefined ? 'named' : 'unnamed',
  };
}

function materialize(
  foreignKeys: readonly ForeignKeyAuthoringInput[],
  declaredIndexes: readonly IndexCandidate[],
) {
  return materializeForeignKeysAndIndexes({
    tableName: 'post',
    foreignKeys,
    declaredIndexes,
    uniques: [],
    primaryKey: undefined,
    warnings: [],
    indexTypes: undefined,
  });
}

describe('a derived backing index beside a declared index with ordering', () => {
  it('is dropped for a declared index on exactly the foreign key columns', () => {
    const desc = declared([DESC('author_id')]);
    const result = materialize([foreignKey(['author_id'], true)], [desc]);
    expect(result.indexes).toEqual([desc.index]);
    expect(result.foreignKeys[0]?.index).toEqual({ name: nameOf(desc.index.naming) });
  });

  it('is dropped for a declared index with an operator class on exactly the foreign key columns', () => {
    const classed = declared(['author_id'], { opclasses: { author_id: 'text_pattern_ops' } });
    const result = materialize([foreignKey(['author_id'], true)], [classed]);
    expect(result.indexes).toEqual([classed.index]);
    expect(result.foreignKeys[0]?.index).toEqual({ name: nameOf(classed.index.naming) });
  });

  it('is dropped for a multi-column foreign key whose declared index orders one column', () => {
    const desc = declared(['author_id', { name: 'editor_id', nulls: 'first' }]);
    const result = materialize([foreignKey(['author_id', 'editor_id'], true)], [desc]);
    expect(result.indexes).toEqual([desc.index]);
  });

  it('is kept for a declared index with more columns than the foreign key', () => {
    const wider = declared([DESC('author_id'), 'created_at']);
    const result = materialize([foreignKey(['author_id'], true)], [wider]);
    expect(result.indexes.map((index) => index.columns)).toEqual([
      [DESC('author_id'), 'created_at'],
      ['author_id'],
    ]);
  });

  it('is kept for a declared index that leads with other columns', () => {
    const other = declared(['created_at', DESC('author_id')]);
    const result = materialize([foreignKey(['author_id'], true)], [other]);
    expect(result.indexes).toHaveLength(2);
  });

  it('names the first of two non-identical declared indexes on exactly its columns and keeps both', () => {
    const desc = declared([DESC('author_id')]);
    const descNullsLast = declared([{ name: 'author_id', direction: 'desc', nulls: 'last' }]);
    const result = materialize([foreignKey(['author_id'], true)], [desc, descNullsLast]);
    expect(result.indexes).toEqual([desc.index, descNullsLast.index]);
    expect(result.foreignKeys[0]?.index).toEqual({ name: nameOf(desc.index.naming) });
  });

  it('is served by a unique descending index on exactly its columns, with no derived index', () => {
    const unique = declared([DESC('author_id')], { unique: true });
    const result = materialize([foreignKey(['author_id'], true)], [unique]);
    expect(result.indexes).toEqual([unique.index]);
    expect(result.foreignKeys[0]?.index).toEqual({ name: nameOf(unique.index.naming) });
  });

  it('merges with an ascending declared index and leaves the descending one apart', () => {
    const asc = declared(['author_id']);
    const desc = declared([DESC('author_id')]);
    const result = materialize([foreignKey(['author_id'], true)], [desc, asc]);
    expect(result.indexes).toEqual([desc.index, asc.index]);
    expect(result.foreignKeys[0]?.index).toEqual({ name: nameOf(asc.index.naming) });
  });
});

describe('declared indexes that stay separate', () => {
  it('keeps a descending and an ascending index on the same columns as two indexes', () => {
    const asc = declared(['author_id']);
    const desc = declared([DESC('author_id')]);
    expect(materialize([], [asc, desc]).indexes).toEqual([asc.index, desc.index]);
  });

  it('keeps an unnamed index beside a unique index that orders the same columns differently', () => {
    const asc = declared(['author_id', 'created_at']);
    const unique = declared([DESC('author_id'), 'created_at'], { unique: true });
    expect(materialize([], [asc, unique]).indexes).toEqual([asc.index, unique.index]);
  });

  it('removes an unnamed index that a unique index with the same ordering serves', () => {
    const plain = declared(['author_id', 'created_at']);
    const unique = declared([{ name: 'author_id', direction: 'asc' }, 'created_at'], {
      unique: true,
    });
    expect(materialize([], [plain, unique]).indexes).toEqual([unique.index]);
  });

  it('merges two identical descending indexes', () => {
    const first = declared([DESC('author_id')]);
    const second = declared([DESC('author_id')]);
    expect(materialize([], [first, second]).indexes).toEqual([first.index]);
  });

  it('removes an unnamed descending index that a unique descending index serves', () => {
    const desc = declared([DESC('author_id')]);
    const unique = declared([DESC('author_id')], { unique: true });
    expect(materialize([], [desc, unique]).indexes).toEqual([unique.index]);
  });
});

describe('a declared index with ordering beside a key on its columns', () => {
  function deduplicate(
    indexes: readonly IndexCandidate[],
    keys: {
      readonly uniques?: readonly { readonly columns: readonly string[] }[];
      readonly primaryKey?: { readonly columns: readonly string[] };
    } = {},
  ) {
    const warnings: AuthoringWarning[] = [];
    const result = deduplicateIndexes({
      tableName: 'post',
      indexes,
      uniques: keys.uniques ?? [],
      primaryKey: keys.primaryKey,
      warnings,
    });
    return { indexes: result.indexes, warnings: warnings.map((warning) => warning.code) };
  }

  it('is kept with a redundancy warning when named and served by a unique descending index', () => {
    const named = declared([DESC('author_id')], { map: 'post_author_desc' });
    const unique = declared([DESC('author_id')], { unique: true });
    expect(deduplicate([named, unique])).toEqual({
      indexes: [named, unique],
      warnings: ['PN_INDEX_REDUNDANT'],
    });
  });

  it('is kept beside a unique constraint on the same columns', () => {
    const desc = declared([DESC('author_id')]);
    expect(deduplicate([desc], { uniques: [{ columns: ['author_id'] }] })).toEqual({
      indexes: [desc],
      warnings: [],
    });
  });

  it('is kept beside a primary key on the same columns', () => {
    const desc = declared([DESC('author_id')]);
    expect(deduplicate([desc], { primaryKey: { columns: ['author_id'] } })).toEqual({
      indexes: [desc],
      warnings: [],
    });
  });
});

describe('index: "<name>" naming an index with ordering', () => {
  it('is served by a descending index that starts with the foreign key columns', () => {
    const desc = declared([DESC('author_id')], { map: 'post_author_desc' });
    expect(materialize([foreignKey(['author_id'], 'post_author_desc')], [desc])).toEqual({
      foreignKeys: [expect.objectContaining({ index: { name: 'post_author_desc' } })],
      indexes: [desc.index],
    });
  });

  it('is served by an ordered index with more columns when the leading names match', () => {
    const wider = declared([DESC('author_id'), 'created_at'], { map: 'post_author_created' });
    expect(
      materialize([foreignKey(['author_id'], 'post_author_created')], [wider]).foreignKeys[0]
        ?.index,
    ).toEqual({ name: 'post_author_created' });
  });

  it('is refused when the ordered index leads with other columns', () => {
    const other = declared(['created_at', DESC('author_id')], { map: 'post_created_author' });
    expect(() => materialize([foreignKey(['author_id'], 'post_created_author')], [other])).toThrow(
      /do not start with the foreign key's columns/,
    );
  });
});

describe('what the declared indexes of a table serve', () => {
  const table = (...indexes: IndexCandidate[]) => ({
    indexes: indexes.map((candidate) => candidate.index),
    uniques: [],
    primaryKey: undefined,
  });

  it('count a descending index on exactly the foreign key columns as serving it', () => {
    expect(
      declaredIndexesServeForeignKey(['author_id'], table(declared([DESC('author_id')]))),
    ).toBe(true);
  });

  it('do not count a wider ordered index as serving it without a name', () => {
    expect(
      declaredIndexesServeForeignKey(['author_id'], table(declared([DESC('author_id'), 'x']))),
    ).toBe(false);
  });

  it('name a descending index that starts with the foreign key columns', () => {
    expect(
      declaredBackingObjectName(
        ['author_id'],
        table(declared([DESC('author_id'), 'created_at'], { map: 'post_author_created' })),
      ),
    ).toBe('post_author_created');
  });
});

describe('a stored foreign key backed by an index with ordering', () => {
  function storage(indexColumns: readonly IndexColumn[]) {
    return createContract<SqlStorage>({
      storage: {
        namespaces: {
          [UNBOUND_NAMESPACE_ID]: {
            id: UNBOUND_NAMESPACE_ID,
            kind: 'test-sql-namespace',
            entries: {
              table: {
                user: table({ id: col('pg/int4', 'pg/int4@1') }, { pk: { columns: ['id'] } }),
                post: table(
                  {
                    id: col('pg/int4', 'pg/int4@1'),
                    author_id: col('pg/int4', 'pg/int4@1'),
                    created_at: col('pg/int4', 'pg/int4@1'),
                  },
                  {
                    indexes: [
                      new Index({
                        naming: { kind: 'exact', name: 'post_author_desc' },
                        columns: indexColumns,
                        where: undefined,
                        unique: false,
                        type: undefined,
                        options: undefined,
                      }),
                    ],
                    fks: [
                      fk('post', ['author_id'], 'user', ['id'], {
                        index: { name: 'post_author_desc' },
                      }),
                    ],
                  },
                ),
              },
            },
          },
        },
      },
    }).storage;
  }

  it('is valid when the index starts with its columns by name', () => {
    expect(validateStorageSemantics(storage([DESC('author_id'), 'created_at']))).toEqual([]);
  });

  it('is invalid when the index leads with other columns', () => {
    expect(validateStorageSemantics(storage(['created_at', DESC('author_id')]))).toEqual([
      `Namespace "${UNBOUND_NAMESPACE_ID}" table "post": foreign key on columns [author_id] is indexed by "post_author_desc", but that index does not start with those columns`,
    ]);
  });
});
