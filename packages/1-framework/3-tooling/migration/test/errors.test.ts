import { inspect } from 'node:util';
import { ContractValidationError } from '@internal/contract/contract-validation-error';
import { CliStructuredError } from '@internal/errors/control';
import { InvariantError } from '@internal/utils/invariant-error';
import { APP_UPGRADE_GUIDES_URL, UPGRADE_GUIDES_URL } from '@internal/utils/upgrade-guides';
import { join, relative } from 'pathe';
import { describe, expect, it } from 'vitest';
import {
  errorBundleNotFoundForGraphNode,
  errorContractDeserializationFailed,
  errorContractSnapshotContentMismatch,
  errorContractSnapshotHashMismatch,
  errorContractSnapshotMissing,
  errorContractSnapshotReplaceFailed,
  errorDescribeInvalidMetadata,
  errorDescribeMissingEndContract,
  errorDescriptorHeadHashMismatch,
  errorDirectoryExists,
  errorDuplicateInvariantInEdge,
  errorDuplicateMigrationHash,
  errorDuplicateSpaceId,
  errorHashNotInGraph,
  errorInstalledSpaceUnreachable,
  errorInvalidBundledManifest,
  errorInvalidDestName,
  errorInvalidInvariantId,
  errorInvalidJson,
  errorInvalidManifest,
  errorInvalidOperationEntry,
  errorInvalidPackageJson,
  errorInvalidRefFile,
  errorInvalidRefName,
  errorInvalidRefs,
  errorInvalidRefValue,
  errorInvalidSlug,
  errorInvalidSpaceId,
  errorMigrationContractViewMissing,
  errorMigrationHashMismatch,
  errorMissingFile,
  errorNoInvariantPath,
  errorOperationsNotArray,
  errorProvidedInvariantsMismatch,
  errorRefNotResolvable,
  errorSameSourceAndTarget,
  errorSpaceHeadRefMissing,
  errorUnknownInvariant,
  errorUnknownInvariantToAdd,
  MigrationToolsError,
} from '../src/errors';
import type { MigrationGraph } from '../src/graph';

const RESTORE = {
  kind: 'user-choice',
  label: 'Restore the migration package from version control',
};
const rerun = (dir: string) => ({
  kind: 'run-command',
  label:
    'Or, if no database has applied the migration, run this command, which writes migration.json and ops.json again and can give the migration a new hash; add the `--config <path>` that you gave the command that failed, if any',
  command: `node "${dir}/migration.ts"`,
});
const rerunWithoutManifest = (dir: string) => ({
  kind: 'run-command',
  label:
    'Or, if no database has applied the migration, delete its migration.json and run this command, which writes migration.json and ops.json again with a new creation time, so the migration gets a new hash; add the `--config <path>` that you gave the command that failed, if any',
  command: `node "${dir}/migration.ts"`,
});
const REWRITE_SNAPSHOT = [
  {
    kind: 'user-choice',
    label:
      'Or, if it is the snapshot of the emitted contract and a migration ends at that contract, delete its folder and write it again (this first applies any pending migrations to the database, then moves the db ref to contract.json and writes the snapshot from it) with `{bin} db migrate --advance-ref db`, and the --db and --config that you gave, if any',
  },
  {
    kind: 'user-choice',
    label:
      'Or, if it is the snapshot of the emitted contract and no migration ends at that contract, delete its folder and write it again (this first checks that the database matches contract.json and records that in the database, then moves the db ref to contract.json and writes the snapshot from it) with `{bin} db sign`, and the --db and --config that you gave, if any',
  },
  {
    kind: 'run-command',
    label:
      'Or, if it is the head snapshot of an extension, delete its folder and write it again; this also emits contract.json from the contract source',
    command: '{bin} contract emit',
  },
];

const ADD_MIGRATION = { kind: 'user-choice', label: 'Add a migration.' } as const;

