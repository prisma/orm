import type { SuppliedCapabilityList } from '@internal/framework-components/control';
import type { PslDocumentAst } from '@internal/framework-components/psl-ast';
import { printPsl } from '@internal/psl-printer';
import type { CapabilitiesByVersion } from '@internal/sql-contract/capability-providers';
import { describe, expect, it } from 'vitest';
import { withInferredCapabilities } from '../../src/core/psl-infer/capabilities-block';
import { PostgresDatabaseSchemaNode } from '../../src/core/schema-ir/postgres-database-schema-node';
import { postgresCapabilitiesByVersion } from '../../src/core/server-version';
import postgresTargetDescriptor from '../../src/exports/control';
import { inferBuildContext } from './fixtures';

/** The lists `@prisma/orm-postgres` supplies, in its order: the version lists oldest first, then the driver's. */
const suppliedByTheFacade: readonly SuppliedCapabilityList[] = [
  { name: 'postgres15', keys: postgresCapabilitiesByVersion[15] },
  { name: 'postgres16', keys: postgresCapabilitiesByVersion[16] },
  { name: 'postgres17', keys: postgresCapabilitiesByVersion[17] },
  { name: 'postgres18', keys: postgresCapabilitiesByVersion[18] },
  { name: 'postgresDriver', keys: ['conn.interactiveTransactions'] },
];

function database(serverVersionNumber: number | undefined) {
  return new PostgresDatabaseSchemaNode({
    extensions: undefined,
    namespaces: {},
    roles: [],
    existingSchemas: [],
    serverVersionNumber,
  });
}

function inferWithTheTarget(
  serverVersionNumber: number | undefined,
  capabilityMixins?: readonly SuppliedCapabilityList[],
): Promise<PslDocumentAst> {
  const { inferPslContract } = postgresTargetDescriptor;
  if (inferPslContract === undefined) throw new Error('the target infers no contract');
  return inferPslContract(
    database(serverVersionNumber),
    inferBuildContext,
    [],
    capabilityMixins === undefined ? undefined : { capabilityMixins },
  );
}

describe('the capabilities block of a contract the PostgreSQL target infers', () => {
  it('includes the supplied list of what the server provides and the driver list, as init writes them', async () => {
    const document = await inferWithTheTarget(170002, suppliedByTheFacade);

    expect(document.capabilities).toEqual({ includes: ['postgres15', 'postgresDriver'] });
    expect(printPsl(document)).toContain('capabilities {\n  +postgres15\n  +postgresDriver\n}');
  });

  it('is absent when the config supplies no lists', async () => {
    const document = await inferWithTheTarget(170002);

    expect(document.capabilities).toBeUndefined();
  });
});

describe('withInferredCapabilities', () => {
  // The shipped table's rows are all equal; this one's differ.
  const table = {
    15: ['db.returning'],
    16: ['db.jsonTable', 'db.returning'],
    17: ['db.jsonTable', 'db.mergeReturning', 'db.returning'],
  } as const satisfies CapabilitiesByVersion;
  const supplied: readonly SuppliedCapabilityList[] = [
    { name: 'postgres15', keys: table[15] },
    { name: 'postgres16', keys: table[16] },
    { name: 'postgres17', keys: table[17] },
    { name: 'postgresDriver', keys: ['conn.interactiveTransactions'] },
  ];
  const empty: PslDocumentAst = {
    kind: 'document',
    sourceId: 'inferred',
    namespaces: [],
    span: { start: { line: 0, column: 0, offset: 0 }, end: { line: 0, column: 0, offset: 0 } },
  };

  function includesOn(serverVersionNumber: number | undefined) {
    return withInferredCapabilities({ document: empty, table, serverVersionNumber, supplied })
      .capabilities?.includes;
  }

  it.each([
    ['its own version', 160004, ['postgres16', 'postgresDriver']],
    ['the last version, on a newer server', 180001, ['postgres17', 'postgresDriver']],
    [
      'the oldest version, when the version was not read',
      undefined,
      ['postgres15', 'postgresDriver'],
    ],
  ])('names %s', (_label, serverVersionNumber, includes) => {
    expect(includesOn(serverVersionNumber)).toEqual(includes);
  });
});
