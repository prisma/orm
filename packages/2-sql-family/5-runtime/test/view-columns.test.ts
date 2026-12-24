import { type Contract, coreHash, profileHash } from '@internal/contract/types';
import {
  type AnyCodecDescriptor,
  type CodecDescriptor,
  dataTypeId,
} from '@internal/framework-components/codec';
import { SqlStorage } from '@internal/sql-contract/types';
import type { SqlCodecInstanceContext } from '@internal/sql-relational-core/ast';
import { applicationDomainOf } from '@repo/test-utils';
import { type } from 'arktype';
import { describe, expect, it } from 'vitest';
import { createTestSqlNamespace } from '../../1-core/contract/test/test-support';
import { extractCodecIds, validateContractCodecMappings } from '../src/codecs/validation';
import type { SqlRuntimeExtensionDescriptor } from '../src/sql-context';
import { defineTestCodec } from './test-codec';
import { createStubAdapter, createTestContext } from './utils';

const seen: SqlCodecInstanceContext[] = [];

const vector = {
  codecId: 'test/vector@1',
  dataType: dataTypeId('test/vector'),
  traits: [],
  paramsSchema: type({ length: 'number > 0' }),
  isParameterized: true,
  factory: () => (ctx: SqlCodecInstanceContext) => {
    seen.push(ctx);
    return defineTestCodec({
      typeId: 'test/vector@1',
      toWire: (value: string) => value,
      fromWire: (wire: string) => wire,
    });
  },
} as unknown as CodecDescriptor<{ length: number }>;

const extension: SqlRuntimeExtensionDescriptor<'postgres'> = {
  kind: 'extension',
  id: 'vector-test',
  version: '0.0.1',
  familyId: 'sql',
  targetId: 'postgres',
  codecs: () => [vector as AnyCodecDescriptor],
  create: () => ({ familyId: 'sql', targetId: 'postgres' }),
};

/** A contract whose only column is on the view `doc_search`. */
function contractWithViewColumn(column: {
  readonly codecId: string;
  readonly typeParams?: Record<string, unknown>;
}): Contract<SqlStorage> {
  return {
    targetFamily: 'sql',
    target: 'postgres',
    profileHash: profileHash('test'),
    domain: applicationDomainOf({ models: {} }),
    roots: {},
    storage: new SqlStorage({
      storageHash: coreHash('test'),
      namespaces: {
        public: createTestSqlNamespace({
          id: 'public',
          entries: {
            view: {
              doc_search: {
                columns: {
                  embedding: { dataType: 'test/vector', nullable: false, ...column },
                },
                control: 'external',
              },
            },
          },
        }),
      },
    }),
    extensions: {},
    requiredCapabilities: [],
    meta: {},
  };
}

const contextFor = (contract: Contract<SqlStorage>) =>
  createTestContext(contract, createStubAdapter(), { extensions: [extension] });

const valid = { codecId: 'test/vector@1', typeParams: { length: 3 } };

describe('the columns of a view at startup', () => {
  it('need a registered codec', () => {
    expect(() => contextFor(contractWithViewColumn({ codecId: 'test/missing@1' }))).toThrow(
      expect.objectContaining({
        code: 'RUNTIME.CODEC_DESCRIPTOR_MISSING',
        meta: { table: 'doc_search', column: 'embedding', codecId: 'test/missing@1' },
      }),
    );
  });

  it('need the type parameters their codec requires', () => {
    expect(() => contextFor(contractWithViewColumn({ codecId: 'test/vector@1' }))).toThrow(
      expect.objectContaining({ code: 'RUNTIME.CODEC_PARAMETERIZATION_MISMATCH' }),
    );
  });

  it('need type parameters their codec accepts', () => {
    const contract = contractWithViewColumn({ ...valid, typeParams: { length: 0 } });
    expect(() => contextFor(contract)).toThrow(
      expect.objectContaining({ code: 'RUNTIME.TYPE_PARAMS_INVALID' }),
    );
  });

  it('are listed among the columns a codec is used at', () => {
    seen.length = 0;
    const { contractCodecs } = contextFor(contractWithViewColumn(valid));
    expect(seen).toEqual([
      {
        name: '<col:doc_search.embedding>',
        usedAt: [{ table: 'doc_search', column: 'embedding' }],
      },
    ]);
    expect(contractCodecs.forColumn('public', 'doc_search', 'embedding')).toBe(
      contractCodecs.forCodecRef(valid),
    );
  });

  it('count among the codecs a contract needs', () => {
    const contract = contractWithViewColumn(valid);
    expect(extractCodecIds(contract)).toEqual(new Set(['test/vector@1']));
    const nothingRegistered = {
      descriptorFor: () => undefined,
      codecRefForColumn: () => undefined,
      values: () => [].values(),
    };
    expect(() => validateContractCodecMappings(nothingRegistered, contract)).toThrow(
      expect.objectContaining({
        code: 'RUNTIME.CODEC_MISSING',
        message: expect.stringContaining('public.doc_search.embedding (test/vector@1)'),
      }),
    );
  });
});
