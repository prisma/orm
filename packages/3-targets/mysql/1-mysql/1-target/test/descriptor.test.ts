import { describe, expect, it } from 'vitest';
import { mysqlTargetDescriptorMeta } from '../src/core/descriptor-meta';
import mysqlControlTarget from '../src/core/migrations/control-target';
import { escapeLiteral, quoteIdentifier, quoteLiteral } from '../src/core/sql-utils';
import mysqlRuntimeTarget from '../src/exports/runtime';

describe('the MySQL target descriptor', () => {
  it('reports no namespaces and the unbound default namespace', () => {
    expect({
      targetId: mysqlTargetDescriptorMeta.targetId,
      defaultNamespaceId: mysqlTargetDescriptorMeta.defaultNamespaceId,
      supportsNamespaces: mysqlTargetDescriptorMeta.supportsNamespaces,
      displayName: mysqlTargetDescriptorMeta.displayName,
    }).toEqual({
      targetId: 'mysql',
      defaultNamespaceId: '__unbound__',
      supportsNamespaces: false,
      displayName: 'MySQL',
    });
  });

  it('declares UTC on the control and runtime target without overriding session isolation', () => {
    const settings = { time_zone: '+00:00' };
    expect([mysqlTargetDescriptorMeta.sessionSettings, mysqlRuntimeTarget.sessionSettings]).toEqual(
      [settings, settings],
    );
  });

  it('maps String to varchar(191) and DatetimeJsDate, a bare DateTime, to datetime(3)', () => {
    const types = mysqlTargetDescriptorMeta.authoring.type;
    expect([
      types.String.choices[0],
      types.DateTime.choices[0],
      types.DatetimeJsDate.output,
      types.Int4.output,
    ]).toEqual([
      { when: { storage: 'varchar' }, type: 'Varchar', defaults: { length: 191 } },
      {
        when: { as: 'jsDate', storage: 'datetime' },
        type: 'DatetimeJsDate',
        defaults: { precision: 3 },
      },
      { codecId: 'mysql/datetime@1', typeParams: { precision: { kind: 'arg', index: 0 } } },
      { codecId: 'mysql/int@1' },
    ]);
  });

  it('refuses a contract that is not a SQL contract', () => {
    expect(() =>
      mysqlControlTarget.migrations.contractToSchema({ storage: {} } as never, []),
    ).toThrow(expect.objectContaining({ code: 'CONTRACT.TARGET_MISMATCH' }));
  });

  it('projects no contract to an empty schema', () => {
    expect(mysqlControlTarget.migrations.contractToSchema(null, [])).toEqual(
      expect.objectContaining({ tables: {} }),
    );
  });

  it('creates a control target instance for the family', () => {
    expect(mysqlControlTarget.create()).toEqual({ familyId: 'sql', targetId: 'mysql' });
  });
});

describe("the contract space of Prisma's own tables", () => {
  it('declares prisma_signatures, prisma_config and prisma_ledger, and one migration that leads to it', () => {
    const space = mysqlControlTarget.contractSpace;
    const [migration] = space?.migrations ?? [];
    expect({
      tables: Object.values(space?.contractJson.storage.namespaces ?? {}).flatMap((namespace) =>
        Object.keys(namespace.entries['table'] ?? {}),
      ),
      migrations: space?.migrations.length,
      from: migration?.metadata.from,
      to: migration?.metadata.to,
      head: space?.headRef.hash,
    }).toEqual({
      tables: ['prisma_config', 'prisma_ledger', 'prisma_signatures'],
      migrations: 1,
      from: null,
      to: space?.contractJson.storage.storageHash,
      head: space?.contractJson.storage.storageHash,
    });
  });
});

describe('MySQL quoting', () => {
  it('quotes identifiers with backticks and literals with single quotes', () => {
    expect([quoteIdentifier('a`b'), quoteLiteral("it's"), escapeLiteral('a\\b')]).toEqual([
      '`a``b`',
      "'it''s'",
      'a\\\\b',
    ]);
  });

  it('refuses an empty identifier and null bytes', () => {
    expect(() => quoteIdentifier('')).toThrow(/cannot be empty/);
    expect(() => quoteIdentifier('a\0')).toThrow(/null bytes/);
    expect(() => escapeLiteral('a\0')).toThrow(/null bytes/);
  });
});
