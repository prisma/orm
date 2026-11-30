import type { CodecLookupWithDescriptors } from '@internal/framework-components/codec';
import type { TargetPackRef } from '@internal/framework-components/components';
import { InvariantError } from '@internal/utils/invariant-error';
import { describe, expect, it } from 'vitest';
import { createTestSqlNamespace } from '../../../1-core/contract/test/test-support';
import {
  type TestCodecConversions,
  testCodec,
  withTestTypes,
} from '../../../1-core/contract/test/test-type-lookups';
import { buildSqlContractFromDefinition } from '../src/contract-builder';
import { withDescriptors } from './with-descriptors';

const postgresTargetPack: TargetPackRef<'sql', 'postgres'> = {
  kind: 'target',
  id: 'postgres',
  familyId: 'sql',
  targetId: 'postgres',
  version: '0.0.1',
  defaultNamespaceId: 'public',
  authoring: {
    type: { Jsonb: { kind: 'typeConstructor', output: { codecId: 'pg/jsonb@1' } } },
    valueObjectStorageType: 'Jsonb',
  },
};

const refusingJsonb: CodecLookupWithDescriptors = withDescriptors({
  get: (id) =>
    id === 'pg/jsonb@1'
      ? testCodec(id, {
          toDataTypeValue: () => {
            throw new Error('Expected a Money value');
          },
        })
      : undefined,
  renderOutputTypeFor: () => undefined,
});

function lookupOf(codecs: Record<string, TestCodecConversions>): CodecLookupWithDescriptors {
  return withDescriptors({
    get: (id) => {
      const conversions = codecs[id];
      return conversions === undefined ? undefined : testCodec(id, conversions);
    },
    renderOutputTypeFor: () => undefined,
  });
}

function buildWithDefault(
  field: { readonly codecId: string; readonly value: unknown; readonly many?: boolean },
  codecLookup?: CodecLookupWithDescriptors,
) {
  return buildSqlContractFromDefinition(
    {
      warnings: undefined,
      target: postgresTargetPack,
      createNamespace: createTestSqlNamespace,
      models: [
        {
          modelName: 'Event',
          tableName: 'event',
          fields: [
            {
              many: false,
              fieldName: 'id',
              columnName: 'id',
              descriptor: { codecId: 'pg/int4@1' },
              nullable: false,
            },
            {
              many: false,
              fieldName: 'count',
              columnName: 'count',
              descriptor: { codecId: field.codecId },
              nullable: false,
              default: { kind: 'literal', value: field.value },
              ...(field.many === true ? { many: true, elementNullable: false } : {}),
            },
          ],
          id: { columns: ['id'] },
        },
      ],
    },
    ...withTestTypes(codecLookup),
  );
}

function storedDefault(contract: ReturnType<typeof buildWithDefault>): unknown {
  return Object.values(contract.storage.namespaces)[0]?.entries.table?.['event']?.columns['count']
    ?.default;
}

describe('a literal default on a column whose codec the lookup does not hold', () => {
  it('is refused, naming the field and the codec id', () => {
    expect(() => buildWithDefault({ codecId: 'app/counter@1', value: 1 }, lookupOf({}))).toThrow(
      expect.objectContaining({
        code: 'CONTRACT.DEFAULT_INVALID',
        message:
          'Field "Event.count" has a default, but no pack in the contract declares its codec "app/counter@1", so the default cannot be checked. List the pack that owns the codec in `extensions`.',
        meta: {
          modelName: 'Event',
          fieldName: 'count',
          codecId: 'app/counter@1',
          reason: 'codec-not-found',
        },
      }),
    );
  });

  it('is stored as authored when the build is given no lookup at all', () => {
    expect(storedDefault(buildWithDefault({ codecId: 'app/counter@1', value: 1 }))).toEqual({
      kind: 'literal',
      value: 1,
    });
  });
});

describe('a scalar default on a list field', () => {
  it('is refused, naming the field', () => {
    expect(() =>
      buildWithDefault(
        { codecId: 'pg/int8@1', value: 1n, many: true },
        lookupOf({ 'pg/int8@1': { toDataTypeValue: (value) => String(value) } }),
      ),
    ).toThrow(
      expect.objectContaining({
        code: 'CONTRACT.DEFAULT_INVALID',
        message:
          'Field "Event.count" is a list field, so its default is an array; received bigint. Call .many() before .default().',
        meta: {
          modelName: 'Event',
          fieldName: 'count',
          codecId: 'pg/int8@1',
          reason: 'list-default-not-array',
        },
      }),
    );
  });
});

describe('an internal error thrown while a default is encoded', () => {
  it('is rethrown unchanged', () => {
    const bug = new InvariantError('codec bug');
    expect(() =>
      buildWithDefault(
        { codecId: 'pg/int8@1', value: 1n },
        lookupOf({
          'pg/int8@1': {
            toDataTypeValue: () => {
              throw bug;
            },
          },
        }),
      ),
    ).toThrow(bug);
  });
});

describe('a literal default the codec refuses', () => {
  it('names the value-object field and carries the codec message', () => {
    expect(() =>
      buildSqlContractFromDefinition(
        {
          warnings: undefined,
          target: postgresTargetPack,
          createNamespace: createTestSqlNamespace,
          models: [
            {
              modelName: 'Invoice',
              tableName: 'invoice',
              fields: [
                {
                  many: false,
                  fieldName: 'id',
                  columnName: 'id',
                  descriptor: { codecId: 'pg/int4@1' },
                  nullable: false,
                },
                {
                  fieldName: 'total',
                  columnName: 'total',
                  valueObjectName: 'Money',
                  descriptor: { codecId: 'pg/jsonb@1' },
                  nullable: false,
                  default: { kind: 'literal', value: 'twelve' },
                },
              ],
              id: { columns: ['id'] },
            },
          ],
          valueObjects: [
            {
              name: 'Money',
              fields: [
                {
                  many: false,
                  fieldName: 'amount',
                  descriptor: { codecId: 'pg/int8@1' },
                  nullable: false,
                },
              ],
            },
          ],
        },
        ...withTestTypes(refusingJsonb),
      ),
    ).toThrow(
      expect.objectContaining({
        code: 'CONTRACT.DEFAULT_INVALID',
        message:
          'Field "Invoice.total" has a default that its codec refuses: Expected a Money value',
        meta: {
          modelName: 'Invoice',
          fieldName: 'total',
          codecId: 'pg/jsonb@1',
          reason: 'codec-refused-default',
        },
      }),
    );
  });
});
