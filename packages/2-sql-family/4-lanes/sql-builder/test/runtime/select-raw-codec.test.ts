import { validateSqlContractFully } from '@internal/sql-contract/validators';
import type { ExecutionContext } from '@internal/sql-relational-core/execution-context';
import { describe, expect, it } from 'vitest';
import { sql } from '../../src/runtime/sql';
import { contract as contractJson } from '../fixtures/contract';
import type { Contract } from '../fixtures/generated/contract';
import { booleanCodecDescriptors } from './boolean-codec-descriptors';

const sqlContract = validateSqlContractFully<Contract>(contractJson);
const registeredCodecIds = new Set(['pg/bool@1', 'pg/int4@1', 'pg/text@1', 'pg/timestamptz@1']);

function db() {
  return sql({
    context: {
      operations: {},
      codecs: {},
      codecDescriptors: {
        ...booleanCodecDescriptors,
        descriptorFor: (codecId: string) => (registeredCodecIds.has(codecId) ? {} : undefined),
      },
      queryOperations: { byCodecId: new Map(), byName: new Map(), fnsFallback: new Map() },
      aggregateDescriptors: { resolve: () => undefined, values: function* () {} },
      types: {},
      applyMutationDefaults: () => [],
      contract: sqlContract,
    } as unknown as ExecutionContext<typeof sqlContract>,
    rawCodecInferer: { inferCodec: () => 'pg/text@1' },
  });
}

describe('a raw projection with .returns()', () => {
  it('carries the codec it names', () => {
    const ast = db()
      .public.users.select('seenAt', (_f, fns) => fns.raw`now()`.returns('pg/timestamptz@1'))
      .buildAst();
    expect(ast.projection.map((item) => item.codec)).toEqual([{ codecId: 'pg/timestamptz@1' }]);
  });

  it('refuses a codec id the stack does not register', () => {
    expect(() =>
      db().public.users.select('seenAt', (_f, fns) => fns.raw`now()`.returns('pg/timestampz@1')),
    ).toThrow(
      expect.objectContaining({
        code: 'RUNTIME.CODEC_DESCRIPTOR_MISSING',
        message: "No codec descriptor registered for codecId 'pg/timestampz@1'.",
      }),
    );
  });
});
