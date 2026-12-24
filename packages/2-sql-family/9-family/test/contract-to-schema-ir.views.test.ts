import { coreHash } from '@internal/contract/types';
import type { AnyCodecDescriptor, DataType } from '@internal/framework-components/codec';
import { createDataTypeLookup, emptyCodecLookup } from '@internal/framework-components/codec';
import { diffSchemas, issueLabel } from '@internal/framework-components/control';
import { sqlDataType } from '@internal/sql-contract/data-type';
import {
  SqlStorage,
  type StorageViewColumnInput,
  type StorageViewInput,
} from '@internal/sql-contract/types';
import { SqlSchemaIR, SqlViewColumnIR } from '@internal/sql-schema-ir/types';
import { createContract } from '@repo/test-utils';
import { type } from 'arktype';
import { describe, expect, it } from 'vitest';
import { createTestSqlNamespace } from '../../1-core/contract/test/test-support';
import { withoutUnreportedViewIssues } from '../src/core/diff/view-issues';
import {
  contractNamespaceToSchemaIR,
  contractToSchemaIR,
} from '../src/core/migrations/contract-to-schema-ir';

const timestamptz: DataType = sqlDataType('test/timestamptz', {
  read: (json) => json,
  params: type({ 'precision?': 'number.integer >= 0' }),
  paramKeys: { precision: 'optional' },
  texts: [
    { text: 'timestamptz', written: true },
    { text: 'timestamptz({precision})', written: true },
  ],
  normalize: (params) => (params.precision === undefined ? { ...params, precision: 6 } : params),
});

const lookups = {
  codecLookup: {
    ...emptyCodecLookup,
    descriptorFor: (codecId: string) =>
      ({ codecId, dataType: timestamptz.id }) as unknown as AnyCodecDescriptor,
  },
  dataTypeLookup: createDataTypeLookup([timestamptz]),
  annotationNamespace: 'test',
};

const column = (typeParams?: Record<string, unknown>): StorageViewColumnInput => ({
  dataType: timestamptz.id,
  codecId: 'test/zoned@1',
  nullable: false,
  ...(typeParams === undefined ? {} : { typeParams }),
});

type Views = Readonly<Record<string, StorageViewInput>>;

const storageOf = (namespaces: Readonly<Record<string, Views>>) =>
  new SqlStorage({
    storageHash: coreHash('test'),
    namespaces: Object.fromEntries(
      Object.entries(namespaces).map(([id, view]) => [
        id,
        createTestSqlNamespace({ id, entries: { table: {}, view } }),
      ]),
    ),
  });

const schemaOf = (views: Views): SqlSchemaIR =>
  contractNamespaceToSchemaIR(storageOf({ app: views }), 'app', lookups);

describe('the views of a contract in its schema tree', () => {
  it('have the parameters of the database type that the author states, and none for a parameter of the codec alone', () => {
    const { views } = schemaOf({
      visits: {
        columns: {
          bare: column(),
          stated: column({ precision: 3 }),
          codecOnly: column({ zone: 'UTC' }),
        },
        control: 'external',
      },
    });
    const columns = views?.['visits']?.columns ?? {};
    expect(
      Object.values(columns).map(({ name, typeText, storedTypeParams }) => [
        name,
        typeText,
        storedTypeParams,
      ]),
    ).toEqual([
      ['bare', 'timestamptz', undefined],
      ['stated', 'timestamptz(3)', { precision: 3 }],
      ['codecOnly', 'timestamptz', undefined],
    ]);
  });
});

describe('the views of several namespaces in one flat schema tree', () => {
  const view = { columns: { at: column() }, control: 'external' } as const;
  const flat = (namespaces: Readonly<Record<string, Views>>) =>
    contractToSchemaIR(createContract<SqlStorage>({ storage: storageOf(namespaces) }), lookups);

  it('are all in it', () => {
    expect(
      Object.keys(flat({ app: { visits: view }, audit: { events: view } }).views ?? {}),
    ).toEqual(['visits', 'events']);
  });

  it('are refused when two have one name', () => {
    expect(() => flat({ app: { visits: view }, audit: { visits: view } })).toThrow(
      expect.objectContaining({ code: 'CONTRACT.TABLE_AMBIGUOUS', meta: { view: 'visits' } }),
    );
  });
});

describe('the view issues verification reports', () => {
  const live = (name: string) =>
    new SqlViewColumnIR({ name, typeText: 'timestamptz', storedType: timestamptz });

  it('are one for a missing view, one for each column that differs, and none for what the contract does not declare', () => {
    const view = { columns: { at: column(), by: column() }, control: 'external' } as const;
    const expected = schemaOf({ missing: view, partial: view });
    const actual = new SqlSchemaIR({
      tables: {
        extra: { name: 'extra', columns: {}, foreignKeys: [], uniques: [], indexes: [] },
      },
      views: {
        partial: { name: 'partial', columns: { at: live('at'), more: live('more') } },
        undeclared: { name: 'undeclared', columns: { at: live('at') } },
      },
    });
    expect(
      withoutUnreportedViewIssues(diffSchemas(expected, actual)).map(
        (issue) => issueLabel(issue).split('. ')[0],
      ),
    ).toEqual([
      'missing: database/missing',
      'missing: database/partial/column:by',
      'extra: database/extra',
    ]);
  });
});
