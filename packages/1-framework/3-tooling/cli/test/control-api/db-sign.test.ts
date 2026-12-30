import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import {
  type Contract,
  type ContractSignatureRecord,
  UNBOUND_NAMESPACE_ID,
} from '@internal/contract/types';
import type {
  ControlDriverInstance,
  ControlFamilyInstance,
  DatabaseConfigRecord,
  LeftoverSignature,
  SpaceSigned,
  SpaceSignOutcome,
  SpaceToSign,
} from '@internal/framework-components/control';
import { DEFAULT_DATABASE_POLICIES } from '@internal/framework-components/control';
import {
  createAggregateContractSpace,
  createContractSpaceAggregate,
} from '@internal/migration-tools/test';
import { blindCast } from '@internal/utils/casts';
import type { FutureCase } from '@internal/utils/types';
import { createSqlContract } from '@repo/test-utils';
import { join } from 'pathe';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { signContractSpaces } from '../../src/control-api/operations/db-sign';
import { toEngineDiagnostic } from '../../src/orm/normalize-error';
import { chooseAction, runCommandAction } from '../../src/utils/next-actions';
import { databaseConfig } from '../helpers/database-config';

const LATER = 'later' as unknown as FutureCase;

function contractFor(table: string): Contract {
  return createSqlContract({
    target: 'postgres',
    storage: {
      namespaces: {
        [UNBOUND_NAMESPACE_ID]: { id: UNBOUND_NAMESPACE_ID, entries: { table: { [table]: {} } } },
      },
    },
  });
}

const appContract = contractFor('user');
const extContract = contractFor('vector_index');

function space(spaceId: string, contract: Contract, invariants: readonly string[] = []) {
  return createAggregateContractSpace({
    spaceId,
    packages: [],
    refs: {},
    headRef: { hash: contract.storage.storageHash, invariants },
    refsDir: `migrations/${spaceId}/refs`,
    migrationsDir: `migrations/${spaceId}`,
    resolveContract: () => contract,
    deserializeContract: (json) => json as Contract,
  });
}

const aggregate = createContractSpaceAggregate({
  targetId: 'postgres',
  app: space('app', appContract),
  extensions: [space('pgvector', extContract)],
  checkIntegrity: () => [],
});

function signatureAt(
  storageHash: string,
  invariants: readonly string[] = [],
): ContractSignatureRecord {
  return {
    storageHash,
    profileHash: `${storageHash}-profile`,
    updatedAt: new Date(0),
    invariants: [...invariants],
  };
}

function familySigning(
  outcomes: (spaces: readonly SpaceToSign[]) => SpaceSignOutcome[],
  verifies: (contract: unknown) => boolean = () => true,
  signatures: ReadonlyMap<string, ContractSignatureRecord> = new Map([
    ['app', signatureAt('old-app')],
  ]),
  config?: DatabaseConfigRecord,
  removesNone = false,
) {
  const calls: string[] = [];
  const signed: SpaceToSign[][] = [];
  const checkedPolicies: unknown[] = [];
  const leftoversGiven: (readonly LeftoverSignature[] | undefined)[] = [];
  const familyInstance = blindCast<
    ControlFamilyInstance<string, unknown>,
    'the family methods db sign calls'
  >({
    readAllSignatures: async () => {
      calls.push('readAllSignatures');
      return signatures;
    },
    readDatabaseConfig: async () => {
      calls.push('readDatabaseConfig');
      return config ?? databaseConfig();
    },
    introspect: async () => {
      calls.push('introspect');
      return {};
    },
    verifySchema: ({ contract }: { readonly contract: unknown }) => ({
      ok: verifies(contract),
      summary: 'ok',
      contract: { storageHash: 'x' },
      target: { expected: 'postgres' },
      schema: { issues: [] },
      timings: { total: 0 },
    }),
    signatureLocation: 'prisma.signatures',
    signSpaces: async ({
      spaces,
      expectedDatabasePolicies,
      leftoverSignatures,
    }: {
      readonly spaces: readonly SpaceToSign[];
      readonly expectedDatabasePolicies?: unknown;
      readonly leftoverSignatures?: readonly LeftoverSignature[];
    }) => {
      calls.push('signSpaces');
      signed.push([...spaces]);
      checkedPolicies.push(expectedDatabasePolicies);
      leftoversGiven.push(leftoverSignatures);
      return {
        outcomes: outcomes(spaces),
        removedSignatures: removesNone ? [] : (leftoverSignatures ?? []),
      };
    },
  });
  return { familyInstance, calls, signed, checkedPolicies, leftoversGiven };
}

