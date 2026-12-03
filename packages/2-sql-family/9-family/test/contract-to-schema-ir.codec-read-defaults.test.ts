import { type Contract, profileHash, type StorageHashBase } from '@internal/contract/types';
import type {
  AnyCodecDescriptor,
  CodecLookupWithDescriptors,
  DataType,
  DataTypeValue,
} from '@internal/framework-components/codec';
import {
  createDataTypeLookup,
  decimalTextEqualityKey,
  emptyCodecLookup,
} from '@internal/framework-components/codec';
import { UNBOUND_NAMESPACE_ID } from '@internal/framework-components/ir';
import { sqlDataType } from '@internal/sql-contract/data-type';
import { SqlStorage, type StorageColumn, type StorageTable } from '@internal/sql-contract/types';
import { structuredError } from '@internal/utils/structured-error';
import { applicationDomainOf } from '@repo/test-utils';
import { describe, expect, it } from 'vitest';
import { createTestSqlNamespace } from '../../1-core/contract/test/test-support';
import { contractToSchemaIR } from '../src/core/migrations/contract-to-schema-ir';

const decimalType = sqlDataType('test/decimal', {
  read: (json) => json,
  texts: [{ text: 'numeric', written: true }],
  equalityKey: decimalTextEqualityKey,
});
const textType = sqlDataType('test/text', {
  read: (json) => json,
  texts: [{ text: 'text', written: true }],
});

function withoutTrailingZeros(text: string): string {
  return text.includes('.') ? text.replace(/\.?0+$/, '') : text;
}

const scaleDroppingCodec = {
  fromDataTypeValue: (value: DataTypeValue) => {
    if (value.value === 'NaN') {
      throw structuredError('RUNTIME.DECODE_FAILED', 'the test decimal codec holds no NaN');
    }
    return withoutTrailingZeros(String(value.value));
  },
  toDataTypeValue: (input: string) => decimalType.valueFrom(input, {}),
};
const writtenFormCodec = {
  fromDataTypeValue: (value: DataTypeValue) => String(value.value),
  toDataTypeValue: (input: string) => decimalType.valueFrom(input, {}),
};
const upperCaseTextCodec = {
  fromDataTypeValue: (value: DataTypeValue) => String(value.value).toUpperCase(),
  toDataTypeValue: (input: string) => textType.valueFrom(input, {}),
};

const codecs: Readonly<
  Record<string, { dataType: DataType; codec: object; keepsWrittenForm?: true }>
> = {
  'test/decimal-value@1': { dataType: decimalType, codec: scaleDroppingCodec },
  'test/decimal-text@1': {
    dataType: decimalType,
    codec: writtenFormCodec,
    keepsWrittenForm: true,
  },
  'test/text-upper@1': { dataType: textType, codec: upperCaseTextCodec },
};

const codecLookup: CodecLookupWithDescriptors = {
  ...emptyCodecLookup,
  descriptorFor: (id) => {
    const entry = codecs[id];
    return entry === undefined
      ? undefined
      : ({
          codecId: id,
          dataType: entry.dataType.id,
          paramsSchema: undefined,
          ...(entry.keepsWrittenForm === undefined ? {} : { keepsWrittenForm: true }),
          factory: () => () => entry.codec,
        } as unknown as AnyCodecDescriptor);
  },
};

function column(codecId: string, overrides: Partial<StorageColumn>): StorageColumn {
  return {
    codecId,
    dataType: codecs[codecId]!.dataType.id,
    nullable: false,
    many: false,
    ...overrides,
  };
}

function defaultValuesOf(columns: Record<string, StorageColumn>) {
  const table: StorageTable = { columns, uniques: [], indexes: [], foreignKeys: [] };
  const storage = new SqlStorage({
    storageHash: 'test' as StorageHashBase<string>,
    namespaces: {
      [UNBOUND_NAMESPACE_ID]: createTestSqlNamespace({
        id: UNBOUND_NAMESPACE_ID,
        entries: { table: { T: table } },
      }),
    },
  });
  const contract: Contract<SqlStorage> = {
    target: 'postgres',
    targetFamily: 'sql',
    profileHash: profileHash('test'),
    storage,
    domain: applicationDomainOf({ models: {} }),
    roots: {},
    requiredCapabilities: [],
    extensions: {},
    meta: {},
  };
  const schema = contractToSchemaIR(contract, {
    annotationNamespace: 'pg',
    dataTypeLookup: createDataTypeLookup([decimalType, textType]),
    codecLookup,
  });
  const read = schema.tables['T']!.columns;
  return Object.fromEntries(Object.keys(columns).map((name) => [name, read[name]!.defaultValue]));
}

describe('a literal default the contract holds, as a schema check compares it', () => {
  it('is read through the column codec where the data type has an equality rule and the codec does not keep the written form', () => {
    expect(
      defaultValuesOf({
        value: column('test/decimal-value@1', { default: { kind: 'literal', value: '1.50' } }),
      }),
    ).toEqual({ value: decimalType.valueFrom('1.5', {}) });
  });

  it('is read element by element through the codec for a list column', () => {
    expect(
      defaultValuesOf({
        values: column('test/decimal-value@1', {
          many: { elementNullable: false },
          default: { kind: 'literal', value: ['1.50', '2'] },
        }),
      }),
    ).toEqual({ values: [decimalType.valueFrom('1.5', {}), decimalType.valueFrom('2', {})] });
  });

  it('keeps the form the data type reads where the codec keeps the written form', () => {
    expect(
      defaultValuesOf({
        text: column('test/decimal-text@1', { default: { kind: 'literal', value: '1.50' } }),
      }),
    ).toEqual({ text: decimalType.valueFrom('1.50', {}) });
  });

  it('keeps the form the data type reads where the data type has no equality rule', () => {
    expect(
      defaultValuesOf({
        status: column('test/text-upper@1', { default: { kind: 'literal', value: 'draft' } }),
      }),
    ).toEqual({ status: textType.valueFrom('draft', {}) });
  });

  it('keeps the form the data type reads for a default the codec refuses', () => {
    expect(
      defaultValuesOf({
        value: column('test/decimal-value@1', { default: { kind: 'literal', value: 'NaN' } }),
        values: column('test/decimal-value@1', {
          many: { elementNullable: false },
          default: { kind: 'literal', value: ['1.50', 'NaN'] },
        }),
      }),
    ).toEqual({
      value: decimalType.valueFrom('NaN', {}),
      values: [decimalType.valueFrom('1.50', {}), decimalType.valueFrom('NaN', {})],
    });
  });
});
