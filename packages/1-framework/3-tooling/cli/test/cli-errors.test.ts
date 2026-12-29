import { EMPTY_CONTRACT_HASH } from '@internal/migration-tools/constants';
import { docsUrlFor } from '@internal/utils/structured-error';
import { describe, expect, it } from 'vitest';
import {
  buildNeverPlannedFailure,
  buildPathNotFoundFailure,
} from '../src/control-api/operations/migrate';
import {
  errorContractNotInGraph,
  errorDriverRequired,
  errorPathUnreachable,
  errorPlanOriginUnknown,
  errorRefSetBundleNotFound,
  errorRefSetEmptySentinel,
  errorRefSetHashNotInGraph,
  errorSnapshotMissing,
  errorSpaceNotFound,
  mapRefResolutionError,
  type PathUnreachable,
  planThenApply,
} from '../src/utils/cli-errors';
import type { CliInvocation } from '../src/utils/printed-command';
import { buildGraph, entry } from './utils/graph-helpers';
import { reference } from './utils/plan-origins';

const DEFAULT = { kind: 'default' } as const;

describe('CliStructuredError.toEnvelope()', () => {
  it('converts driver required error to envelope with CONFIG.DRIVER_REQUIRED', () => {
    const error = errorDriverRequired();
    const envelope = error.toEnvelope();

    expect(envelope.code).toBe('CONFIG.DRIVER_REQUIRED');
    expect(envelope.summary).toBe('Driver is required for DB-connected commands');
    expect(envelope.fix).toBe(
      'Add a control-plane driver to prisma.config.ts (e.g. import a driver descriptor and set `driver: postgresDriver`)',
    );
    expect(envelope.docsUrl).toBe(docsUrlFor('CONFIG.DRIVER_REQUIRED'));
  });
});

const INVOCATION: CliInvocation = { cwd: '/project', configPath: undefined, dbGiven: false };