const driver = blindCast<ControlDriverInstance<string, string>, 'never queried'>({});

const MIGRATIONS_DIR = '/work/app/migrations-that-do-not-exist';

const INVOCATION = { cwd: '/work/app', configPath: 'config/prisma.config.ts', dbGiven: true };

function signedEverySpace(spaces: readonly SpaceToSign[]): SpaceSigned[] {
  return spaces.map(({ space: spaceId, contract }) => ({
    status: 'created',
    space: spaceId,
    contract: { storageHash: contract.storage.storageHash, profileHash: contract.profileHash },
  }));
}

describe('signContractSpaces', () => {
  it('reads every signature before it introspects, and signs each space against the signature it read', async () => {
    const family = familySigning(signedEverySpace);

    await signContractSpaces({
      driver,
      familyInstance: family.familyInstance,
      aggregate,
      frameworkComponents: [],
      migrationsDir: MIGRATIONS_DIR,
      invocation: INVOCATION,
    });

    expect(family.calls).toEqual([
      'readAllSignatures',
      'readDatabaseConfig',
      'introspect',
      'signSpaces',
    ]);
    expect(family.checkedPolicies).toEqual([DEFAULT_DATABASE_POLICIES]);
    expect(family.signed).toEqual([
      [
        { space: 'pgvector', contract: extContract, expected: null },
        {
          space: 'app',
          contract: appContract,
          expected: { storageHash: 'old-app', profileHash: 'old-app-profile' },
        },
      ],
    ]);
  });

  it('fails as a concurrent change naming the moved settings when the policies changed after it checked them', async () => {
    const family = familySigning(() => [
      {
        status: 'conflict',
        reason: 'databasePolicies',
        space: 'app',
        checked: DEFAULT_DATABASE_POLICIES,
        comparison: { kind: 'moved', found: { ...DEFAULT_DATABASE_POLICIES, change: ['migrate'] } },
      },
    ]);

    const result = await signContractSpaces({
      driver,
      familyInstance: family.familyInstance,
      aggregate,
      frameworkComponents: [],
      migrationsDir: MIGRATIONS_DIR,
      invocation: INVOCATION,
    });

    const failure = result.assertNotOk();
    expect({
      code: failure.code,
      why: failure.why,
      nextActions: failure.nextActions,
      meta: failure.meta,
    }).toEqual({
      code: 'MIGRATION.CONCURRENT_CHANGE',
      why: "The database's policies changed after db sign checked them: change moved from migrate, reconcile to migrate. db sign did not sign the application space.",
      nextActions: [
        runCommandAction(
          'Sign again, which checks the policies anew',
          '{bin} db sign --config config/prisma.config.ts --db <url>',
        ),
      ],
      meta: {
        reason: 'databasePolicies',
        spaceId: 'app',
        checkedDatabasePolicies: DEFAULT_DATABASE_POLICIES,
        foundDatabasePolicies: { ...DEFAULT_DATABASE_POLICIES, change: ['migrate'] },
      },
    });
  });

  it('reports a space whose signature changed while it ran, beside the spaces it signed', async () => {
    const family = familySigning((spaces) =>
      signedEverySpace(spaces).map((signature) =>
        signature.space === 'app'
          ? {
              status: 'conflict',
              reason: 'storageHash',
              space: 'app',
              contract: signature.contract,
              expected: { storageHash: 'old-app', profileHash: 'old-app-profile' },
              found: { storageHash: 'moved', profileHash: 'moved-profile' },
            }
          : signature,
      ),
    );

    const result = await signContractSpaces({
      driver,
      familyInstance: family.familyInstance,
      aggregate,
      frameworkComponents: [],
      migrationsDir: MIGRATIONS_DIR,
      invocation: INVOCATION,
    });

    expect(result.assertOk().spaces).toEqual([
      {
        space: 'app',
        status: 'conflict',
        reason: 'storageHash',
        contract: {
          storageHash: appContract.storage.storageHash,
          profileHash: appContract.profileHash,
        },
        expected: { storageHash: 'old-app', profileHash: 'old-app-profile' },
        found: { storageHash: 'moved', profileHash: 'moved-profile' },
      },
      {
        space: 'pgvector',
        status: 'created',
        contract: {
          storageHash: extContract.storage.storageHash,
          profileHash: extContract.profileHash,
        },
      },
    ]);
  });

  it.each([
    ['an outcome', { status: LATER, space: 'app' } as const, 'the outcome "later"'],
    [
      'a signature conflict',
      { status: 'conflict', reason: LATER, space: 'app' } as const,
      'a signature conflict for the reason "later"',
    ],
  ])(
    'fails as unexpected when the family reports %s this release does not know',
    async (_, signature, named) => {
      const family = familySigning(() => [signature]);

      const result = await signContractSpaces({
        driver,
        familyInstance: family.familyInstance,
        aggregate,
        frameworkComponents: [],
        migrationsDir: MIGRATIONS_DIR,
        invocation: INVOCATION,
      });

      const failure = result.assertNotOk();
      expect({ code: failure.code, why: failure.why }).toEqual({
        code: 'CLI.UNEXPECTED',
        why: `The family's signing reported ${named}, which this version of the CLI cannot read. The family package may be from a later release than the CLI.`,
      });
    },
  );

  it('names the spaces whose markers it wrote when the family reports another outcome it does not know, and repeats the flags of the run in the db sign it advises', async () => {
    const family = familySigning((spaces) =>
      signedEverySpace(spaces).map((signature) =>
        signature.space === 'pgvector' ? { status: LATER, space: 'pgvector' } : signature,
      ),
    );

    const result = await signContractSpaces({
      driver,
      familyInstance: family.familyInstance,
      aggregate,
      frameworkComponents: [],
      migrationsDir: MIGRATIONS_DIR,
      invocation: {
        cwd: '/work',
        configPath: 'app/prisma.config.ts',
        dbGiven: true,
        rerunArgs: ['--advance-ref', 'staging'],
      },
    });

    const failure = result.assertNotOk();
    expect({ why: failure.why, nextActions: failure.nextActions }).toEqual({
      why: 'The family\'s signing reported the outcome "later", which this version of the CLI cannot read. The family package may be from a later release than the CLI. The contract signatures of space "app" now hold its contract\'s hashes, but no ref was advanced.',
      nextActions: [
        chooseAction('Install the same release of every Prisma package'),
        runCommandAction(
          "Then run db sign again; running it again is safe: a signature that already holds its contract's hashes is left unchanged",
          '{bin} db sign --advance-ref staging --config app/prisma.config.ts --db <url>',
        ),
      ],
    });
  });

  it('reports a space that fails verification with both of its contract hashes', async () => {
    const family = familySigning(signedEverySpace, (contract) => contract !== extContract);

    const result = await signContractSpaces({
      driver,
      familyInstance: family.familyInstance,
      aggregate,
      frameworkComponents: [],
      migrationsDir: MIGRATIONS_DIR,
      invocation: INVOCATION,
    });

    expect(result.assertOk().spaces[1]).toMatchObject({
      space: 'pgvector',
      status: 'failed',
      contract: {
        storageHash: extContract.storage.storageHash,
        profileHash: extContract.profileHash,
      },
    });
  });

  it('refuses a database whose change policy permits only migrations, before it signs', async () => {
    const family = familySigning(
      signedEverySpace,
      () => true,
      new Map([['app', signatureAt('old-app')]]),
      databaseConfig({ change: ['migrate'] }),
    );

    const result = await signContractSpaces({
      driver,
      familyInstance: family.familyInstance,
      aggregate,
      frameworkComponents: [],
      migrationsDir: MIGRATIONS_DIR,
      invocation: INVOCATION,
    });

    expect(result.ok ? undefined : result.failure.toEnvelope()).toMatchObject({
      code: 'MIGRATION.CHANGE_POLICY_FORBIDS',
      why: 'The database records change: migrate, so db sign may not sign it.',
      nextActions: [
        {
          kind: 'user-choice',
          label:
            'No migration can be planned to move it. No ref names contract old-app, and with no migrations `migration plan` starts only from `@empty` or a ref.',
        },
      ],
      meta: { spaceId: 'app', command: 'db sign', change: ['migrate'] },
    });
    expect(family.calls).toEqual(['readAllSignatures', 'readDatabaseConfig']);
    expect(JSON.stringify(result.ok ? undefined : result.failure.toEnvelope())).not.toContain(
      '--force',
    );
  });

  describe('when forced', () => {
    const migrateOnly = { ...DEFAULT_DATABASE_POLICIES, change: ['migrate'] };
    const signatures = new Map([
      ['app', signatureAt('old-app')],
      ['pgvector', signatureAt('old-ext')],
    ]);
    const config = databaseConfig({ change: ['migrate'] });

    it('signs every space of a database whose change policy permits only migrations, and keeps the policies it read', async () => {
      const family = familySigning(signedEverySpace, () => true, signatures, config);

      const result = await signContractSpaces({
        driver,
        familyInstance: family.familyInstance,
        aggregate,
        frameworkComponents: [],
        migrationsDir: MIGRATIONS_DIR,
        invocation: INVOCATION,
        force: true,
      });

      expect({
        spaces: result.assertOk().spaces.map(({ space, status }) => ({ space, status })),
        calls: family.calls,
        checkedPolicies: family.checkedPolicies,
      }).toEqual({
        spaces: [
          { space: 'app', status: 'created' },
          { space: 'pgvector', status: 'created' },
        ],
        calls: ['readAllSignatures', 'readDatabaseConfig', 'introspect', 'signSpaces'],
        checkedPolicies: [migrateOnly],
      });
    });

    it('returns the change policy in force, so advice names only what it permits', async () => {
      const family = familySigning(signedEverySpace, () => false, signatures, config);

      const result = await signContractSpaces({
        driver,
        familyInstance: family.familyInstance,
        aggregate,
        frameworkComponents: [],
        migrationsDir: MIGRATIONS_DIR,
        invocation: INVOCATION,
        force: true,
      });

      expect(result.assertOk().changePolicy).toEqual(['migrate']);
    });

    it('still signs no space whose schema does not satisfy its contract', async () => {
      const family = familySigning(
        signedEverySpace,
        (contract) => contract !== extContract,
        signatures,
        config,
      );

      const result = await signContractSpaces({
        driver,
        familyInstance: family.familyInstance,
        aggregate,
        frameworkComponents: [],
        migrationsDir: MIGRATIONS_DIR,
        invocation: INVOCATION,
        force: true,
      });

      expect({
        spaces: result.assertOk().spaces.map(({ space, status }) => ({ space, status })),
        signed: family.signed.map((spaces) => spaces.map(({ space }) => space)),
      }).toEqual({
        spaces: [
          { space: 'app', status: 'created' },
          { space: 'pgvector', status: 'failed' },
        ],
        signed: [['app']],
      });
    });
  });

  it('refuses a database with no application signature whose config records a change policy without reconcile', async () => {
    const family = familySigning(signedEverySpace, () => true, new Map(), {
      policies: { change: ['migrate'] },
    });

    const result = await signContractSpaces({
      driver,
      familyInstance: family.familyInstance,
      aggregate,
      frameworkComponents: [],
      migrationsDir: MIGRATIONS_DIR,
      invocation: INVOCATION,
    });

    expect({
      failure: result.ok ? undefined : result.failure.toEnvelope(),
      calls: family.calls,
    }).toMatchObject({
      failure: {
        code: 'MIGRATION.CHANGE_POLICY_FORBIDS',
        why: 'The database records change: migrate, so db sign may not sign it.',
      },
      calls: ['readAllSignatures', 'readDatabaseConfig'],
    });
    expect(JSON.stringify(result.ok ? undefined : result.failure.toEnvelope())).not.toMatch(
      /--force|--permit-policy-change|\{bin\} db sign|db sign </,
    );
    const shown = result.ok ? [] : (toEngineDiagnostic(result.failure).nextActions ?? []);
    expect(shown.map((action) => action.label)).toEqual([
      expect.stringContaining(
        "This database's change policy permits only migrations, so `db sign` cannot adopt it: if it is not empty, report it to whoever owns the database",
      ),
    ]);
  });

  it('signs a database with no signature, whatever policies a later run declares', async () => {
    const family = familySigning(signedEverySpace, () => true, new Map());

    const result = await signContractSpaces({
      driver,
      familyInstance: family.familyInstance,
      aggregate,
      frameworkComponents: [],
      migrationsDir: MIGRATIONS_DIR,
      invocation: INVOCATION,
    });

    expect(result.assertOk().changePolicy).toEqual(DEFAULT_DATABASE_POLICIES.change);
    expect(family.calls).toEqual([
      'readAllSignatures',
      'readDatabaseConfig',
      'introspect',
      'signSpaces',
    ]);
  });
});

