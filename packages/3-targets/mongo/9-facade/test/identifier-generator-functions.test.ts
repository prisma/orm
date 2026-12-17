import mongoAdapter from '@internal/adapter-mongo/control';
import mongoDriver from '@internal/driver-mongo/control';
import { mongoFamilyDescriptor } from '@internal/family-mongo/control';
import { createControlStack } from '@internal/framework-components/control';
import { interpretPslDocumentToMongoContract } from '@internal/mongo-contract-psl';
import { mongoContextInput } from '@internal/mongo-contract-psl/test';
import { withSeedDiagnostics } from '@internal/psl-parser/interpret';
import { bindPslSchema, contractSourceContextFromControlStack } from '@internal/psl-parser/test';
import { mongoTargetDescriptor } from '@internal/target-mongo/control';
import { describe, expect, it } from 'vitest';

const stack = createControlStack({
  family: mongoFamilyDescriptor,
  target: mongoTargetDescriptor,
  adapter: mongoAdapter,
  driver: mongoDriver,
});

function interpret(fields: string) {
  const context = contractSourceContextFromControlStack(stack, { reportWarning: () => {} });
  const bound = bindPslSchema(
    `model Post {
  id ObjectId @id @map("_id")
${fields}
}`,
    { sourceId: 'schema.prisma', context },
  );
  return withSeedDiagnostics(
    interpretPslDocumentToMongoContract({
      documents: bound.documents,
      sources: bound.sources,
      symbolTable: bound.symbolTable,
      binder: bound.binder,
      ...mongoContextInput(bound.context),
    }),
    bound.seedDiagnostics,
  );
}

describe('identifier generator functions on a MongoDB String field', () => {
  it('lower each call to its generator', () => {
    const result = interpret(`  a String @onCreate(uuid())
  b String @onCreate(uuid(7))
  c String @onCreate(cuid(2))
  d String @onCreate(ulid())
  e String @onCreate(ksuid())
  f String @onCreate(nanoid())
  g String @onCreate(nanoid(10))`);
    if (!result.ok) throw new Error(JSON.stringify(result.failure.diagnostics));
    expect(
      result.value.execution?.mutations.defaults.map(({ ref, onCreate }) => [ref.field, onCreate]),
    ).toEqual([
      ['a', { kind: 'generator', id: 'uuidv4' }],
      ['b', { kind: 'generator', id: 'uuidv7' }],
      ['c', { kind: 'generator', id: 'cuid2' }],
      ['d', { kind: 'generator', id: 'ulid' }],
      ['e', { kind: 'generator', id: 'ksuid' }],
      ['f', { kind: 'generator', id: 'nanoid' }],
      ['g', { kind: 'generator', id: 'nanoid', params: { size: 10 } }],
    ]);
  });

  it('refuse an argument the function does not take', () => {
    const result = interpret('  a String @onCreate(uuid(5))');
    expect(
      result.ok ? [] : result.failure.diagnostics.map(({ code, message }) => ({ code, message })),
    ).toEqual([
      { code: 'PSL_INVALID_GENERATOR_ARGUMENT', message: 'uuid: version must be 4 or 7, got 5' },
    ]);
  });
});
