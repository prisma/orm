import { buildSymbolTable, createBinder } from '@internal/psl-parser';
import { hasPslInterpreter } from '@internal/psl-parser/interpret';
import { parse } from '@internal/psl-parser/syntax';
import { describe, expect, it } from 'vitest';
import { createTestSqlNamespace } from '../../../1-core/contract/test/test-support';
import { isSourceGivenNoCapabilities, prismaContract } from '../src/exports/provider';
import { createPostgresTestContext, postgresTarget } from './fixtures';

const schema = `// use prisma-8
model User {
  id Int @id
}
`;

function interpretWith(capabilities?: readonly string[]) {
  const { source } = prismaContract('./schema.prisma', {
    target: postgresTarget,
    createNamespace: createTestSqlNamespace,
    ...(capabilities === undefined ? {} : { requiredCapabilities: capabilities }),
  });
  if (!hasPslInterpreter(source)) throw new Error('expected an interpret-capable source');
  const context = createPostgresTestContext({
    capabilities: ['db.lateral', 'db.returning'],
  });
  const { document, sources } = parse(schema, './schema.prisma');
  const { symbolTable } = buildSymbolTable({
    documents: [document],
    sources,
    defaultNamespaceId: 'public',
  });
  const { binder } = createBinder({ symbolTable, sources, context });
  const result = source.interpret({ documents: [document], sources, symbolTable, binder }, context);
  if (!result.ok) throw new Error(result.failure.summary);
  return result.value.requiredCapabilities;
}

describe('prismaContract capabilities', () => {
  it('writes the capabilities of the context when given none', () => {
    expect(interpretWith()).toEqual(['db.lateral', 'db.returning']);
  });

  it('adds the capabilities it is given to those of the context, in one sorted list', () => {
    expect(interpretWith(['db.returning', 'conn.interactiveTransactions', 'conn.batch'])).toEqual([
      'conn.batch',
      'conn.interactiveTransactions',
      'db.lateral',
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
    expect(isSourceGivenNoCapabilities(sourceWith(capabilities))).toBe(recorded);
  });
});