describe('signContractSpaces with invariants the head ref requires', () => {
  const INSTALL_VECTOR = 'pgvector:install-vector-v1';

  function aggregateWith(extension: ReturnType<typeof space>, app = space('app', appContract)) {
    return createContractSpaceAggregate({
      targetId: 'postgres',
      app,
      extensions: [extension],
      checkIntegrity: () => [],
    });
  }

  it('refuses a space whose signature lacks a required invariant, and writes no signature for it', async () => {
    const family = familySigning(
      signedEverySpace,
      () => true,
      new Map([['pgvector', signatureAt('old-ext')]]),
    );

    const result = await signContractSpaces({
      driver,
      familyInstance: family.familyInstance,
      aggregate: aggregateWith(space('pgvector', extContract, [INSTALL_VECTOR])),
      frameworkComponents: [],
      migrationsDir: MIGRATIONS_DIR,
      invocation: INVOCATION,
    });

    expect(family.signed.flat().map((toSign) => toSign.space)).toEqual(['app']);
    expect(result.assertOk().spaces[1]).toEqual({
      space: 'pgvector',
      status: 'missing-invariants',
      contract: {
        storageHash: extContract.storage.storageHash,
        profileHash: extContract.profileHash,
      },
      missingInvariants: [INSTALL_VECTOR],
    });
  });

  it('refuses a space with no signature whose head ref requires an invariant', async () => {
    const family = familySigning(signedEverySpace, () => true, new Map());

    const result = await signContractSpaces({
      driver,
      familyInstance: family.familyInstance,
      aggregate: aggregateWith(space('pgvector', extContract, [INSTALL_VECTOR])),
      frameworkComponents: [],
      migrationsDir: MIGRATIONS_DIR,
      invocation: INVOCATION,
    });

    expect(family.signed.flat().map((toSign) => toSign.space)).toEqual(['app']);
    expect(result.assertOk().spaces[1]).toMatchObject({
      space: 'pgvector',
      status: 'missing-invariants',
      missingInvariants: [INSTALL_VECTOR],
    });
  });

  it('signs a space whose signature already records every required invariant', async () => {
    const family = familySigning(
      signedEverySpace,
      () => true,
      new Map([['pgvector', signatureAt('old-ext', [INSTALL_VECTOR, 'pgvector:other'])]]),
    );

    const result = await signContractSpaces({
      driver,
      familyInstance: family.familyInstance,
      aggregate: aggregateWith(space('pgvector', extContract, [INSTALL_VECTOR])),
      frameworkComponents: [],
      migrationsDir: MIGRATIONS_DIR,
      invocation: INVOCATION,
    });

    expect(family.signed).toEqual([
      [
        {
          space: 'pgvector',
          contract: extContract,
          expected: { storageHash: 'old-ext', profileHash: 'old-ext-profile' },
        },
        { space: 'app', contract: appContract, expected: null },
      ],
    ]);
    expect(result.assertOk().spaces.map((outcome) => outcome.status)).toEqual([
      'created',
      'created',
    ]);
  });

  it('signs every space when no head ref requires an invariant', async () => {
    const family = familySigning(signedEverySpace);

    const result = await signContractSpaces({
      driver,
      familyInstance: family.familyInstance,
      aggregate,
      frameworkComponents: [],
      migrationsDir: MIGRATIONS_DIR,
      invocation: INVOCATION,
    });

    expect(family.calls).toContain('signSpaces');
    expect(result.assertOk().spaces.map((outcome) => outcome.status)).toEqual([
      'created',
      'created',
    ]);
  });

  it('signs the other space when one space is refused', async () => {
    const family = familySigning(signedEverySpace);

    const result = await signContractSpaces({
      driver,
      familyInstance: family.familyInstance,
      aggregate: aggregateWith(space('pgvector', extContract, [INSTALL_VECTOR])),
      frameworkComponents: [],
      migrationsDir: MIGRATIONS_DIR,
      invocation: INVOCATION,
    });

    expect(family.signed).toEqual([
      [
        {
          space: 'app',
          contract: appContract,
          expected: { storageHash: 'old-app', profileHash: 'old-app-profile' },
        },
      ],
    ]);
    expect(result.assertOk().spaces).toEqual([
      {
        space: 'app',
        status: 'created',
        contract: {
          storageHash: appContract.storage.storageHash,
          profileHash: appContract.profileHash,
        },
      },
      {
        space: 'pgvector',
        status: 'missing-invariants',
        contract: {
          storageHash: extContract.storage.storageHash,
          profileHash: extContract.profileHash,
        },
        missingInvariants: [INSTALL_VECTOR],
      },
    ]);
  });

  it('reports a space that fails verification as failed beside a refused space', async () => {
    const family = familySigning(signedEverySpace, (contract) => contract !== appContract);

    const result = await signContractSpaces({
      driver,
      familyInstance: family.familyInstance,
      aggregate: aggregateWith(space('pgvector', extContract, [INSTALL_VECTOR])),
      frameworkComponents: [],
      migrationsDir: MIGRATIONS_DIR,
      invocation: INVOCATION,
    });

    expect(result.assertOk().spaces.map((outcome) => outcome.status)).toEqual([
      'failed',
      'missing-invariants',
    ]);
  });

  it('reports both the missing invariants and the failed verification of one space', async () => {
    const family = familySigning(signedEverySpace, (contract) => contract !== extContract);

    const result = await signContractSpaces({
      driver,
      familyInstance: family.familyInstance,
      aggregate: aggregateWith(space('pgvector', extContract, [INSTALL_VECTOR])),
      frameworkComponents: [],
      migrationsDir: MIGRATIONS_DIR,
      invocation: INVOCATION,
    });

    expect(result.assertOk().spaces[1]).toEqual({
      space: 'pgvector',
      status: 'missing-invariants',
      contract: {
        storageHash: extContract.storage.storageHash,
        profileHash: extContract.profileHash,
      },
      missingInvariants: [INSTALL_VECTOR],
      schema: {
        ok: false,
        summary: 'ok',
        contract: { storageHash: 'x' },
        target: { expected: 'postgres' },
        schema: { issues: [] },
        timings: { total: 0 },
      },
    });
  });

  it('carries no schema result for a refused space that verifies', async () => {
    const family = familySigning(signedEverySpace);

    const result = await signContractSpaces({
      driver,
      familyInstance: family.familyInstance,
      aggregate: aggregateWith(space('pgvector', extContract, [INSTALL_VECTOR])),
      frameworkComponents: [],
      migrationsDir: MIGRATIONS_DIR,
      invocation: INVOCATION,
    });

    expect(result.assertOk().spaces[1]).not.toHaveProperty('schema');
  });
});