describe('errorNoInvariantPath', () => {
  const structuralPath = [
    {
      dirName: '20260424T0900_add_posts_table',
      migrationHash: 'mh:abc',
      from: 'a94b',
      to: 'c3d0',
      invariants: [],
    },
  ];
  const path = {
    spaceId: 'app',
    fromHash: 'a94b',
    targetHash: 'c3d0',
    required: ['backfill-user-phone', 'normalize-email'],
    missing: ['backfill-user-phone'],
    providedBy: [
      { invariantId: 'backfill-user-phone', migrations: ['20260425T0900_backfill_phone'] },
    ],
    structuralPath,
  };

  it("says which data changes no path provides and which migrations provide them, with the caller's advice", () => {
    const err = errorNoInvariantPath(
      { ...path, refName: 'production' },
      { nextActions: [ADD_MIGRATION] },
    );

    expect({
      isToolsError: MigrationToolsError.is(err),
      code: err.code,
      message: err.message,
      why: err.why,
      nextActions: err.nextActions,
      meta: err.meta,
    }).toEqual({
      isToolsError: true,
      code: 'MIGRATION.NO_INVARIANT_PATH',
      message: 'No migration path to `production` provides every data change it requires',
      why: 'Ref `production` requires data changes the database\'s contract signature does not record: "backfill-user-phone", "normalize-email". No path from the database\'s contract ("a94b") to `production` ("c3d0") provides "backfill-user-phone". Migration 20260425T0900_backfill_phone provides "backfill-user-phone", but it is not on any such path.',
      nextActions: [ADD_MIGRATION],
      meta: { ...path, ref: { name: 'production' } },
    });
  });

  it('says when no migration provides a data change, and omits the ref when there is none', () => {
    const err = errorNoInvariantPath(
      { ...path, providedBy: [{ invariantId: 'backfill-user-phone', migrations: [] }] },
      { nextActions: [ADD_MIGRATION] },
    );

    expect({ why: err.why, hasRef: 'ref' in (err.meta ?? {}) }).toEqual({
      why: 'The target requires data changes the database\'s contract signature does not record: "backfill-user-phone", "normalize-email". No path from the database\'s contract ("a94b") to the target "c3d0" provides "backfill-user-phone". No migration provides "backfill-user-phone".',
      hasRef: false,
    });
  });

  it('names an extension space and carries the advice written for it', () => {
    const nextActions = [{ kind: 'user-choice', label: 'Install another version' }] as const;
    const err = errorNoInvariantPath(
      { ...path, spaceId: 'audit' },
      { extension: { why: 'Why for audit' }, nextActions },
    );

    expect({
      message: err.message,
      why: err.why,
      nextActions: err.nextActions,
      spaceId: err.meta?.['spaceId'],
    }).toEqual({
      message:
        'The migrations of extension space "audit" have no path that provides every data change the extension requires',
      why: 'Why for audit',
      nextActions,
      spaceId: 'audit',
    });
  });
});

describe('errorUnknownInvariant', () => {
  it('builds a MigrationToolsError tagged with MIGRATION.UNKNOWN_INVARIANT', () => {
    const err = errorUnknownInvariant({
      refName: 'production',
      unknown: ['backfill-user-status'],
      declared: ['backfill-user-phone'],
    });
    expect(MigrationToolsError.is(err)).toBe(true);
    expect(err.code).toBe('MIGRATION.UNKNOWN_INVARIANT');
    expect(err.category).toBe('MIGRATION');
  });

  it('puts unknown and declared on meta', () => {
    const err = errorUnknownInvariant({
      refName: 'production',
      unknown: ['typo-id'],
      declared: ['real-id-1', 'real-id-2'],
    });
    expect(err.meta).toMatchObject({
      unknown: ['typo-id'],
      declared: ['real-id-1', 'real-id-2'],
    });
  });

  it('names the ref in meta', () => {
    const err = errorUnknownInvariant({
      refName: 'prod',
      unknown: ['x'],
      declared: [],
    });
    expect(err.meta?.['ref']).toEqual({ name: 'prod' });
  });

  it('quotes unknown ids in the why message so a typo is readable', () => {
    const err = errorUnknownInvariant({
      refName: 'production',
      unknown: ['backfill-user-status'],
      declared: ['backfill-user-phone'],
    });
    expect(err.why).toContain('backfill-user-status');
  });

  it('lists the ids migrations provide in the why message', () => {
    const err = errorUnknownInvariant({
      refName: 'production',
      unknown: ['backfill-user-status'],
      declared: ['backfill-user-phone', 'split-user-name'],
    });
    expect(err.why).toBe(
      'Ref "production" requires invariants no migration provides: "backfill-user-status". Migrations provide "backfill-user-phone", "split-user-name".',
    );
  });

  it('says to run the migration, or to replace a misspelt id, naming no id to delete', () => {
    const err = errorUnknownInvariant({
      refName: 'production',
      unknown: ['backfill-user-status'],
      declared: ['backfill-user-phone'],
    });
    expect(err.nextActions).toEqual([
      {
        kind: 'user-choice',
        label:
          'If you wrote a dataTransform with this invariantId in a migration no database has applied, run its migration.ts with node so its migration.json lists it',
      },
      {
        kind: 'run-command',
        label:
          "Or, if a database has applied that migration, provide the id in a new migration from the ref's contract to itself: while the emitted contract is the ref's contract, run this command, add a dataTransform with the id to the migration.ts it writes, and run that file with node",
        command: '{bin} migration new --from production --name <name>',
      },
      {
        kind: 'run-command',
        label: 'If an id is misspelt, replace it: first delete the misspelt id',
        command: '{bin} migration ref invariant delete production <misspelt-id>',
      },
      {
        kind: 'run-command',
        label: 'Then, if an id is misspelt, add the id that replaces it',
        command: '{bin} migration ref invariant add production <id>',
      },
    ]);
  });

  it('says when no migration provides any invariant', () => {
    const err = errorUnknownInvariant({ refName: 'production', unknown: ['x'], declared: [] });
    expect(err.why).toBe(
      'Ref "production" requires invariants no migration provides: "x". No migration provides an invariant.',
    );
  });
});