describe('errorPathUnreachable', () => {
  const targetHash = `${'a'.repeat(64)}`;
  const fromHash = `${'b'.repeat(64)}`;

  it('emits a fully-qualified --from --to --name plan step plus a migrate apply step for the pathUnreachable runner kind', () => {
    const failure: PathUnreachable = {
      summary: 'Current contract has no planned migration path',
      why: 'Cannot reach target.',
      meta: { spaceId: 'app', kind: 'pathUnreachable', fromHash, targetHash },
    };
    const envelope = errorPathUnreachable(
      failure,
      planThenApply({ from: reference(fromHash), to: reference(targetHash) }, INVOCATION),
    ).toEnvelope();
    expect(envelope.code).toBe('MIGRATION.PATH_UNREACHABLE');
    expect(envelope.fix).toContain(`{bin} migration plan --from ${fromHash} --to ${targetHash}`);
    expect(envelope.fix).toContain(`{bin} db migrate --to ${targetHash}`);
    expect(envelope.fix).toContain('{bin} migration list');
    expect(envelope.fix).toContain('{bin} migration show');
    expect((envelope.fix ?? '').toLowerCase()).toContain('destructive');
    expect(envelope.fix ?? '').toContain('Plan a rename with --rename old:new');
  });

  it('composes buildPathNotFoundFailure why with the fix into one plan-then-apply sequence', () => {
    // Drive the real failure producer so the `why` text is the one users see,
    // not a stub — then assert it composes with the fix without both
    // independently telling the user to run `migration plan`.
    const failure = buildPathNotFoundFailure(
      'app',
      fromHash,
      targetHash,
      { from: reference(fromHash), to: reference(targetHash) },
      INVOCATION,
    );
    const envelope = failure.toEnvelope();

    // why: names both endpoints + the absence of an edge; does NOT itself
    // prescribe running the planner (that is the fix's job).
    expect(envelope.why).toContain(fromHash);
    expect(envelope.why).toContain(targetHash);
    expect(envelope.why?.toLowerCase()).toContain('no migration edge');
    expect(envelope.why).not.toContain('migration plan');

    // fix: the plan-then-apply sequence pointing at the now-working command.
    expect(envelope.fix).toContain(`{bin} migration plan --from ${fromHash} --to ${targetHash}`);
    expect(envelope.fix).toContain(`{bin} db migrate --to ${targetHash}`);
    expect((envelope.fix ?? '').toLowerCase()).toContain('destructive');
    expect(envelope.fix ?? '').toContain('Plan a rename with --rename old:new');
  });

  it('names the empty contract when the space has no signature', () => {
    const envelope = buildPathNotFoundFailure(
      'app',
      EMPTY_CONTRACT_HASH,
      targetHash,
      { from: reference(fromHash), to: reference(targetHash) },
      INVOCATION,
    ).toEnvelope();

    expect(envelope.why).toContain('No migration edge connects the empty contract to the target');
    expect(envelope.meta?.['fromHash']).toBe(EMPTY_CONTRACT_HASH);
    expect(envelope.fix).toContain(`{bin} migration plan --from ${fromHash} --to ${targetHash}`);
  });

  it('leaves --to out of both steps when the target is the emitted contract, which no migration or ref names yet', () => {
    const error = buildPathNotFoundFailure(
      'app',
      fromHash,
      targetHash,
      { from: reference(fromHash), to: DEFAULT },
      INVOCATION,
    );

    expect(error.nextActions?.slice(0, 4)).toEqual([
      {
        kind: 'run-command',
        label: 'Plan the missing edge',
        command: `{bin} migration plan --from ${fromHash}`,
      },
      {
        kind: 'run-command',
        label:
          'If you planned this change before, copy its data changes from the old migration.ts into the new one, then run that file',
        command: 'node <migration directory>/migration.ts',
      },
      {
        kind: 'run-command',
        label:
          'Leave refs that deploy elsewhere: each moves when you release to its environment. If a ref, such as `production`, deploys to this database, point it at the new migration',
        command: '{bin} migration ref set <ref> <new migration>',
      },
      { kind: 'run-command', label: 'Apply it', command: '{bin} db migrate' },
    ]);
    expect(error.toEnvelope().fix).toContain(
      [
        'Plan the missing edge, then apply it:',
        `  1. {bin} migration plan --from ${fromHash}`,
        '  2. If you planned this change before, copy its data changes from the old migration.ts into the new one, then run that file: node <migration directory>/migration.ts',
        '  3. Leave refs that deploy elsewhere: each moves when you release to its environment. If a ref, such as `production`, deploys to this database, point it at the new migration: {bin} migration ref set <ref> <new migration>',
        '  4. {bin} db migrate',
      ].join('\n'),
    );
    expect(error.toEnvelope().meta).toEqual({
      spaceId: 'app',
      kind: 'pathUnreachable',
      fromHash,
      targetHash,
    });
  });

  it('names a ref target by its name in both steps', () => {
    const error = buildPathNotFoundFailure(
      'app',
      fromHash,
      targetHash,
      { from: reference(fromHash), to: reference('production') },
      INVOCATION,
    );

    expect(error.nextActions?.slice(0, 2)).toEqual([
      {
        kind: 'run-command',
        label: 'Plan the missing edge',
        command: `{bin} migration plan --from ${fromHash} --to production`,
      },
      { kind: 'run-command', label: 'Apply it', command: '{bin} db migrate --to production' },
    ]);
  });

  it('leaves out --from and --to when neither has an argument', () => {
    const error = buildPathNotFoundFailure(
      'app',
      EMPTY_CONTRACT_HASH,
      targetHash,
      { from: DEFAULT, to: DEFAULT },
      INVOCATION,
    );

    expect(error.nextActions?.slice(0, 4)).toEqual([
      {
        kind: 'run-command',
        label: 'Plan the missing edge',
        command: '{bin} migration plan',
      },
      {
        kind: 'run-command',
        label:
          'If you planned this change before, copy its data changes from the old migration.ts into the new one, then run that file',
        command: 'node <migration directory>/migration.ts',
      },
      {
        kind: 'run-command',
        label:
          'Leave refs that deploy elsewhere: each moves when you release to its environment. If a ref, such as `production`, deploys to this database, point it at the new migration',
        command: '{bin} migration ref set <ref> <new migration>',
      },
      { kind: 'run-command', label: 'Apply it', command: '{bin} db migrate' },
    ]);
  });

  it('repeats the --config and --db the CLI was given, so the commands run as printed', () => {
    const error = buildPathNotFoundFailure(
      'app',
      fromHash,
      targetHash,
      { from: reference(fromHash), to: DEFAULT },
      {
        cwd: '/project',
        configPath: 'apps/api/prisma.config.ts',
        dbGiven: true,
      },
    );

    expect(
      error.nextActions?.map((action) => (action.kind === 'run-command' ? action.command : null)),
    ).toEqual([
      `{bin} migration plan --from ${fromHash} --config apps/api/prisma.config.ts`,
      'node <migration directory>/migration.ts --config apps/api/prisma.config.ts',
      '{bin} migration ref set <ref> <new migration> --config apps/api/prisma.config.ts',
      '{bin} db migrate --config apps/api/prisma.config.ts --db <url>',
      null,
      null,
      '{bin} migration list --config apps/api/prisma.config.ts',
      '{bin} migration show <bundle> --config apps/api/prisma.config.ts',
    ]);
  });

  it('applies with the db migrate the user ran, flags included', () => {
    const error = buildPathNotFoundFailure(
      'app',
      fromHash,
      targetHash,
      { from: reference(fromHash), to: reference('production') },
      {
        ...INVOCATION,
        rerunArgs: ['--to', 'production', '--permit-policy-change'],
      },
    );

    expect(error.nextActions?.slice(0, 2)).toEqual([
      {
        kind: 'run-command',
        label: 'Plan the missing edge',
        command: `{bin} migration plan --from ${fromHash} --to production`,
      },
      {
        kind: 'run-command',
        label: 'Apply it',
        command: '{bin} db migrate --to production --permit-policy-change',
      },
    ]);
  });

  it('plans to the ref the run named and applies with its flags when the space has no migrations', () => {
    const error = buildNeverPlannedFailure(
      'app',
      targetHash,
      'migrations',
      { from: reference('@empty'), to: reference('production') },
      { ...INVOCATION, rerunArgs: ['--to', 'production'] },
    );

    expect(error.nextActions?.slice(0, 2)).toEqual([
      {
        kind: 'run-command',
        label: 'Plan the missing edge',
        command: '{bin} migration plan --from @empty --to production',
      },
      { kind: 'run-command', label: 'Apply it', command: '{bin} db migrate --to production' },
    ]);
  });

  it('composes buildNeverPlannedFailure why with the fix into one plan-then-apply sequence', () => {
    const envelope = buildNeverPlannedFailure(
      'app',
      targetHash,
      'migrations-postgres',
      { from: reference('@empty'), to: DEFAULT },
      INVOCATION,
    ).toEnvelope();

    expect(envelope.why).toContain(targetHash);
    expect(envelope.why).toContain('migrations-postgres/app/');
    expect(envelope.why?.toLowerCase()).toContain('no migrations');
    expect(envelope.why).not.toContain('migration plan');

    // A never-planned space has an empty graph; the fix must not
    // prescribe a `--to <hash>` the empty graph cannot resolve.
    expect(envelope.fix).toContain('{bin} migration plan --from @empty');
    expect(envelope.fix).toContain('{bin} db migrate');
    expect(envelope.fix).not.toContain('--to');
    expect((envelope.fix ?? '').toLowerCase()).toContain('destructive');
    expect(envelope.fix ?? '').toContain('Plan a rename with --rename old:new');
  });
});