describe('signContractSpaces with a signature of a space the project no longer has', () => {
  const LEFTOVER_HASH = 'a'.repeat(64);
  let migrationsDir: string;

  beforeEach(async () => {
    migrationsDir = await mkdtemp(join(tmpdir(), 'db-sign-leftover-'));
    await mkdir(join(migrationsDir, 'snapshots', LEFTOVER_HASH), { recursive: true });
  });

  afterEach(async () => {
    await rm(migrationsDir, { recursive: true, force: true });
  });

  const signatures = new Map([
    ['app', signatureAt('old-app')],
    ['citext', signatureAt(LEFTOVER_HASH)],
  ]);

  it('removes it in the write that signs every space, and reports it', async () => {
    const family = familySigning(signedEverySpace, () => true, signatures);

    const result = await signContractSpaces({
      driver,
      familyInstance: family.familyInstance,
      aggregate,
      frameworkComponents: [],
      migrationsDir,
      invocation: INVOCATION,
    });

    expect({
      given: family.leftoversGiven,
      removed: result.ok ? result.value.removedSignatures : undefined,
    }).toEqual({
      given: [[{ space: 'citext', storageHash: LEFTOVER_HASH }]],
      removed: [{ space: 'citext', storageHash: LEFTOVER_HASH }],
    });
  });

  it('removes nothing when a space fails verification', async () => {
    const family = familySigning(
      signedEverySpace,
      (contract) => contract !== extContract,
      signatures,
    );

    const result = await signContractSpaces({
      driver,
      familyInstance: family.familyInstance,
      aggregate,
      frameworkComponents: [],
      migrationsDir,
      invocation: INVOCATION,
    });

    expect({
      given: family.leftoversGiven,
      removed: result.ok ? result.value.removedSignatures : undefined,
    }).toEqual({ given: [undefined], removed: [] });
  });

  it('reports one the family did not remove, which the next write removes', async () => {
    const family = familySigning(signedEverySpace, () => true, signatures, undefined, true);

    const result = await signContractSpaces({
      driver,
      familyInstance: family.familyInstance,
      aggregate,
      frameworkComponents: [],
      migrationsDir,
      invocation: INVOCATION,
    });

    expect(
      result.ok
        ? { removed: result.value.removedSignatures, left: result.value.signaturesNotRemoved }
        : undefined,
    ).toEqual({
      removed: [],
      left: [
        {
          space: 'citext',
          storageHash: LEFTOVER_HASH,
          reason: 'Another process changed or removed it while this command ran.',
          next: 'db-verify',
        },
      ],
    });
  });
});