describe('errorUnknownInvariantToAdd', () => {
  it('gives an id named to ref invariant add advice to run its migration, never to delete', () => {
    const err = errorUnknownInvariantToAdd({
      refName: 'production',
      unknown: ['backfill-user-status'],
      declared: ['backfill-user-phone'],
      addCommand: '{bin} migration ref invariant add production backfill-user-status',
    });
    expect(err.message).toBe('No migration provides this invariant');
    expect(err.why).toBe(
      'No migration provides "backfill-user-status", so the ref cannot require it. Migrations provide "backfill-user-phone".',
    );
    expect(err.nextActions).toEqual([
      {
        kind: 'run-command',
        label:
          'If you just wrote the dataTransform in a migration no database has applied, run its migration.ts with node, then run this command again',
        command: '{bin} migration ref invariant add production backfill-user-status',
      },
      {
        kind: 'run-command',
        label:
          "Or, if a database has applied that migration, provide the id in a new migration from the ref's contract to itself: while the emitted contract is the ref's contract, run this command, add a dataTransform with the id to the migration.ts it writes, and run that file with node",
        command: '{bin} migration new --from production --name <name>',
      },
      {
        kind: 'run-command',
        label: 'Then, if a database has applied that migration, run this command again',
        command: '{bin} migration ref invariant add production backfill-user-status',
      },
      { kind: 'user-choice', label: 'If an id is misspelt, name the id a migration provides.' },
    ]);
    expect(err.code).toBe('MIGRATION.UNKNOWN_INVARIANT');
  });
});

