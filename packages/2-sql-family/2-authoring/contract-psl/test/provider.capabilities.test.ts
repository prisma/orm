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

function interpretWith(capabilities?: Record<string, Record<string, boolean>>) {
  const { source } = prismaContract('./schema.prisma', {
    target: postgresTarget,
    createNamespace: createTestSqlNamespace,
    ...(capabilities === undefined ? {} : { requiredCapabilities: capabilities }),
  });
  if (!hasPslInterpreter(source)) throw new Error('expected an interpret-capable source');
  const context = createPostgresTestContext({
    capabilities: { db: { returning: true, lateral: true } },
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
    expect(interpretWith()).toEqual({ db: { returning: true, lateral: true } });
  });

  it('adds the capabilities it is given to those of the context, in one list', () => {
    expect(
      interpretWith({ conn: { interactiveTransactions: true }, http: { batch: true } }),
    ).toEqual({
      db: {
        returning: true,
        lateral: true,
      },
      conn: {
        interactiveTransactions: true,
      },
      http: {
        batch: true,
      },
    });
  });
});

describe('the record of sources given no capabilities', () => {
  const sourceWith = (capabilities?: Record<string, Record<string, boolean>>) =>
    prismaContract('./schema.prisma', {
      target: postgresTarget,
      createNamespace: createTestSqlNamespace,
      ...(capabilities === undefined ? {} : { requiredCapabilities: capabilities }),
    }).source;

  it.each([
    ['no requiredCapabilities option', undefined, true],
    ['an empty matrix', {}, false],
    ['only false flags', { db: { returning: false } }, false],
  ])('records a source given %s: %s', (_, capabilities, recorded) => {
    expect(isSourceGivenNoCapabilities(sourceWith(capabilities))).toBe(recorded);
  });
});
