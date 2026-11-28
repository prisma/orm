import { postgresCapabilitiesByVersion } from '@internal/target-postgres/server-version';
import { describe, expect, expectTypeOf, it, vi } from 'vitest';
import { postgresRequiredCapabilities } from '../../src/exports/config';
import {
  defineContract,
  postgres15,
  postgres16,
  postgres17,
  postgres18,
  postgresDriver,
} from '../../src/exports/contract-builder';

function keysOf(row: Readonly<Record<string, Readonly<Record<string, boolean>>>>) {
  return Object.entries(row).flatMap(([namespace, flags]) =>
    Object.keys(flags).map((flag) => `${namespace}.${flag}`),
  );
}

describe('the lists of what a version and the driver provide', () => {
  it.each([
    [15, postgres15],
    [16, postgres16],
    [17, postgres17],
    [18, postgres18],
  ] as const)('lists every capability of version %i in the target’s table', (version, list) => {
    expect(list).toEqual(keysOf(postgresCapabilitiesByVersion[version]));
  });

  it('lists the driver’s interactive transactions', () => {
    expect(postgresDriver).toEqual(['conn.interactiveTransactions']);
  });

  it('cannot be changed by an author who spreads them', () => {
    expect([postgres18, postgresDriver].every(Object.isFrozen)).toBe(true);
  });
});

describe('the required capabilities of a TypeScript contract', () => {
  it('are stored as the contract records them, each key in the namespace of its provider', () => {
    expect(
      defineContract({ requiredCapabilities: [...postgres18, ...postgresDriver] })
        .requiredCapabilities,
    ).toEqual({
      db: postgresCapabilitiesByVersion[18].db,
      conn: { interactiveTransactions: true },
    });
  });

  it('name every capability of a version as the database’s', () => {
    expect(postgres18.every((key) => key.startsWith('db.'))).toBe(true);
  });

  it('are only what the list names: a key left out is not required, and an unknown one is kept', () => {
    const { requiredCapabilities } = defineContract({
      requiredCapabilities: [
        ...postgres15.filter((capability) => capability !== 'db.returning'),
        'conn.pipelining',
      ],
    });
    const { returning: _returning, ...db } = postgresCapabilitiesByVersion[15].db;

    expect(requiredCapabilities).toEqual({ db, conn: { pipelining: true } });
  });

  it('keep the flags of the extensions the contract lists', () => {
    const example = {
      kind: 'extension',
      id: 'example',
      familyId: 'sql',
      targetId: 'postgres',
      version: '0.0.1',
      capabilities: { example: { search: true } },
    } as const;

    expect(
      defineContract({ requiredCapabilities: postgres18, extensions: { example } })
        .requiredCapabilities,
    ).toEqual({ ...postgresCapabilitiesByVersion[18], example: { search: true } });
  });

  it('are the same as postgresRequiredCapabilities gives, for configs built by hand', () => {
    const required = [...postgres16, ...postgresDriver];
    expect(defineContract({ requiredCapabilities: required }).requiredCapabilities).toEqual(
      postgresRequiredCapabilities(required),
    );
  });
});

describe('a TypeScript contract that lists no required capabilities, as a release candidate wrote it', () => {
  it('requires the newest version’s list and the driver’s, which init writes', () => {
    expect(defineContract({}).requiredCapabilities).toEqual(
      defineContract({ requiredCapabilities: [...postgres18, ...postgresDriver] })
        .requiredCapabilities,
    );
  });

  it('knows those capabilities in its type', () => {
    expectTypeOf(defineContract({}).requiredCapabilities).toEqualTypeOf(
      defineContract({ requiredCapabilities: [...postgres18, ...postgresDriver] })
        .requiredCapabilities,
    );
  });

  it('prints nothing when it is built: only emit warns', () => {
    const emitWarning = vi.spyOn(process, 'emitWarning');
    const consoleWarn = vi.spyOn(console, 'warn');
    try {
      defineContract({});
      expect([emitWarning.mock.calls, consoleWarn.mock.calls]).toEqual([[], []]);
    } finally {
      emitWarning.mockRestore();
      consoleWarn.mockRestore();
    }
  });
});