describe('errorRefSetHashNotInGraph', () => {
  const resolvedHash = `${'x'.repeat(64)}`;
  const reachableHashes = [`${'a'.repeat(64)}`, `${'b'.repeat(64)}`];

  it('emits MIGRATION.HASH_NOT_IN_GRAPH with the reachable hashes', () => {
    const envelope = errorRefSetHashNotInGraph(resolvedHash, reachableHashes).toEnvelope();
    expect(envelope.code).toBe('MIGRATION.HASH_NOT_IN_GRAPH');
    expect(envelope.meta).toEqual({ storageHash: resolvedHash, reachableHashes });
    expect(envelope.fix).toContain('`to` hash of an on-disk migration');
    expect(envelope.fix).toContain('{bin} migration list');
  });

  it('describes an empty migration graph in the why line', () => {
    const envelope = errorRefSetHashNotInGraph(resolvedHash, []).toEnvelope();
    expect(envelope.why).toContain('empty');
    expect(envelope.fix).toContain('migration plan');
  });
});

const ONE_END_SPACE = {
  graph: buildGraph([entry(EMPTY_CONTRACT_HASH, 'b'.repeat(64), 'initial')]),
  refs: {},
};

describe('errorPlanOriginUnknown', () => {
  it('offers db update only for a database whose migration history does not need to be kept', () => {
    expect(errorPlanOriginUnknown([], ONE_END_SPACE).fix?.split('\n')[0]).toBe(
      `Point the db ref at the contract your database is at with \`{bin} migration ref set db <contract>\`, replacing <contract> with \`${'b'.repeat(64)}\`, or, on a database whose migration history does not need to be kept, advance it via \`{bin} db update\`.`,
    );
  });
});

