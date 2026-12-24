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
import { type } from 'arktype';
import { describe, expect, it } from 'vitest';
import { createTestSqlNamespace } from '../../1-core/contract/test/test-support';
import { withoutUnreportedViewIssues } from '../src/core/diff/view-issues';
import { contractNamespaceToSchemaIR } from '../src/core/migrations/contract-to-schema-ir';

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

function schemaOf(views: Readonly<Record<string, StorageViewInput>>): SqlSchemaIR {
  const storage = new SqlStorage({
    storageHash: 'test' as never,
    namespaces: { app: createTestSqlNamespace({ id: 'app', entries: { table: {}, view: views } }) },
  });
  return contractNamespaceToSchemaIR(storage, 'app', lookups);
}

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
