import { buildSymbolTable, createBinder } from '@internal/psl-parser';
import { hasPslInterpreter } from '@internal/psl-parser/interpret';
import { parse } from '@internal/psl-parser/syntax';
import { describe, expect, it } from 'vitest';
import { createTestSqlNamespace } from '../../../1-core/contract/test/test-support';
import { prismaContract, rebuildOfSourceGivenNoCapabilities } from '../src/exports/provider';
import { createPostgresTestContext, postgresTarget } from './fixtures';

const schema = `// use prisma-8
model User {
  id Int @id
}
`;

function interpretWith(capabilities?: readonly string[]) {
  return interpretSource(
    prismaContract('./schema.prisma', {
      target: postgresTarget,
      createNamespace: createTestSqlNamespace,
      ...(capabilities === undefined ? {} : { requiredCapabilities: capabilities }),
    }).source,
  );
}

function interpretSource(source: ReturnType<typeof prismaContract>['source']) {
  if (!hasPslInterpreter(source)) throw new Error('expected an interpret-capable source');
  const context = createPostgresTestContext();
  const { document, sources } = parse(schema, './schema.prisma');
  const { symbolTable } = buildSymbolTable({
    documents: [document],
    sources,
    defaultNamespaceId: 'public',
  });
  const { binder } = createBinder({ capabilityMixins: [], symbolTable, sources, context });
  const result = source.interpret({ documents: [document], sources, symbolTable, binder }, context);
  if (!result.ok) throw new Error(result.failure.summary);
  return result.value.requiredCapabilities;
}

describe('prismaContract capabilities', () => {
  it('writes no capabilities when given none', () => {
    expect(interpretWith()).toEqual([]);
  });

  it('writes the capabilities it is given, and none of the stack, sorted', () => {
    expect(interpretWith(['db.returning', 'conn.interactiveTransactions', 'conn.batch'])).toEqual([
      'conn.batch',
      'conn.interactiveTransactions',
      'db.returning',
    ]);
  });
});

describe('the record of sources given no capabilities', () => {
  const sourceWith = (capabilities?: readonly string[]) =>
    prismaContract('./schema.prisma', {
      target: postgresTarget,
      createNamespace: createTestSqlNamespace,
      ...(capabilities === undefined ? {} : { requiredCapabilities: capabilities }),
    }).source;

  it.each([
    ['no requiredCapabilities option', undefined, true],
    ['an empty list', [], false],
  ])('records a source given %s: %s', (_, capabilities, recorded) => {
    expect(rebuildOfSourceGivenNoCapabilities(sourceWith(capabilities)) !== undefined).toBe(
      recorded,
    );
  });

  it('records how to build the source again with a list', () => {
    const rebuild = rebuildOfSourceGivenNoCapabilities(sourceWith(undefined));
    if (rebuild === undefined) throw new Error('expected the source to be recorded');
    const rebuilt = rebuild(['db.returning']);
    expect({
      requiredCapabilities: interpretSource(rebuilt.source),
      recorded: rebuildOfSourceGivenNoCapabilities(rebuilt.source) !== undefined,
    }).toEqual({ requiredCapabilities: ['db.returning'], recorded: false });
  });
});