describe('a contract whose required capabilities are not a list of keys', () => {
  it('is refused when the list is empty', () => {
    expect(() => defineContract({ requiredCapabilities: [] })).toThrow(
      expect.objectContaining({
        message:
          'State the capabilities your contract requires in requiredCapabilities in defineContract. The list is empty.',
      }),
    );
  });

  it.each([
    ['a capability set, as the removed capabilities option took', { db: { returning: true } }],
    ['a single key', 'db.returning'],
    ['null', null],
  ])('is refused when it is not a list: %s', (_case, value) => {
    expect(() =>
      defineContract({ requiredCapabilities: value as unknown as ['db.returning'] }),
    ).toThrow(
      expect.objectContaining({
        message:
          'requiredCapabilities in defineContract is not a list. State the capabilities your contract requires as a list of capability keys.',
      }),
    );
  });

  it('is refused by postgresRequiredCapabilities too', () => {
    expect(() => postgresRequiredCapabilities([])).toThrow(
      expect.objectContaining({
        message:
          'State the capabilities your contract requires in requiredCapabilities given to postgresRequiredCapabilities. The list is empty.',
      }),
    );
  });
});

describe('an entry that is not a capability key', () => {
  it.each([
    ['a key without a namespace', 'returning'],
    ['a key with an empty namespace', '.returning'],
    ['a key with an empty flag', 'db.'],
    ['a key in the namespace of its vocabulary, as release candidates wrote it', 'sql.returning'],
    ['a key in the namespace of its target, as release candidates wrote it', 'postgres.distinctOn'],
    ['a key in an extension’s namespace', 'pgvector.cosine'],
    ['a capability set inside the list', { db: { returning: true } }],
  ])('is refused: %s', (_case, entry) => {
    expect(() =>
      defineContract({ requiredCapabilities: [entry] as unknown as ['db.returning'] }),
    ).toThrow(
      expect.objectContaining({
        message: `requiredCapabilities in defineContract lists ${JSON.stringify(entry)}, which is not a capability key. A key is \`db.\` for a capability of the database or \`conn.\` for one of the connection, followed by its flag, such as \`db.returning\`.`,
      }),
    );
  });

  it.each([
    ['undefined', ['db.returning', undefined], 'undefined'],
    ['a gap in the list', Object.assign(new Array(2), { 1: 'db.returning' }), 'undefined'],
    ['a symbol', [Symbol('returning')], 'Symbol(returning)'],
    ['a function', [() => 'db.returning'], 'a function'],
    ['a BigInt', [1n], '1n'],
    ['null', [null], 'null'],
  ])('is refused, never thrown as a TypeError: %s', (_case, entries, described) => {
    expect(() =>
      defineContract({ requiredCapabilities: entries as unknown as ['db.returning'] }),
    ).toThrow(
      expect.objectContaining({
        message: `requiredCapabilities in defineContract lists ${described}, which is not a capability key. A key is \`db.\` for a capability of the database or \`conn.\` for one of the connection, followed by its flag, such as \`db.returning\`.`,
      }),
    );
  });
});

describe('a key in the namespace of a retired capability', () => {
  it('is refused as a key in neither namespace', () => {
    expect(() =>
      postgresRequiredCapabilities([
        ...postgresDriver,
        'postgres.limit' as unknown as 'conn.interactiveTransactions',
      ]),
    ).toThrow(
      expect.objectContaining({
        code: 'CONTRACT.ARGUMENT_INVALID',
        message: `requiredCapabilities given to postgresRequiredCapabilities lists "postgres.limit", which is not a capability key. A key is \`db.\` for a capability of the database or \`conn.\` for one of the connection, followed by its flag, such as \`db.returning\`.`,
      }),
    );
  });
});