describe('MigrationToolsError base type', () => {
  it('takes next actions in place of a fix', () => {
    const nextActions = [
      { kind: 'run-command', label: 'Sign the database', command: '{bin} db sign' },
    ] as const;
    const error = new MigrationToolsError('MIGRATION.EXAMPLE', 'It failed', {
      why: 'Something is wrong.',
      nextActions,
    });

    expect(error.toEnvelope()).toEqual({
      ok: false,
      code: 'MIGRATION.EXAMPLE',
      severity: 'error',
      summary: 'It failed',
      why: 'Something is wrong.',
      nextActions,
    });
    expect(inspect(new Error('outer', { cause: error }))).toContain("command: 'prisma db sign'");
  });

  const graph = { nodes: new Set(['aaa']) } as unknown as MigrationGraph;

  const structuralEdge = {
    dirName: '20260424T0900_add_posts_table',
    migrationHash: 'mh:abc',
    from: 'empty',
    to: 'a94b',
    invariants: [],
  };

  const factoryInstances: ReadonlyArray<MigrationToolsError> = [
    errorDirectoryExists('/tmp/m/20260101_init'),
    errorMissingFile('ops.json', '/tmp/m/20260101_init', true),
    errorInvalidJson('/tmp/m/20260101_init/migration.json', 'Unexpected token'),
    errorInvalidManifest('/tmp/m/20260101_init/migration.json', 'missing to', true),
    errorInvalidBundledManifest('m/migration.json of the extension "vectors"', 'missing to'),
    errorDescribeMissingEndContract(),
    errorDescribeInvalidMetadata('bad shape'),
    errorOperationsNotArray(),
    errorSpaceHeadRefMissing('app'),
    errorInvalidOperationEntry(0, 'missing id'),
    errorInvalidSlug('!!!'),
    errorInvalidDestName('../outside.json'),
    errorInvalidSpaceId('Bad Space'),
    errorDescriptorHeadHashMismatch({
      extensionId: 'ext',
      recomputedHash: 'a'.repeat(64),
      headRefHash: 'b'.repeat(64),
    }),
    errorDuplicateSpaceId('app'),
    errorSameSourceAndTarget('/tmp/m/20260101_init', 'a'.repeat(64)),
    errorInvalidRefs('/tmp/m/refs.json', 'not an object'),
    errorInvalidRefFile('/tmp/m/refs/prod.json', 'not an object'),
    errorInvalidRefName('BAD NAME'),
    errorInvalidRefValue('not-a-hash'),
    errorDuplicateMigrationHash('mh:abc'),
    errorInvalidInvariantId('has a space'),
    errorDuplicateInvariantInEdge('shared'),
    errorProvidedInvariantsMismatch('/tmp/m/20260101_init/migration.json', ['a'], ['b'], true),
    errorNoInvariantPath(
      {
        spaceId: 'app',
        fromHash: 'a',
        targetHash: 'b',
        required: ['x'],
        missing: ['x'],
        providedBy: [],
        structuralPath: [structuralEdge],
      },
      { nextActions: [ADD_MIGRATION] },
    ),
    errorUnknownInvariant({ refName: 'prod', unknown: ['x'], declared: [] }),
    errorUnknownInvariantToAdd({
      refName: 'prod',
      unknown: ['x'],
      declared: [],
      addCommand: '{bin} migration ref invariant add prod x',
    }),
    errorMigrationHashMismatch('/tmp/m/20260101_init', 'a'.repeat(64), 'b'.repeat(64), true),
    errorRefNotResolvable('prod'),
    errorBundleNotFoundForGraphNode('a'.repeat(64)),
    errorContractDeserializationFailed('/tmp/m/snapshots/x/contract.json', 'bad shape'),
    errorHashNotInGraph('bbb', graph),
    errorContractSnapshotMissing('a'.repeat(64), '/tmp/m/snapshots/x/contract.json'),
    errorContractSnapshotHashMismatch('a'.repeat(64), 'b'.repeat(64), '/tmp/m/snapshots/x'),
    errorMigrationContractViewMissing('MyMigration', 'endContract', 'endContractJson'),
  ];

  it('is a CliStructuredError and keeps the parent name for boundary duck-typing', () => {
    const err = errorDirectoryExists('/tmp/m/20260101_init');
    expect(err).toBeInstanceOf(CliStructuredError);
    expect(err.name).toBe('CliStructuredError');
    expect(CliStructuredError.is(err)).toBe(true);
    expect(MigrationToolsError.is(err)).toBe(true);
  });

  it('says how to write a missing file again when the package has its migration.ts, and does not offer to delete the package', () => {
    const err = errorMissingFile(
      'ops.json',
      join(process.cwd(), 'db/migrations/app/0001_init'),
      true,
    );
    expect(err.nextActions).toEqual([RESTORE, rerun('db/migrations/app/0001_init')]);
  });

  it("offers to delete an application's package that has lost its migration.ts", () => {
    const err = errorMissingFile(
      'ops.json',
      join(process.cwd(), 'db/migrations/app/0001_init'),
      false,
    );
    expect(err.nextActions).toEqual([
      RESTORE,
      {
        kind: 'user-choice',
        label:
          'Or delete the directory if the migration is unwanted and the source TypeScript is gone.',
      },
    ]);
  });

  it("writes an extension's package again with contract emit, and does not offer to delete it for good", () => {
    const err = errorMissingFile(
      'ops.json',
      join(process.cwd(), 'db/migrations/pgvector/0001_init'),
      false,
    );
    expect(err.nextActions).toEqual([
      RESTORE,
      {
        kind: 'run-command',
        label:
          'Or delete the folder db/migrations/pgvector/0001_init and run this command, which emits contract.json from the contract source and writes the folder again from the installed extension when that version of the extension ships this migration',
        command: '{bin} contract emit',
      },
      {
        kind: 'user-choice',
        label: 'Or install a version of the extension that ships its migrations',
      },
    ]);
  });

  it('exposes toEnvelope() with code, summary, why, nextActions, and meta', () => {
    const err = errorDirectoryExists('/tmp/m/20260101_init');
    expect(err.toEnvelope()).toEqual({
      ok: false,
      code: 'MIGRATION.DIR_EXISTS',
      severity: 'error',
      summary: 'Migration directory already exists',
      why: err.why,
      nextActions: [
        {
          kind: 'user-choice',
          label:
            'Use --name to pick a different name, or delete the existing directory and re-run.',
        },
      ],
      meta: { dir: '/tmp/m/20260101_init' },
    });
  });

  it('is() rejects a plain CliStructuredError outside the MIGRATION namespace', () => {
    const err = new CliStructuredError('CONFIG.FILE_NOT_FOUND', 'Config file not found');
    expect(MigrationToolsError.is(err)).toBe(false);
  });

  it('every factory gives a why and at least one next action, and no fix', () => {
    for (const err of factoryInstances) {
      expect(err.why).toBeTypeOf('string');
      expect(err.nextActions?.length).toBeGreaterThan(0);
      expect(err).not.toHaveProperty('fix');
    }
  });
});