describe('the db ref choice when the history ends past contracts the database may be at', () => {
  const FIRST = 'a'.repeat(64);
  const END = 'b'.repeat(64);
  const twoMigrations = {
    graph: buildGraph([entry(EMPTY_CONTRACT_HASH, FIRST, 'initial'), entry(FIRST, END, 'second')]),
    refs: {},
  };

  it.each([['errorPlanOriginUnknown', () => errorPlanOriginUnknown([], twoMigrations)]] as const)(
    '%s does not limit the db ref to where the history ends',
    (_, make) => {
      const labels = (make().nextActions ?? []).map(({ label }) => label);
      expect(labels.filter((label) => label.startsWith('Point the db ref'))).toEqual([
        "Point the db ref at the contract your database is at with `{bin} migration ref set db <contract>`, replacing <contract> with a contract `{bin} migration list` shows (`{bin} migration status` shows the contract the database's signature names)",
      ]);
      expect(labels.find((label) => label.startsWith('Plan from an explicit origin'))).toContain(
        `with \`{bin} migration plan --from ${END}\`. `,
      );
    },
  );
});

describe('errorPlanOriginUnknown with no ref to plan from', () => {
  const END = 'b'.repeat(64);

  it.each([['errorPlanOriginUnknown', () => errorPlanOriginUnknown([], ONE_END_SPACE)]] as const)(
    '%s gives the explicit plan as a choice from where the history ends',
    (_, make) => {
      const action = make().nextActions?.find(({ label }) =>
        label.startsWith('Plan from an explicit origin'),
      );
      expect(action).toMatchObject({
        kind: 'user-choice',
        label: expect.stringContaining(`with \`{bin} migration plan --from ${END}\`. `),
      });
    },
  );
});

describe('errorPlanOriginUnknown under --config', () => {
  const END = 'b'.repeat(64);
  const CONFIG = 'apps/api/prisma.config.ts';
  const invocation = { cwd: '/work', configPath: CONFIG, dbGiven: false };
  const STAGING = [{ name: 'staging', hash: END }];

  it('repeat the --config in every command they print', () => {
    const unknown = errorPlanOriginUnknown([], ONE_END_SPACE, invocation);
    const withRef = errorPlanOriginUnknown(STAGING, ONE_END_SPACE, invocation);
    expect({
      unknown: unknown.nextActions,
      withRef: withRef.fix?.split('\n')[1],
      withRefActions: withRef.nextActions?.filter(({ kind }) => kind === 'run-command'),
    }).toEqual({
      unknown: [
        {
          kind: 'user-choice',
          label: `Point the db ref at the contract your database is at with \`{bin} migration ref set db <contract> --config ${CONFIG}\`, replacing <contract> with \`${END}\``,
        },
        {
          kind: 'user-choice',
          label: `Plan from an explicit origin with \`{bin} migration plan --from ${END} --config ${CONFIG}\`. No \`db\` ref and no --from say where the plan starts.`,
        },
        {
          kind: 'run-command',
          label: 'Plan from an empty database deliberately',
          command: `{bin} migration plan --from @empty --config ${CONFIG}`,
        },
      ],
      withRef: `Or pass the origin explicitly: \`{bin} migration plan --from staging --config ${CONFIG}\`.`,
      withRefActions: [
        {
          kind: 'run-command',
          label: 'Plan from staging',
          command: `{bin} migration plan --from staging --config ${CONFIG}`,
        },
        {
          kind: 'run-command',
          label: 'Plan from an empty database deliberately',
          command: `{bin} migration plan --from @empty --config ${CONFIG}`,
        },
      ],
    });
  });

  it('names a contract migration list shows with the --config when the history has no end to name', () => {
    const unread = { graph: buildGraph([]), refs: {} };
    expect(errorPlanOriginUnknown([], unread, invocation).nextActions?.[0]).toEqual({
      kind: 'user-choice',
      label: `Point the db ref at the contract your database is at with \`{bin} migration ref set db <contract> --config ${CONFIG}\`, replacing <contract> with a contract \`{bin} migration list --config ${CONFIG}\` shows`,
    });
  });
});

