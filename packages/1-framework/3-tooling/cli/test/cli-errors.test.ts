import { inspect } from 'node:util';
import { EMPTY_CONTRACT_HASH } from '@internal/migration-tools/constants';
import { docsUrlFor } from '@internal/utils/structured-error';
import { describe, expect, it } from 'vitest';
import {
  buildNeverPlannedFailure,
  buildPathNotFoundFailure,
} from '../src/control-api/operations/migrate';
import {
  ActionableCliError,
  errorContractNotInGraph,
  errorDriverRequired,
  errorMigrationPackageNotFound,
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
import { chooseAction, runCommandAction } from '../src/utils/next-actions';
import type { CliInvocation } from '../src/utils/printed-command';
import { buildGraph, entry } from './utils/graph-helpers';
import { reference } from './utils/plan-origins';

const DEFAULT = { kind: 'default' } as const;

describe('ActionableCliError', () => {
  it('prints its next actions in full, by itself and in the log of an error that wraps it', () => {
    const nextActions = [
      { kind: 'run-command', label: 'Sign the database', command: '{bin} db sign' },
    ] as const;
    const error = new ActionableCliError('CLI.EXAMPLE', 'It failed', { nextActions });

    expect(error.nextActions).toStrictEqual(nextActions);
    for (const logged of [error, new Error('outer', { cause: error })]) {
      expect(inspect(logged)).toContain("command: 'prisma db sign'");
    }
  });
});

describe('CliStructuredError.toEnvelope()', () => {
  it('offers the list of migrations beside another name for a migration that is not found', () => {
    expect(errorMigrationPackageNotFound('No package matches "x".').nextActions).toEqual([
      chooseAction(
        'Pass a directory name, hash prefix, or path to an on-disk app-space migration package',
      ),
      runCommandAction('Or list what is on disk', '{bin} migration list'),
    ]);
  });

  it('converts driver required error to envelope with CONFIG.DRIVER_REQUIRED', () => {
    const error = errorDriverRequired();
    const envelope = error.toEnvelope();

    expect(envelope.code).toBe('CONFIG.DRIVER_REQUIRED');
    expect(envelope.summary).toBe('Driver is required for DB-connected commands');
    expect(envelope.nextActions).toEqual([
      {
        kind: 'edit-file',
        label:
          'Add a control-plane driver to prisma.config.ts (e.g. import a driver descriptor and set `driver: postgresDriver`)',
      },
    ]);
    expect(envelope.docsUrl).toBe(docsUrlFor('CONFIG.DRIVER_REQUIRED'));
  });
});

const INVOCATION: CliInvocation = { cwd: '/project', configPath: undefined, dbGiven: false };

function planThenApplyActions(plan: string, apply: string) {
  return [
    runCommandAction('Plan the missing edge', plan),
    runCommandAction('Apply it', apply),
    chooseAction(
      'A rollback (reverse) plan is expected to contain destructive (DROP) operations — review them before applying',
    ),
    chooseAction(
      'Plan a rename with --rename old:new; re-adding a required field without a safe default, or a type change that needs data, may need you to fill in the planned migration.ts',
    ),
    runCommandAction('Inspect the on-disk graph', '{bin} migration list'),
    runCommandAction(
      'Or inspect a bundle in the path you expected',
      '{bin} migration show <bundle>',
    ),
  ];
}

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
    expect(envelope.nextActions).toEqual(
      planThenApplyActions(
        `{bin} migration plan --from ${fromHash} --to ${targetHash}`,
        `{bin} db migrate --to ${targetHash}`,
      ),
    );
  });

  it('composes buildPathNotFoundFailure why with its next actions into one plan-then-apply sequence', () => {
    // Drive the real failure producer so the `why` text is the one users see,
    // not a stub — then assert it composes with the advice without both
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
    // prescribe running the planner (that is the job of the next actions).
    expect(envelope.why).toContain(fromHash);
    expect(envelope.why).toContain(targetHash);
    expect(envelope.why?.toLowerCase()).toContain('no migration edge');
    expect(envelope.why).not.toContain('migration plan');

    expect(envelope.nextActions).toEqual(
      planThenApplyActions(
        `{bin} migration plan --from ${fromHash} --to ${targetHash}`,
        `{bin} db migrate --to ${targetHash}`,
      ),
    );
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
    expect(envelope.nextActions?.[0]?.command).toBe(
      `{bin} migration plan --from ${fromHash} --to ${targetHash}`,
    );
  });

  it('leaves --to out of both steps when the target is the emitted contract, which no migration or ref names yet', () => {
    const error = buildPathNotFoundFailure(
      'app',
      fromHash,
      targetHash,
      { from: reference(fromHash), to: DEFAULT },
      INVOCATION,
    );

    expect(error.nextActions?.slice(0, 2)).toEqual([
      {
        kind: 'run-command',
        label: 'Plan the missing edge',
        command: `{bin} migration plan --from ${fromHash}`,
      },
      { kind: 'run-command', label: 'Apply it', command: '{bin} db migrate' },
    ]);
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

    expect(error.nextActions?.slice(0, 2)).toEqual([
      {
        kind: 'run-command',
        label: 'Plan the missing edge',
        command: '{bin} migration plan',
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

  it('composes buildNeverPlannedFailure why with its next actions into one plan-then-apply sequence', () => {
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

    // A never-planned space has an empty graph; the advice must not
    // prescribe a `--to <hash>` the empty graph cannot resolve.
    expect(envelope.nextActions).toEqual(
      planThenApplyActions('{bin} migration plan --from @empty', '{bin} db migrate'),
    );
  });
});

describe('errorRefSetHashNotInGraph', () => {
  const resolvedHash = `${'x'.repeat(64)}`;
  const reachableHashes = [`${'a'.repeat(64)}`, `${'b'.repeat(64)}`];

  it('emits MIGRATION.HASH_NOT_IN_GRAPH with the reachable hashes', () => {
    const envelope = errorRefSetHashNotInGraph(resolvedHash, reachableHashes).toEnvelope();
    expect(envelope.code).toBe('MIGRATION.HASH_NOT_IN_GRAPH');
    expect(envelope.meta).toEqual({ storageHash: resolvedHash, reachableHashes });
    expect(envelope.nextActions).toEqual([
      runCommandAction(
        'List the on-disk migrations and their destination hashes',
        '{bin} migration list',
      ),
      chooseAction('Set the ref to the `to` hash of one of them'),
    ]);
  });

  it('describes an empty migration graph in the why line', () => {
    const envelope = errorRefSetHashNotInGraph(resolvedHash, []).toEnvelope();
    expect(envelope.why).toContain('empty');
    expect(envelope.nextActions).toEqual([
      runCommandAction('Plan the first migration', '{bin} migration plan'),
    ]);
  });
});

const ONE_END_SPACE = {
  graph: buildGraph([entry(EMPTY_CONTRACT_HASH, 'b'.repeat(64), 'initial')]),
  refs: {},
};

describe('errorPlanOriginUnknown', () => {
  it('offers db update last, and only for a database whose migration history does not need to be kept', () => {
    expect(errorPlanOriginUnknown([], ONE_END_SPACE).nextActions.at(-1)).toEqual(
      runCommandAction(
        'Or, on a database whose migration history does not need to be kept, bring the database and the db ref to the emitted contract; this writes no migration, so to write one afterwards, pass --from the migration that it follows',
        '{bin} db update --advance-ref db',
      ),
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
        "Point the db ref at the contract your database is at with `{bin} migration ref set db <contract>`, replacing <contract> with a contract `{bin} migration list` shows (`{bin} migration status` shows the contract the database's signature names), then plan again",
      ]);
      expect(labels.find((label) => label.startsWith('Or plan from an explicit origin'))).toContain(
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
        label.startsWith('Or plan from an explicit origin'),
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
      withRefActions: withRef.nextActions?.filter(({ kind }) => kind === 'run-command'),
    }).toEqual({
      unknown: [
        {
          kind: 'user-choice',
          label: `Point the db ref at the contract your database is at with \`{bin} migration ref set db <contract> --config ${CONFIG}\`, replacing <contract> with \`${END}\`, then plan again`,
        },
        {
          kind: 'user-choice',
          label: `Or plan from an explicit origin with \`{bin} migration plan --from ${END} --config ${CONFIG}\`. No \`db\` ref and no --from say where the plan starts.`,
        },
        {
          kind: 'run-command',
          label: 'Or plan from an empty database deliberately',
          command: `{bin} migration plan --from @empty --config ${CONFIG}`,
        },
        {
          kind: 'run-command',
          label:
            'Or, on a database whose migration history does not need to be kept, bring the database and the db ref to the emitted contract; this writes no migration, so to write one afterwards, pass --from the migration that it follows',
          command: `{bin} db update --advance-ref db --config ${CONFIG}`,
        },
      ],
      withRefActions: [
        {
          kind: 'run-command',
          label: 'Or plan from staging',
          command: `{bin} migration plan --from staging --config ${CONFIG}`,
        },
        {
          kind: 'run-command',
          label: 'Or plan from an empty database deliberately',
          command: `{bin} migration plan --from @empty --config ${CONFIG}`,
        },
        {
          kind: 'run-command',
          label:
            'Or, on a database whose migration history does not need to be kept, bring the database and the db ref to the emitted contract; this writes no migration, so to write one afterwards, pass --from the migration that it follows',
          command: `{bin} db update --advance-ref db --config ${CONFIG}`,
        },
      ],
    });
  });

  it('names a contract migration list shows with the --config when the history has no end to name', () => {
    const unread = { graph: buildGraph([]), refs: {} };
    expect(errorPlanOriginUnknown([], unread, invocation).nextActions?.[0]).toEqual({
      kind: 'user-choice',
      label: `Point the db ref at the contract your database is at with \`{bin} migration ref set db <contract> --config ${CONFIG}\`, replacing <contract> with a contract \`{bin} migration list --config ${CONFIG}\` shows, then plan again`,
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
      nextActions: [
        {
          kind: 'run-command',
          label: 'Plan a migration from the end of your migration graph to the emitted contract',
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
    expect({ nextActions: error.nextActions }).toEqual({
      nextActions: [
        {
          kind: 'run-command',
          label: 'Plan a migration from the end of your migration graph to the emitted contract',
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
    expect(error.nextActions).toEqual([
      {
        kind: 'run-command',
        label:
          'If this branch builds on add_posts, one of the 2 ends of your migration graph, write a migration from that end to the emitted contract',
        command: '{bin} migration new --from add_posts --name backfill',
      },
      {
        kind: 'run-command',
        label:
          'If this branch builds on add_tags, one of the 2 ends of your migration graph, write a migration from that end to the emitted contract',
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
    expect({ message: error.message, nextActions: error.nextActions }).toEqual({
      message: `The \`staging\` ref points at contract \`${OFF_GRAPH}\`, which is not present in your migration graph`,
      nextActions: [
        {
          kind: 'run-command',
          label:
            'Plan a migration from the end of your migration graph to the contract the staging ref points at, which adds that contract to the graph',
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
    const NO_PLAN_CARRIES_THEM =
      /^A new migration can only start from a contract that a migration ends at, and no migration .* No plan from the end of your migration graph can carry the --rename, --delete, --convert or --backfill this command was given: A plan from `@empty` creates every model, so its statements name nothing it can resolve\.$/;
    const planWithout = [
      {
        kind: 'run-command',
        label: 'Plan from the end of your migration graph, without the statements',
        command: '{bin} migration plan --from @empty --name add_plan',
      },
    ];
    expect({
      db: db.nextActions,
      hash: hash.nextActions,
      dbWhy: db.why,
      hashWhy: hash.why,
    }).toEqual({
      db: planWithout,
      hash: planWithout,
      dbWhy: expect.stringMatching(NO_PLAN_CARRIES_THEM),
      hashWhy: expect.stringMatching(NO_PLAN_CARRIES_THEM),
    });
  });

  it('keeps --name on a plan from an end at the empty contract when the command carries no statements', () => {
    const error = errorContractNotInGraph(OFF_GRAPH, 'db', rolledBack, {
      rerun: { command: 'migration plan', flags: ['--name', 'add_plan'] },
    });
    expect(error.nextActions).toEqual([
      {
        kind: 'run-command',
        label: 'Plan a migration from the end of your migration graph to the emitted contract',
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
      {
        kind: 'run-command',
        label:
          'Or list the contracts that migrations end at, and pass another one of them as --from',
        command: '{bin} migration list',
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
        label: 'Plan a migration from the end of your migration graph to the emitted contract',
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
        label: 'Plan from the end of your migration graph, without the statements',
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
    expect({ summary: error.message, nextActions: error.nextActions }).toEqual({
      summary: `Contract \`${OFF_GRAPH}\` is not present in your migration graph`,
      nextActions: [
        {
          kind: 'run-command',
          label: 'Plan from staging',
          command: `{bin} migration plan --from staging --config ${CONFIG}`,
        },
        {
          kind: 'run-command',
          label:
            'Or list the contracts that migrations end at, and pass another one of them as --from',
          command: `{bin} migration list --config ${CONFIG}`,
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
        label: 'Or plan from add_tags',
        command: '{bin} migration plan --from add_tags',
      },
      {
        kind: 'run-command',
        label:
          'Or list the contracts that migrations end at, and pass another one of them as --from',
        command: '{bin} migration list',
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
        label: 'List the on-disk migrations and their destination hashes',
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
        label: "Or see every space's migrations, with no --space",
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

  it('carries the next actions of the resolver through', () => {
    const error = mapRefResolutionError({
      kind: 'wrong-grammar',
      input: 'head',
      expectedGrammar: 'migration',
      message: '"head" is a contract reference, not a migration reference',
      nextActions: [chooseAction('Pass a migration directory name or migration hash.')],
    });

    expect(error.nextActions).toEqual([
      { kind: 'user-choice', label: 'Pass a migration directory name or migration hash.' },
    ]);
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
      label:
        'If a migration on disk ends at the contract that the ref "production" should name, create the ref',
      command: '{bin} migration ref set production <hash> --config app/prisma.config.ts',
    });
  });

  it('says last, and with its condition, that db update changes the database, and names the database when db.connection in the config has no value', () => {
    expect(errorSnapshotMissing('production', { invocation: noConnection }).nextActions).toEqual([
      runCommandAction(
        'If a migration on disk ends at the contract that the ref "production" should name, create the ref',
        '{bin} migration ref set production <hash>',
      ),
      chooseAction('Or pass a hash that is a node in the migration graph'),
      runCommandAction(
        'Or, on a database whose migration history does not need to be kept, bring the database and the ref "production" to the emitted contract; this changes the database and writes no migration, so when there are migrations on disk, pass --from the migration that the next one follows',
        '{bin} db update --advance-ref production --db <url>',
      ),
    ]);
  });

  it('gives the ways to a contract that an empty graph does not record, and no db update, which records none', () => {
    expect(
      errorSnapshotMissing('a'.repeat(64), { viaRef: false, invocation: noConnection }).nextActions,
    ).toEqual([
      chooseAction('Pass --from a ref name, whose contract resolves through the snapshot store'),
      chooseAction(
        'Or, if the migrations that record this contract are in version control, restore them under migrations/ and plan again',
      ),
      chooseAction(
        'Or, if the database is at this contract and its change policy permits reconcile, record the contract under a ref: put the contract source back to this version; then run `{bin} contract emit`; then run `{bin} db sign --advance-ref db --db <url>`; then put the new contract source back; then run `{bin} contract emit` again; then plan with `{bin} migration plan --from db`. `db` is the ref for your development database, so for any other database give a ref name that no ref in your migrations uses yet in both commands',
      ),
      chooseAction(
        'Or, for an empty database, plan from the empty contract with `{bin} migration plan --from @empty`',
      ),
    ]);
  });
});