describe('a migration package whose files are wrong', () => {
  const app = 'db/migrations/app/0001_init';
  const at = (path: string) => join(process.cwd(), path);
  const actionsWith = (dir: string, hasMigrationTs: boolean) => {
    const manifest = at(`${dir}/migration.json`);
    const ops = at(`${dir}/ops.json`);
    return {
      hashMismatch: errorMigrationHashMismatch(at(dir), 'a', 'b', hasMigrationTs).nextActions,
      invariants: errorProvidedInvariantsMismatch(manifest, ['a'], ['b'], hasMigrationTs)
        .nextActions,
      opsNotJson: errorInvalidPackageJson(ops, 'x', hasMigrationTs).nextActions,
      opsInvalid: errorInvalidManifest(ops, 'x', hasMigrationTs).nextActions,
      manifestNotJson: errorInvalidPackageJson(manifest, 'x', hasMigrationTs).nextActions,
      manifestInvalid: errorInvalidManifest(manifest, 'x', hasMigrationTs).nextActions,
    };
  };

  it('is restored first, and emitted again only when no database has applied it, without a migration.json that cannot be read', () => {
    expect(actionsWith(app, true)).toEqual({
      hashMismatch: [RESTORE, rerun(app)],
      invariants: [RESTORE, rerun(app)],
      opsNotJson: [RESTORE, rerun(app)],
      opsInvalid: [RESTORE, rerun(app)],
      manifestNotJson: [RESTORE, rerunWithoutManifest(app)],
      manifestInvalid: [RESTORE, rerunWithoutManifest(app)],
    });
  });

  it('is only restored when the application lost its migration.ts', () => {
    for (const actions of Object.values(actionsWith(app, false)))
      expect(actions).toEqual([RESTORE]);
  });

  it('is written again by contract emit when it came with an extension, which ships no migration.ts', () => {
    for (const actions of Object.values(actionsWith('migrations/vectors/0001_install', false))) {
      expect(actions).toEqual([
        RESTORE,
        {
          kind: 'run-command',
          label:
            'Or delete the folder migrations/vectors/0001_install and run this command, which emits contract.json from the contract source and writes the folder again from the installed extension when that version of the extension ships this migration',
          command: '{bin} contract emit',
        },
        {
          kind: 'user-choice',
          label: 'Or install a version of the extension that ships its migrations',
        },
      ]);
    }
  });

  it('is left to the extension when it is in the package of one', () => {
    const error = errorInvalidBundledManifest('m/migration.json of the extension "vectors"', 'x');
    expect(error.nextActions).toEqual([
      {
        kind: 'user-choice',
        label:
          'Install another version of the extension, or ask its author to publish a correct one',
      },
      {
        kind: 'user-choice',
        label:
          "Or, if you are the extension's author, run its contract-space build again and publish a new version",
      },
    ]);
  });
});