describe('errorContractNotInGraph', () => {
  const FIRST = 'a'.repeat(64);
  const END = 'b'.repeat(64);
  const OTHER_END = 'e'.repeat(64);
  const OFF_GRAPH = 'c'.repeat(64);
  const CONFIG = 'apps/api/prisma.config.ts';
  const invocation = { cwd: '/work', configPath: CONFIG, dbGiven: false };
  const linear = {
    graph: buildGraph([entry(EMPTY_CONTRACT_HASH, FIRST, 'initial'), entry(FIRST, END, 'second')]),
    refs: {},
  };
  const forked = {
    graph: buildGraph([
      entry(EMPTY_CONTRACT_HASH, FIRST, 'initial'),
      entry(FIRST, END, 'add_posts'),
      entry(FIRST, OTHER_END, 'add_tags'),
    ]),
    refs: {},
  };

  it('tells the user to plan a migration from the end of the migration graph to the emitted contract, the db ref at it', () => {
    const envelope = errorContractNotInGraph(OFF_GRAPH, 'db', {
      ...linear,
      emittedHash: OFF_GRAPH,
    }).toEnvelope();
    expect(envelope).toMatchObject({
      code: 'MIGRATION.HASH_NOT_IN_GRAPH',
      summary: `The \`db\` ref points at contract \`${OFF_GRAPH}\`, which is not present in your migration graph`,
      fix: 'Plan a migration to the emitted contract from the end of your migration graph with `{bin} migration plan --from second`.',
      nextActions: [
        {
          kind: 'run-command',
          label: 'Plan a migration to the emitted contract',
          command: '{bin} migration plan --from second',
        },
      ],
      meta: {
        storageHash: OFF_GRAPH,
        ref: { name: 'db' },
        reachableRefs: [],
        historyEndDirectories: ['second'],
      },
    });
    expect(envelope.why).toContain('can only start from a contract that a migration ends at');
    expect(JSON.stringify(envelope)).not.toContain('ref set');
    expect(JSON.stringify(envelope)).not.toContain('--to');
  });

  it('says to run db update after the plan when the db ref is at another contract than the emitted one, and repeats the flags of the command', () => {
    const error = errorContractNotInGraph(
      OFF_GRAPH,
      'db',
      { ...linear, emittedHash: END },
      {
        invocation,
        rerun: { command: 'migration plan', flags: ['--backfill User.plan', '--name', 'add_plan'] },
      },
    );
    expect({ fix: error.fix, nextActions: error.nextActions }).toEqual({
      fix: `Plan a migration to the emitted contract from the end of your migration graph with \`{bin} migration plan --from second --backfill User.plan --name add_plan --config ${CONFIG}\`. Once it is written, run \`{bin} db update --advance-ref db --config ${CONFIG}\`, so the development database and the \`db\` ref reach the emitted contract.`,
      nextActions: [
        {
          kind: 'run-command',
          label: 'Plan a migration to the emitted contract',
          command: `{bin} migration plan --from second --backfill User.plan --name add_plan --config ${CONFIG}`,
        },
        {
          kind: 'run-command',
          label: 'Then bring the development database and the db ref to the emitted contract',
          command: `{bin} db update --advance-ref db --config ${CONFIG}`,
        },
      ],
    });
  });

  it('names the db ref in the db update it prints when the config has no connection, since db update --db advances no ref', () => {
    const error = errorContractNotInGraph(
      OFF_GRAPH,
      'db',
      { ...linear, emittedHash: END },
      { invocation: { ...invocation, configLacksConnection: true } },
    );
    expect(error.nextActions?.at(-1)).toEqual({
      kind: 'run-command',
      label: 'Then bring the development database and the db ref to the emitted contract',
      command: `{bin} db update --advance-ref db --config ${CONFIG} --db <url>`,
    });
  });

  it('gives migration new the migration new to run from each end of a forked migration graph', () => {
    const error = errorContractNotInGraph(
      OFF_GRAPH,
      'db',
      { ...forked, emittedHash: END },
      { rerun: { command: 'migration new', flags: ['--name', 'backfill'] } },
    );
    expect(error.fix).toBe(
      'Write a migration to the emitted contract from the end this branch builds on, one of the 2 ends of your migration graph, with one of `{bin} migration new --from add_posts --name backfill`, `{bin} migration new --from add_tags --name backfill`. Once it is written, run `{bin} db update --advance-ref db`, so the development database and the `db` ref reach the emitted contract.',
    );
    expect(error.nextActions).toEqual([
      {
        kind: 'run-command',
        label: 'If this branch builds on add_posts: write a migration to the emitted contract',
        command: '{bin} migration new --from add_posts --name backfill',
      },
      {
        kind: 'run-command',
        label: 'If this branch builds on add_tags: write a migration to the emitted contract',
        command: '{bin} migration new --from add_tags --name backfill',
      },
      {
        kind: 'run-command',
        label: 'Then bring the development database and the db ref to the emitted contract',
        command: '{bin} db update --advance-ref db',
      },
    ]);
  });

  it('plans to a ref other than db, which stands for a database at its contract, then runs the command again, with no db update', () => {
    const error = errorContractNotInGraph(
      OFF_GRAPH,
      'staging',
      { ...linear, emittedHash: END },
      { invocation, rerun: { command: 'migration plan', flags: ['--name', 'add_plan'] } },
    );
    expect({ message: error.message, fix: error.fix, nextActions: error.nextActions }).toEqual({
      message: `The \`staging\` ref points at contract \`${OFF_GRAPH}\`, which is not present in your migration graph`,
      fix: `Plan the migration that reaches the contract the \`staging\` ref points at from the end of your migration graph with \`{bin} migration plan --from second --to staging --name=staging --config ${CONFIG}\`, which adds it to the migration graph. Then run \`{bin} migration plan --from staging --name add_plan --config ${CONFIG}\` again.`,
      nextActions: [
        {
          kind: 'run-command',
          label: 'Plan a migration to the contract the staging ref points at',
          command: `{bin} migration plan --from second --to staging --name=staging --config ${CONFIG}`,
        },
        {
          kind: 'run-command',
          label: 'Then run the command again',
          command: `{bin} migration plan --from staging --name add_plan --config ${CONFIG}`,
        },
      ],
    });
  });

  const rolledBack = {
    graph: buildGraph([
      entry(EMPTY_CONTRACT_HASH, FIRST, 'initial'),
      entry(FIRST, EMPTY_CONTRACT_HASH, 'rollback'),
    ]),
    refs: {},
    emittedHash: OFF_GRAPH,
  };
  it('names the plan without the statements when no end can carry them, keeping --name', () => {
    const rerun = {
      command: 'migration plan',
      flags: ['--backfill User.plan', '--name', 'add_plan'],
    } as const;
    const db = errorContractNotInGraph(OFF_GRAPH, 'db', rolledBack, { rerun });
    const hash = errorContractNotInGraph(OFF_GRAPH, undefined, rolledBack, { rerun });
    const planWithout = [
      {
        kind: 'run-command',
        label: 'Plan without the statements',
        command: '{bin} migration plan --from @empty --name add_plan',
      },
    ];
    expect({ db: db.nextActions, hash: hash.nextActions, fix: db.fix }).toEqual({
      db: planWithout,
      hash: planWithout,
      fix: 'No plan from the end of your migration graph can carry the --rename, --delete, --convert or --backfill this command was given: A plan from `@empty` creates every model, so its statements name nothing it can resolve. Plan without them from the end of your migration graph with `{bin} migration plan --from @empty --name add_plan`.',
    });
  });

  it('keeps --name on a plan from an end at the empty contract when the command carries no statements', () => {
    const error = errorContractNotInGraph(OFF_GRAPH, 'db', rolledBack, {
      rerun: { command: 'migration plan', flags: ['--name', 'add_plan'] },
    });
    expect(error.nextActions).toEqual([
      {
        kind: 'run-command',
        label: 'Plan a migration to the emitted contract',
        command: '{bin} migration plan --from @empty --name add_plan',
      },
    ]);
  });

  it("repeats the user's --to in the full-hash advice", () => {
    const error = errorContractNotInGraph(
      OFF_GRAPH,
      undefined,
      { ...linear, refs: { staging: { hash: END, invariants: [] } } },
      { rerun: { command: 'migration plan', to: 'production', flags: ['--name', 'add_plan'] } },
    );
    expect(error.nextActions).toEqual([
      {
        kind: 'run-command',
        label: 'Plan from staging',
        command: '{bin} migration plan --from staging --to production --name add_plan',
      },
    ]);
  });

  it("leaves the user's --to out of the db ref's plan, and repeats it in the rerun for another ref", () => {
    const rerun = {
      command: 'migration plan',
      to: 'production',
      flags: ['--name', 'add_plan'],
    } as const;
    const db = errorContractNotInGraph(
      OFF_GRAPH,
      'db',
      { ...linear, emittedHash: OFF_GRAPH },
      { rerun },
    );
    const staging = errorContractNotInGraph(OFF_GRAPH, 'staging', linear, { rerun });
    expect({
      db: db.nextActions?.map(({ command }) => command),
      staging: staging.nextActions?.map(({ command }) => command),
    }).toEqual({
      db: ['{bin} migration plan --from second --name add_plan'],
      staging: [
        '{bin} migration plan --from second --to staging --name=staging',
        '{bin} migration plan --from staging --to production --name add_plan',
      ],
    });
  });

  it('names an end by its hash when its directory name is also a ref', () => {
    const named = {
      graph: buildGraph([entry(EMPTY_CONTRACT_HASH, FIRST, 'initial'), entry(FIRST, END, 'db')]),
      refs: { db: { hash: OFF_GRAPH, invariants: [] } },
      emittedHash: OFF_GRAPH,
    };
    expect(errorContractNotInGraph(OFF_GRAPH, 'db', named).nextActions).toEqual([
      {
        kind: 'run-command',
        label: 'Plan a migration to the emitted contract',
        command: `{bin} migration plan --from ${END}`,
      },
    ]);
  });

  it('starts at @empty for a ref at the empty contract, so the plan carries no statements', () => {
    const error = errorContractNotInGraph(
      OFF_GRAPH,
      undefined,
      { ...linear, refs: { staging: { hash: EMPTY_CONTRACT_HASH, invariants: [] } } },
      { rerun: { command: 'migration plan', flags: ['--rename User.name:User.fullName'] } },
    );
    expect(error.nextActions).toEqual([
      {
        kind: 'run-command',
        label: 'Plan without the statements',
        command: '{bin} migration plan --from @empty',
      },
    ]);
  });

  it("names the catch-up after the ref, unless its directory name would match the rerun's", () => {
    const catchUp = (refName: string, name: string | undefined, command = 'migration plan') =>
      errorContractNotInGraph(OFF_GRAPH, refName, linear, {
        rerun: {
          command: command === 'migration new' ? 'migration new' : 'migration plan',
          name,
          flags: [],
        },
      }).nextActions?.[0]?.command;
    const long = 'r'.repeat(70);
    const endsLikeCatchUp = `${'r'.repeat(55)}-catch-up`;
    expect([
      catchUp('staging', undefined),
      catchUp('staging', 'Staging'),
      catchUp('migration', undefined),
      catchUp('staging', 'staging', 'migration new'),
      catchUp(long, `${long}x`),
      catchUp(endsLikeCatchUp, endsLikeCatchUp),
    ]).toEqual([
      '{bin} migration plan --from second --to staging --name=staging',
      '{bin} migration plan --from second --to staging --name=staging_catch_up',
      '{bin} migration plan --from second --to migration --name=migration_catch_up',
      '{bin} migration plan --from second --to staging --name=staging_catch_up',
      `{bin} migration plan --from second --to ${long} --name=${'r'.repeat(55)}_catch_up`,
      `{bin} migration plan --from second --to ${endsLikeCatchUp} --name=${'r'.repeat(53)}_catch_up_2`,
    ]);
  });

  it('offers the refs that are in the graph for a contract no ref names', () => {
    const error = errorContractNotInGraph(
      OFF_GRAPH,
      undefined,
      {
        ...linear,
        refs: { staging: { hash: END, invariants: [] }, db: { hash: OFF_GRAPH, invariants: [] } },
      },
      { invocation },
    );
    expect({ summary: error.message, fix: error.fix, nextActions: error.nextActions }).toEqual({
      summary: `Contract \`${OFF_GRAPH}\` is not present in your migration graph`,
      fix: `Pass --from a contract a migration ends at, such as \`{bin} migration plan --from staging --config ${CONFIG}\`; \`{bin} migration list --config ${CONFIG}\` shows them.`,
      nextActions: [
        {
          kind: 'run-command',
          label: 'Plan from staging',
          command: `{bin} migration plan --from staging --config ${CONFIG}`,
        },
      ],
    });
  });

  it('offers the ends of the migration graph for a contract no ref names when no ref is in the graph', () => {
    const error = errorContractNotInGraph(OFF_GRAPH, undefined, forked);
    expect(error.nextActions).toEqual([
      {
        kind: 'run-command',
        label: 'Plan from add_posts',
        command: '{bin} migration plan --from add_posts',
      },
      {
        kind: 'run-command',
        label: 'Plan from add_tags',
        command: '{bin} migration plan --from add_tags',
      },
    ]);
  });
});

describe('errorRefSetBundleNotFound', () => {
  it('names the contract no bundle ends at', () => {
    const envelope = errorRefSetBundleNotFound('a'.repeat(64)).toEnvelope();
    expect({ code: envelope.code, meta: envelope.meta }).toEqual({
      code: 'MIGRATION.REF_SET_BUNDLE_NOT_FOUND',
      meta: { storageHash: 'a'.repeat(64) },
    });
  });
});

describe('errorRefSetEmptySentinel', () => {
  it('emits MIGRATION.REF_SET_EMPTY_SENTINEL', () => {
    const envelope = errorRefSetEmptySentinel('@empty', 'empty').toEnvelope();
    expect(envelope).toMatchObject({
      code: 'MIGRATION.REF_SET_EMPTY_SENTINEL',
      summary: 'A ref cannot point at the empty contract: "@empty"',
      meta: { input: '@empty', storageHash: 'empty' },
    });
  });
});

describe('typed next actions on the CLI factories', () => {
  it('sends the ref-set remediation through migration list', () => {
    const error = errorRefSetHashNotInGraph('x'.repeat(64), ['a'.repeat(64)]);

    expect(error.nextActions).toEqual([
      {
        kind: 'run-command',
        label: 'List the migrations and their destination hashes',
        command: '{bin} migration list',
      },
      { kind: 'user-choice', label: 'Set the ref to the `to` hash of one of them' },
    ]);
  });

  it('offers the listing command when a space id does not exist', () => {
    const error = errorSpaceNotFound('billing', ['app', 'pgvector']);

    expect(error.nextActions).toEqual([
      { kind: 'user-choice', label: 'Pick one of: app, pgvector' },
      {
        kind: 'run-command',
        label: "See every space's migrations",
        command: '{bin} migration list',
      },
    ]);
  });

  it('keeps the plan-then-apply sequence in order as two run-command actions', () => {
    const targetHash = 'a'.repeat(64);
    const fromHash = 'b'.repeat(64);
    const failure: PathUnreachable = {
      summary: 'Current contract has no planned migration path',
      why: 'Cannot reach target.',
      meta: { spaceId: 'app', kind: 'pathUnreachable', fromHash, targetHash },
    };

    const actions = errorPathUnreachable(
      failure,
      planThenApply({ from: reference(fromHash), to: reference(targetHash) }, INVOCATION),
    ).nextActions;

    expect(actions.slice(0, 2)).toEqual([
      {
        kind: 'run-command',
        label: 'Plan the missing edge',
        command: `{bin} migration plan --from ${fromHash} --to ${targetHash}`,
      },
      {
        kind: 'run-command',
        label: 'Apply it',
        command: `{bin} db migrate --to ${targetHash}`,
      },
    ]);
  });

  it('carries the resolver fix through as an action', () => {
    const error = mapRefResolutionError({
      kind: 'wrong-grammar',
      input: 'head',
      expectedGrammar: 'migration',
      message: '"head" is a contract reference, not a migration reference',
      fix: 'Pass a migration directory name or migration hash.',
    });

    expect(error.nextActions).toEqual([
      { kind: 'user-choice', label: 'Pass a migration directory name or migration hash.' },
    ]);
  });

  it('keeps the fix prose alongside the typed actions', () => {
    const error = errorSpaceNotFound('billing', []);

    expect(error.fix).toBeDefined();
    expect(error.nextActions.length).toBeGreaterThan(0);
  });
});