describe('errorInvalidJson', () => {
  it('deletes the migration.json that the running migration.ts cannot read', () => {
    const error = errorInvalidJson(
      join(process.cwd(), 'migrations/app/0001_init/migration.json'),
      'x',
    );
    expect(error.nextActions).toEqual([RESTORE, rerunWithoutManifest('migrations/app/0001_init')]);
  });

  it('names what writes a contract snapshot again, and no migration.ts', () => {
    expect(errorInvalidJson('/m/snapshots/x/contract.json', 'x').nextActions).toEqual([
      { kind: 'user-choice', label: 'Restore the snapshot from version control' },
      ...REWRITE_SNAPSHOT,
    ]);
  });

  it('names what writes a head ref again, and no migration.ts', () => {
    expect(errorInvalidJson('/m/vectors/refs/head.json', 'x').nextActions).toEqual([
      { kind: 'user-choice', label: 'Restore refs/head.json from version control' },
      {
        kind: 'run-command',
        label:
          "Or, in an application, run this command without `--output-path`, which emits contract.json from the contract source and writes each installed extension's refs/head.json again",
        command: '{bin} contract emit',
      },
      {
        kind: 'user-choice',
        label: 'Or, in an extension package, re-run its contract-space build',
      },
    ]);
  });
});

describe('errorContractDeserializationFailed', () => {
  it('names what writes a contract snapshot again, and no migration.ts', () => {
    expect(
      errorContractDeserializationFailed('/m/snapshots/x/contract.json', 'x').nextActions,
    ).toEqual([
      {
        kind: 'user-choice',
        label: 'If the file was edited by hand, restore it from version control',
      },
      {
        kind: 'open-url',
        label:
          'If an earlier release wrote this snapshot, follow the app upgrade instructions of each release since, which rewrite the contract and its migration snapshots',
        url: APP_UPGRADE_GUIDES_URL,
      },
      ...REWRITE_SNAPSHOT,
    ]);
  });

  it('emits the emitted contract again', () => {
    expect(errorContractDeserializationFailed('/p/contract.json', 'x').nextActions).toEqual([
      { kind: 'run-command', label: 'Emit the contract again', command: '{bin} contract emit' },
      { kind: 'user-choice', label: 'Or restore the file from version control' },
    ]);
  });

  const refusedDefaults = [{ namespaceId: 'public', table: 'Token', column: 'value' }];

  it('keeps the refused defaults of a contract the family refused', () => {
    const cause = new ContractValidationError('refused', 'storage', { refusedDefaults });
    expect(
      errorContractDeserializationFailed('/m/snapshots/x/contract.json', 'refused', { cause }).meta,
    ).toEqual({ refusedDefaults, filePath: '/m/snapshots/x/contract.json', message: 'refused' });
  });

  it('carries only the file and message for any other failure', () => {
    expect(
      errorContractDeserializationFailed('/m/contract.json', 'bad shape', {
        cause: new Error('bad shape'),
      }).meta,
    ).toEqual({ filePath: '/m/contract.json', message: 'bad shape' });
  });
});

describe('errorInvalidRefFile', () => {
  it('describes the ref file when no policy is at fault', () => {
    expect(errorInvalidRefFile('/m/app/refs/prod.json', 'bad').nextActions).toEqual([
      {
        kind: 'user-choice',
        label:
          'Make the ref file valid JSON of the form { "formatVersion": 1, "hash": "<64 hex chars>", "invariants": ["..."] }, with an optional "policies" object.',
      },
    ]);
  });

  it.each([
    {
      path: 'change[0]',
      label: 'Set policies.change[0] to "migrate" or "reconcile".',
    },
    {
      path: 'change',
      label: 'Set policies.change to a non-empty list whose items are "migrate" or "reconcile".',
    },
    {
      path: 'dataProtection.dataLoss',
      label:
        'Set policies.dataProtection.dataLoss to "data-loss-forbidden", "data-loss-with-consent" or "data-loss-permitted".',
    },
    {
      path: 'dataProtection.accessWidening',
      label:
        'Set policies.dataProtection.accessWidening to "access-widening-forbidden", "access-widening-with-consent" or "access-widening-permitted".',
    },
    {
      path: 'dataProtection',
      label:
        'Set policies.dataProtection to an object with "dataLoss" and "accessWidening", each optional.',
    },
    {
      path: '',
      label: 'Set policies to an object with "change" and "dataProtection", each optional.',
    },
    { path: 'dataProtection.dataloss', label: 'Remove policies.dataProtection.dataloss.' },
  ])('names the policy key at fault and its allowed values: $path', ({ path, label }) => {
    expect(
      errorInvalidRefFile('/m/app/refs/prod.json', 'bad', [{ path, problem: 'is wrong' }])
        .nextActions,
    ).toEqual([{ kind: 'user-choice', label }]);
  });

  it('gives one sentence per policy key at fault', () => {
    expect(
      errorInvalidRefFile('/m/app/refs/prod.json', 'bad', [
        { path: 'change[1]', problem: 'is wrong' },
        { path: 'extra', problem: 'must be removed' },
      ]).nextActions,
    ).toEqual([
      {
        kind: 'user-choice',
        label: 'Set policies.change[1] to "migrate" or "reconcile". Remove policies.extra.',
      },
    ]);
  });
});