describe('errorSnapshotMissing', () => {
  const noConnection: CliInvocation = {
    cwd: '/work',
    configPath: undefined,
    dbGiven: false,
    configLacksConnection: true,
  };

  it('repeats --config in the migration ref set it advises', () => {
    expect(
      errorSnapshotMissing('production', {
        invocation: { cwd: '/work', configPath: 'app/prisma.config.ts', dbGiven: false },
      }).nextActions[0],
    ).toEqual({
      kind: 'run-command',
      label: 'Create the ref "production"',
      command: '{bin} migration ref set production <hash> --config app/prisma.config.ts',
    });
  });

  it('names the database in the db update that advances the ref when db.connection in the config has no value', () => {
    expect(errorSnapshotMissing('production', { invocation: noConnection }).nextActions[1]).toEqual(
      {
        kind: 'run-command',
        label: 'Or advance it from the database',
        command: '{bin} db update --advance-ref production --db <url>',
      },
    );
  });

  it('names the database in the db update that populates an empty graph when db.connection in the config has no value', () => {
    expect(
      errorSnapshotMissing('a'.repeat(64), { viaRef: false, invocation: noConnection })
        .nextActions[1],
    ).toEqual({
      kind: 'run-command',
      label: 'Or populate the graph first',
      command: '{bin} db update --db <url>',
    });
  });
});