describe('errorDescriptorHeadHashMismatch', () => {
  it('names an extension built for an earlier release as the likely cause, and tells the application and the author what to do', () => {
    const error = errorDescriptorHeadHashMismatch({
      extensionId: 'vectors',
      recomputedHash: 'a'.repeat(64),
      headRefHash: 'b'.repeat(64),
    });
    expect({ why: error.why, nextActions: error.nextActions }).toEqual({
      why: `The extension "vectors" names its contract by the hash ${'b'.repeat(64)}, but this release of Prisma computes ${'a'.repeat(64)} for it. The extension was most likely built for an earlier release of Prisma 8, whose hash rules differ; otherwise its contract changed without its build running again.`,

      nextActions: [
        {
          kind: 'open-url',
          label:
            'In an application, upgrade "vectors" to its version for this release of Prisma, as the app upgrade instructions say; if there is none, ask its author to publish one',
          url: APP_UPGRADE_GUIDES_URL,
        },
        {
          kind: 'open-url',
          label:
            "If you are the extension's author, follow the extension upgrade instructions of each release since the one it was built for, which rewrite every contract hash, and publish a new version",
          url: `${UPGRADE_GUIDES_URL}/extension`,
        },
        {
          kind: 'user-choice',
          label:
            "Or, if you are the extension's author and it was built for this release, run its build again and publish a new version",
        },
      ],
    });
  });
});

describe('errorContractSnapshotContentMismatch', () => {
  it('names the hash upgrade as the likely cause, then advises restoring the snapshot, or deleting it and writing it again where a command does', () => {
    const hash = 'a'.repeat(64);
    const jsonPath = `/p/migrations/snapshots/${hash}/contract.json`;
    const error = errorContractSnapshotContentMismatch({
      storageHash: hash,
      computedHash: 'b'.repeat(64),
      jsonPath,
    });

    expect({ why: error.why, nextActions: error.nextActions }).toEqual({
      why: `The contract snapshot at "${jsonPath}" is addressed by storage hash ${hash}, but its content recomputes to ${'b'.repeat(64)}. Either the project was upgraded from an earlier release of Prisma 8 without the upgrade step that rewrites every contract hash, or the file has been edited (or corrupted) since it was written. A command writes a snapshot only where none exists.`,

      nextActions: [
        {
          kind: 'open-url',
          label:
            'If the project was upgraded from an earlier release of Prisma 8, follow the app upgrade instructions of each release since, which rewrite every contract hash',
          url: APP_UPGRADE_GUIDES_URL,
        },
        { kind: 'user-choice', label: 'Otherwise restore the snapshot from version control' },
        ...REWRITE_SNAPSHOT,
      ],
    });
  });
});

describe('errorSameSourceAndTarget', () => {
  it('names the migration and the contract it starts and ends at, and puts the change before the re-emit', () => {
    const error = errorSameSourceAndTarget('/tmp/m/20260101_init', 'a'.repeat(64));
    expect({ code: error.code, nextActions: error.nextActions, meta: error.meta }).toEqual({
      code: 'MIGRATION.SAME_SOURCE_AND_TARGET',
      nextActions: [
        {
          kind: 'user-choice',
          label: 'Either change the contract so from ≠ to, or add a dataTransform op.',
        },
        {
          kind: 'run-command',
          label:
            'Then re-emit the package, adding the `--config <path>` you gave this command, if any',
          command: `node "${relative(process.cwd(), '/tmp/m/20260101_init')}/migration.ts"`,
        },
        { kind: 'user-choice', label: 'Or delete the directory if the migration is unwanted.' },
      ],
      meta: { dirName: '20260101_init', storageHash: 'a'.repeat(64) },
    });
  });
});

describe('errorInstalledSpaceUnreachable', () => {
  const args = { spaceId: '_prisma', signatureHash: 'sha256:a', headRefHash: 'sha256:b' };
  const recorded =
    'The records Prisma keeps for itself in this database are at contract sha256:a, which the installed Prisma packages never reach: their newest is sha256:b.';

  it("names Prisma's own records in its summary, and the space and signature in its meta", () => {
    const error = errorInstalledSpaceUnreachable({ ...args, reason: 'unknownContract' });

    expect({ message: error.message, meta: error.meta }).toEqual({
      message:
        'The records Prisma keeps for itself in this database are at a contract the installed Prisma does not know',
      meta: {
        spaceId: '_prisma',
        signature: { storageHash: 'sha256:a' },
        headRefHash: 'sha256:b',
        reason: 'unknownContract',
      },
    });
  });

  it('names any other space it is given, since applyInstalledContractSpace takes any', () => {
    const error = errorInstalledSpaceUnreachable({
      ...args,
      spaceId: 'pgvector',
      reason: 'unknownContract',
    });

    expect({ message: error.message, why: error.why }).toEqual({
      message:
        'The database\'s contract space "pgvector" is at a contract the installed Prisma does not know',
      why: 'The database records contract space "pgvector" at contract sha256:a, which the installed Prisma packages never reach: their newest is sha256:b. The space\'s ledger never recorded sha256:b, so no release of this major version brought the database there from this release\'s form; a release of another major version, or a change by hand, did.',
    });
  });

  it('says why for each reason', () => {
    const advice = (reason: string) => {
      const error = errorInstalledSpaceUnreachable({ ...args, reason });
      return { why: error.why, nextActions: error.nextActions, reason: error.meta?.['reason'] };
    };
    expect([advice('laterMajor'), advice('unknownContract')]).toEqual([
      {
        why: `${recorded} They also record an invariant that no migration of the installed packages provides, which only a release of a later major version of Prisma writes. That release changed these records in a way this release cannot read.`,
        nextActions: [
          {
            kind: 'user-choice',
            label:
              'Use the release of the later major version that changed this database, or a newer one, for every command against it.',
          },
        ],
        reason: 'laterMajor',
      },
      {
        why: `${recorded} Their ledger never recorded sha256:b, so no release of this major version brought the database there from this release's form; a release of another major version, or a change by hand, did.`,
        nextActions: [
          {
            kind: 'user-choice',
            label:
              'Use the Prisma release that last changed this database, or a newer one, and run the command again.',
          },
        ],
        reason: 'unknownContract',
      },
    ]);
  });

  it('treats a reason its own release cannot produce as a bug', () => {
    expect(() => errorInstalledSpaceUnreachable({ ...args, reason: 'movedAway' })).toThrow(
      InvariantError,
    );
  });
});

describe('errorSpaceHeadRefMissing', () => {
  it('gives the command that writes the head refs again, and the other ways', () => {
    expect(errorSpaceHeadRefMissing('app').nextActions).toEqual([
      {
        kind: 'run-command',
        label:
          "In an application, run this command without `--output-path`, which writes each installed extension's refs/head.json again",
        command: '{bin} contract emit',
      },
      {
        kind: 'user-choice',
        label: 'In an extension package, re-run its contract-space build',
      },
      {
        kind: 'user-choice',
        label: 'Or restore refs/head.json from version control.',
      },
    ]);
  });
});

describe('errorBundleNotFoundForGraphNode', () => {
  it('says what to name, or which command lists it', () => {
    expect(errorBundleNotFoundForGraphNode('a'.repeat(64)).nextActions).toEqual([
      {
        kind: 'user-choice',
        label: 'Provide a ref or hash that corresponds to an existing migration package',
      },
      {
        kind: 'run-command',
        label: 'Or see available migrations',
        command: '{bin} migration list',
      },
    ]);
  });
});

describe('errorContractSnapshotReplaceFailed', () => {
  it('gives the command that writes the snapshot again, or the folder to move back', () => {
    expect(
      errorContractSnapshotReplaceFailed({
        storageHash: 'a'.repeat(64),
        dir: 'm/snapshots/a',
        previousDir: 'm/snapshots/a.old',
        cause: new Error('busy'),
      }).nextActions,
    ).toEqual([
      {
        kind: 'run-command',
        label: 'Write the snapshot again, then delete "m/snapshots/a.old"',
        command: '{bin} contract emit',
      },
      { kind: 'user-choice', label: 'Or move "m/snapshots/a.old" back to "m/snapshots/a".' },
    ]);
  });
});
