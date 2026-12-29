import type { LedgerEntryRecord } from '@internal/contract/types';
import { EMPTY_CONTRACT_HASH } from '@internal/migration-tools/constants';
import { describe, expect, it } from 'vitest';
import type { CliInvocation } from '../../src/utils/printed-command';
import {
  type ContractSignatureOutsideGraph,
  errorSignatureOutsideGraph,
  readLedgerQuietly,
} from '../../src/utils/signature-not-in-graph';
import { buildGraph, entry } from './graph-helpers';

const HASH_A = 'a'.repeat(64);
const HASH_B = 'b'.repeat(64);
const HASH_DELETED = 'd'.repeat(64);
const HASH_OTHER = 'e'.repeat(64);
const HASH_EMITTED = 'f'.repeat(64);

const graph = buildGraph([
  entry(EMPTY_CONTRACT_HASH, HASH_A, '20261001T0000_initial'),
  entry(HASH_A, HASH_B, '20261014T0000_request_description_again'),
]);

const graphWithThird = buildGraph([
  entry(EMPTY_CONTRACT_HASH, HASH_A, '20261001T0000_initial'),
  entry(HASH_A, HASH_B, '20261014T0000_request_description_again'),
  entry(HASH_B, HASH_EMITTED, '20261020T0000_add_post'),
]);

const invocation: CliInvocation = { cwd: '/work/app', configPath: undefined, dbGiven: true };

function applied(migrationName: string, from: string | null, to: string): LedgerEntryRecord {
  return {
    space: 'app',
    migrationName,
    migrationHash: `sha256:${migrationName}`,
    from,
    to,
    appliedAt: new Date(0),
    operationCount: 1,
  };
}

function movedByDbUpdate(from: string | null, to: string): LedgerEntryRecord {
  return { ...applied('', from, to), migrationHash: to };
}

const SUMMARY = 'The database is at a contract that is not in the migration graph';

const OPENING = `The database's contract signature names ${HASH_DELETED}, which no migration in migrations/app starts or ends at.`;
const AFTER_LAST = `After ${HASH_A}, the last graph contract it reached,`;
const MOVED_BY_DB_UPDATE = '`db update` or `db init` moved it outside the migration graph.';
const CAUSE_UNKNOWN =
  'Another branch that is not merged here may have been deployed, a migration it applied may have been planned again or deleted, or `db update` may have moved it to a contract no migration ends at.';
const MOVE =
  "db update moves the database without a reset, and asks before losing data unless the database permits it. It drops what the target contract does not have, which may be another branch's work.";
const RECONCILE_LABEL =
  'Only if the preview drops nothing you or another branch needs, reconcile the database';
const MOVE_WITH_DB_UPDATE = `${MOVE} Preview the changes, and only if the preview drops nothing you or another branch needs, reconcile the database:`;
const PREVIEW = `${MOVE} Preview the changes`;
const DRY_RUN = `{bin} db update --to ${HASH_B} --dry-run --db <url>`;
const RECONCILE = `{bin} db update --to ${HASH_B} --db <url>`;

function migrationsOnlyPolicy(from: string, to = HASH_B): string {
  return `This database's change policy permits only migrations. Author migrations that bring it back onto the graph: one from ${from} to its current contract, then one from there to ${to}. Commit them and deploy again.`;
}

const DEFAULT_CHANGE = ['migrate', 'reconcile'] as const;

function migrationsOnly(from: string, to: string): string {
  return `Plan a migration from ${from} to the database's current contract, then one to ${to}, commit them, and deploy again.`;
}

function expectedEnvelope(args: { readonly why: string; readonly meta: Record<string, unknown> }) {
  return {
    ok: false,
    code: 'MIGRATION.SIGNATURE_NOT_IN_GRAPH',
    severity: 'error',
    summary: SUMMARY,
    why: `${OPENING} ${args.why}`,
    fix: [MOVE_WITH_DB_UPDATE, `  ${DRY_RUN}`, `  ${RECONCILE}`].join('\n'),
    nextActions: [
      { kind: 'run-command', label: PREVIEW, command: DRY_RUN },
      { kind: 'run-command', label: RECONCILE_LABEL, command: RECONCILE },
    ],
    meta: args.meta,
  };
}

function mismatch(
  ledger: readonly LedgerEntryRecord[] | undefined,
  overrides: Partial<ContractSignatureOutsideGraph> = {},
) {
  return errorSignatureOutsideGraph({
    spaceId: 'app',
    owner: { kind: 'application', emittedContractHash: HASH_B },
    signatureHash: HASH_DELETED,
    targetHash: HASH_B,
    graph,
    migrationsDir: '/work/app/migrations',
    ledger,
    invocation,
    change: DEFAULT_CHANGE,
    declaredChange: DEFAULT_CHANGE,
    targetRefName: undefined,
    ...overrides,
  }).toEnvelope();
}

const META = {
  spaceId: 'app',
  signature: { storageHash: HASH_DELETED },
  targetHash: HASH_B,
  change: DEFAULT_CHANGE,
};

describe('errorSignatureOutsideGraph', () => {
  it('says a migration whose directory is still on disk was planned again, and does not list it as missing', () => {
    const ledger = [
      applied('20261001T0000_initial', null, HASH_A),
      applied('20261014T0000_request_description_again', HASH_A, HASH_DELETED),
    ];

    expect(mismatch(ledger)).toEqual(
      expectedEnvelope({
        why: `${AFTER_LAST} it applied 20261014T0000_request_description_again, which has since been planned again with different content.`,
        meta: { ...META, lastGraphHash: HASH_A, missingMigrations: [] },
      }),
    );
  });

  it('says db update moved the database when the rows after the last graph contract name no migration', () => {
    const ledger = [
      applied('20261001T0000_initial', null, HASH_A),
      movedByDbUpdate(HASH_A, HASH_DELETED),
    ];

    expect(mismatch(ledger)).toEqual(
      expectedEnvelope({
        why: `${AFTER_LAST} ${MOVED_BY_DB_UPDATE}`,
        meta: { ...META, lastGraphHash: HASH_A, missingMigrations: [] },
      }),
    );
  });

  it('says the signature moved without a migration when nothing followed the last graph contract', () => {
    const ledger = [applied('20261001T0000_initial', null, HASH_A)];

    expect(mismatch(ledger)).toEqual(
      expectedEnvelope({
        why: `${AFTER_LAST} its contract signature was moved without a migration, for example by \`db sign\`.`,
        meta: { ...META, lastGraphHash: HASH_A, missingMigrations: [] },
      }),
    );
  });

  it('leaves the history out when the ledger is empty', () => {
    expect(mismatch([])).toEqual(
      expectedEnvelope({ why: CAUSE_UNKNOWN, meta: { ...META, missingMigrations: [] } }),
    );
  });

  it('leaves the history and missingMigrations out when the ledger could not be read', () => {
    expect(mismatch(undefined)).toEqual(
      expectedEnvelope({
        why: CAUSE_UNKNOWN,
        meta: META,
      }),
    );
  });

  it('reconciles to the emitted contract with no --to when no migration ends at the target', () => {
    const envelope = mismatch([], {
      owner: { kind: 'application', emittedContractHash: HASH_EMITTED },
      targetHash: HASH_EMITTED,
    });

    expect(envelope.nextActions).toEqual([
      {
        kind: 'run-command',
        label: PREVIEW,
        command: '{bin} db update --dry-run --db <url>',
      },
      {
        kind: 'run-command',
        label: RECONCILE_LABEL,
        command: '{bin} db update --db <url>',
      },
    ]);
  });

  it('names the ref the command was given in the db update commands, not its hash', () => {
    const envelope = mismatch([], { targetRefName: 'production' });

    expect(
      envelope.nextActions.flatMap((action) =>
        action.command === undefined ? [] : [action.command],
      ),
    ).toEqual([
      '{bin} db update --to production --dry-run --db <url>',
      '{bin} db update --to production --db <url>',
    ]);
  });

  it('names the ref even when it points at the emitted contract no migration ends at', () => {
    const envelope = mismatch([], {
      owner: { kind: 'application', emittedContractHash: HASH_EMITTED },
      targetHash: HASH_EMITTED,
      targetRefName: 'production',
    });

    expect(envelope.nextActions.map((action) => action.command)).toEqual([
      '{bin} db update --to production --dry-run --db <url>',
      '{bin} db update --to production --db <url>',
    ]);
  });

  it('prints no db update for a ref db update cannot reach', () => {
    const envelope = mismatch([], { targetHash: HASH_OTHER, targetRefName: 'production' });

    expect(envelope.nextActions).toEqual([
      {
        kind: 'user-choice',
        label: migrationsOnly('the nearest contract in the migration graph', HASH_OTHER),
      },
    ]);
  });

  it('prints no db update when neither a migration nor the emitted contract names the target', () => {
    const envelope = mismatch([], { targetHash: HASH_OTHER });

    expect({ fix: envelope.fix, nextActions: envelope.nextActions }).toEqual({
      fix: migrationsOnly('the nearest contract in the migration graph', HASH_OTHER),
      nextActions: [
        {
          kind: 'user-choice',
          label: migrationsOnly('the nearest contract in the migration graph', HASH_OTHER),
        },
      ],
    });
  });

  it('asks for one migration ending at the target when the database is already there', () => {
    const envelope = mismatch([applied('20261001T0000_initial', null, HASH_A)], {
      targetHash: HASH_DELETED,
    });
    const authorOne = `The database is already at the target, but no migration ends there. Author a migration from ${HASH_A} to ${HASH_DELETED}, commit it, and deploy again.`;

    expect({ fix: envelope.fix, nextActions: envelope.nextActions }).toEqual({
      fix: authorOne,
      nextActions: [{ kind: 'user-choice', label: authorOne }],
    });
  });

  it('starts the migrations-only recovery from the nearest graph contract when the ledger names none', () => {
    const envelope = mismatch(undefined, { change: ['migrate'] });

    expect(envelope.nextActions).toEqual([
      {
        kind: 'user-choice',
        label: migrationsOnlyPolicy('the nearest contract in the migration graph'),
      },
    ]);
  });

  it('sends an extension space to the extension package, not to db update or authored migrations', () => {
    const ledger = [
      { ...applied('20260101T0000_ext_initial', null, HASH_A), space: 'pgvector' },
      { ...applied('20260102T0000_ext_newer', HASH_A, HASH_DELETED), space: 'pgvector' },
    ];
    const install = `Install a version of the extension whose migrations include the contract the database is at (${HASH_DELETED}), or ask the extension's maintainers for one.`;
    const list = '{bin} migration list --space pgvector';

    expect(mismatch(ledger, { spaceId: 'pgvector', owner: { kind: 'extension' } })).toEqual({
      ok: false,
      code: 'MIGRATION.SIGNATURE_NOT_IN_GRAPH',
      severity: 'error',
      summary: SUMMARY,
      why: `The database's contract signature names ${HASH_DELETED}, which no migration in migrations/pgvector starts or ends at. The migrations of extension space "pgvector" come with the extension; it was changed to a version whose migrations do not include that contract.`,
      fix: [install, `List the space's migrations with \`${list}\`.`].join('\n'),
      nextActions: [
        { kind: 'user-choice', label: install },
        {
          kind: 'run-command',
          label: 'List the migrations of extension space "pgvector"',
          command: list,
        },
      ],
      meta: {
        spaceId: 'pgvector',
        signature: { storageHash: HASH_DELETED },
        targetHash: HASH_B,
        change: DEFAULT_CHANGE,
        lastGraphHash: HASH_A,
        missingMigrations: ['20260102T0000_ext_newer'],
      },
    });
  });

  it('prints the commands with the --config the CLI was given and no --db when it was not given', () => {
    const envelope = mismatch([], {
      invocation: { cwd: '/work/app', configPath: 'config/prisma.config.ts', dbGiven: false },
    });

    expect(
      envelope.nextActions.flatMap((action) =>
        action.command === undefined ? [] : [action.command],
      ),
    ).toEqual([
      `{bin} db update --to ${HASH_B} --dry-run --config config/prisma.config.ts`,
      `{bin} db update --to ${HASH_B} --config config/prisma.config.ts`,
    ]);
  });
});

describe('errorSignatureOutsideGraph when the database applied a migration this checkout lacks', () => {
  const MISSING = '20261013T0910_waiting_list';
  const EARLIER = '20261013T0900_customers';
  const ONE = 'The database has a migration that this checkout does not have';
  const SEVERAL = 'The database has migrations that this checkout does not have';
  const NOT_IN_GRAPH = `Its contract signature names ${HASH_DELETED}, which no migration in migrations/app starts or ends at.`;
  const LAST = `The last contract it reached that is in the migration graph here is ${HASH_A}.`;
  const ledger = [
    applied('20261001T0000_initial', null, HASH_A),
    applied(MISSING, HASH_A, HASH_DELETED),
  ];
  const twoMissing = [
    applied('20261001T0000_initial', null, HASH_A),
    applied(EARLIER, HASH_A, HASH_OTHER),
    applied(MISSING, HASH_OTHER, HASH_DELETED),
  ];

  const FETCH = {
    kind: 'run-command',
    label: 'Fetch every branch',
    command: 'git fetch --all',
  };
  const FIND = {
    kind: 'run-command',
    label: 'Find the branch that has it (if git finds nothing, ask whoever deployed it)',
    command: `git log --all --source --oneline -- migrations/app/${MISSING}`,
  };
  const mergeKeeping = (
    added: string,
    all = ` The commit that added ${MISSING} has all that the database needs.`,
  ) =>
    `Merge that branch up to the last commit that was deployed, or \`main\` once it is merged there. Later commits may be unfinished, and your deploy would release them: ask the branch's owner.${all} Keep both sides' changes in the contract source, so nothing ${added} added is lost.`;
  const MERGE = mergeKeeping(MISSING);
  const EMIT = 'Then run `{bin} contract emit`';
  const COPY = 'copy your data changes into its migration.ts';
  const REF_SET =
    'if `production` deploys to this database, point it at the new migration with `{bin} migration ref set production <new migration>`';
  const PLAN_ON_TOP = `Plan your change again on top, from ${MISSING} or the last migration the merge brought after it`;
  const MERGE_MOVED = mergeKeeping(MISSING, '');
  const MERGE_MOVED_STEP = { kind: 'user-choice', label: `${MERGE_MOVED} ${EMIT}` };
  const MOVE_ANY_REF =
    'Leave refs that deploy elsewhere: each moves when you release to its environment. If a ref, such as `production`, deploys to this database, point it at the new migration with `{bin} migration ref set <ref> <new migration>`';
  const MERGE_STEP = { kind: 'user-choice', label: `${MERGE} ${EMIT}` };
  const planStep = (rest: string) => ({
    kind: 'run-command',
    label: `${PLAN_ON_TOP}${rest}`,
    command: `{bin} migration plan --from ${MISSING} --name <name>`,
  });
  const PLAN_STEP = planStep(`. Before you deploy, ${COPY} and run that file. ${MOVE_ANY_REF}`);
  const NOT_ON_A_BRANCH = `Only if ${MISSING} was planned again under another name, or deleted on purpose`;
  const dropLabel = (condition: string) =>
    `${condition}: db update moves the database to the target, and drops everything the target contract does not have, with its rows. Preview the changes`;
  const PREVIEW_DROP = {
    kind: 'run-command',
    label: dropLabel(NOT_ON_A_BRANCH),
    command: DRY_RUN,
  };

  function choice(label: string) {
    return { kind: 'user-choice', label };
  }

  it('leads to the branch, then to merging it and planning again, and last to db update as a dry run', () => {
    expect(mismatch(ledger)).toEqual({
      ok: false,
      code: 'MIGRATION.SIGNATURE_NOT_IN_GRAPH',
      severity: 'error',
      summary: ONE,
      why: `The database applied ${MISSING}, which is not in this checkout. It is usually from another branch that was deployed and is not merged here. ${NOT_IN_GRAPH} ${LAST}`,
      fix: [
        `${FETCH.label}:`,
        `  ${FETCH.command}`,
        `${FIND.label}:`,
        `  ${FIND.command}`,
        MERGE_STEP.label,
        `${PLAN_STEP.label}:`,
        `  ${PLAN_STEP.command}`,
        `${PREVIEW_DROP.label}:`,
        `  ${PREVIEW_DROP.command}`,
      ].join('\n'),
      nextActions: [FETCH, FIND, MERGE_STEP, PLAN_STEP, PREVIEW_DROP],
      meta: { ...META, lastGraphHash: HASH_A, missingMigrations: [MISSING] },
    });
  });

  it('names every missing migration in the why, and looks for the newest', () => {
    const envelope = mismatch(twoMissing);
    const several =
      'Only if the missing migrations were planned again under other names, or deleted on purpose';

    expect(envelope).toMatchObject({
      summary: SEVERAL,
      why: `The database applied ${EARLIER}, ${MISSING}, which are not in this checkout. They are usually from another branch that was deployed and is not merged here. ${NOT_IN_GRAPH} ${LAST}`,
      nextActions: [
        FETCH,
        {
          ...FIND,
          label: `Find the branch that has ${MISSING} (if git finds nothing, ask whoever deployed it)`,
        },
        choice(`${mergeKeeping('the missing migrations')} ${EMIT}`),
        PLAN_STEP,
        {
          ...PREVIEW_DROP,
          label: dropLabel(several),
        },
      ],
      meta: { missingMigrations: [EARLIER, MISSING] },
    });
  });

  it('names five missing migrations and counts the rest, keeping all of them in meta', () => {
    const names = Array.from({ length: 7 }, (_, index) => `20261013T091${index}_change`);
    const envelope = mismatch([
      applied('20261001T0000_initial', null, HASH_A),
      ...names.map((name) => applied(name, HASH_A, HASH_DELETED)),
    ]);

    expect(envelope.why).toBe(
      `The database applied ${names.slice(0, 5).join(', ')}, and 2 more, which are not in this checkout. They are usually from another branch that was deployed and is not merged here. ${NOT_IN_GRAPH} ${LAST}`,
    );
    expect(envelope.meta?.['missingMigrations']).toEqual(names);
  });

  it('says to point the ref the command was given at the new migration, if it deploys to this database', () => {
    expect(mismatch(ledger, { targetRefName: 'production' }).nextActions?.slice(2, 4)).toEqual([
      MERGE_STEP,
      planStep(`. Before you deploy, ${COPY}, run that file, and ${REF_SET}`),
    ]);
  });

  it.each([
    { case: 'another hash', overrides: { targetHash: HASH_A }, flags: ['--to', HASH_A] },
    { case: 'the hash of the emitted contract', overrides: {}, flags: ['--to', HASH_B] },
  ])(
    'says to move the ref that deploys here, then to deploy without --to, when the command was given $case',
    ({ overrides, flags }) => {
      const envelope = mismatch(ledger, {
        ...overrides,
        invocation: { ...invocation, rerunArgs: [...flags, '--no-advance-ref'] },
      });

      expect(envelope.nextActions?.[3]).toEqual(
        planStep(
          `. Before you deploy, ${COPY} and run that file. ${MOVE_ANY_REF}. Then deploy without \`--to\`: \`{bin} db migrate --no-advance-ref --db <url>\``,
        ),
      );
    },
  );

  it('says only to deploy without --to when the command was given the db ref, which records where the database is', () => {
    const envelope = mismatch(ledger, {
      targetRefName: 'db',
      invocation: { ...invocation, rerunArgs: ['--to', 'db', '--no-advance-ref'] },
    });

    expect(envelope.nextActions?.[3]).toEqual(
      planStep(
        `. Before you deploy, ${COPY}, run that file, and deploy without \`--to\`: \`{bin} db migrate --no-advance-ref --db <url>\``,
      ),
    );
  });

  it.each([
    {
      case: 'db update moved the database after it',
      moved: [
        applied('20261001T0000_initial', null, HASH_A),
        applied(MISSING, HASH_A, HASH_OTHER),
        movedByDbUpdate(HASH_OTHER, HASH_DELETED),
      ],
      afterwards: MOVED_BY_DB_UPDATE.replace('moved', 'also moved'),
    },
    {
      case: 'db sign moved the signature after it',
      moved: [applied('20261001T0000_initial', null, HASH_A), applied(MISSING, HASH_A, HASH_OTHER)],
      afterwards:
        'Its contract signature was then moved without a migration, for example by `db sign`.',
    },
    {
      case: 'a migration since planned again followed it',
      moved: [
        applied('20261001T0000_initial', null, HASH_A),
        applied(MISSING, HASH_A, HASH_OTHER),
        applied('20261014T0000_request_description_again', HASH_OTHER, HASH_DELETED),
      ],
      afterwards:
        'It also applied 20261014T0000_request_description_again, which is on disk here but ends at another contract hash.',
    },
  ])('says that the deploy may still be refused when $case', ({ moved, afterwards }) => {
    const envelope = mismatch(moved, { targetRefName: 'production' });

    expect(envelope.why).toBe(
      `The database applied ${MISSING}, which is not in this checkout. It is usually from another branch that was deployed and is not merged here. ${NOT_IN_GRAPH} ${LAST} ${afterwards}`,
    );
    expect(envelope.nextActions?.slice(0, 4)).toEqual([
      FETCH,
      FIND,
      MERGE_MOVED_STEP,
      planStep(
        `. Before you deploy, ${COPY}, run that file, and ${REF_SET}. The deploy may still be refused, because the database was moved again after that migration; the error then says what is left`,
      ),
    ]);
  });

  it('asks for no new plan when the database is already at the target', () => {
    const envelope = mismatch(ledger, { targetHash: HASH_DELETED });

    expect(envelope.nextActions).toEqual([
      FETCH,
      FIND,
      choice(
        `${MERGE} ${EMIT} and deploy again. The database is already at the target, so it needs no new migration`,
      ),
      choice(
        `${NOT_ON_A_BRANCH}: the database is already at the target, but no migration ends there. Author a migration from ${HASH_A} to ${HASH_DELETED}, commit it, and deploy again.`,
      ),
    ]);
  });

  it('promises less when the database is at the target but was moved there after the missing migration', () => {
    const envelope = mismatch(
      [
        applied('20261001T0000_initial', null, HASH_A),
        applied(MISSING, HASH_A, HASH_OTHER),
        movedByDbUpdate(HASH_OTHER, HASH_DELETED),
      ],
      { targetHash: HASH_DELETED },
    );

    expect(envelope.nextActions?.[2]).toEqual(choice(`${MERGE_MOVED} ${EMIT} and deploy again`));
  });

  it('names a migration the ledger records twice once, as one missing migration', () => {
    const envelope = mismatch([
      applied(MISSING, null, HASH_DELETED),
      applied(MISSING, null, HASH_DELETED),
    ]);

    expect(envelope).toMatchObject({
      summary: ONE,
      why: `The database applied ${MISSING}, which is not in this checkout. It is usually from another branch that was deployed and is not merged here. ${NOT_IN_GRAPH}`,
    });
  });

  it('says to repair a migration that is on disk but unreadable, not to look for its branch', () => {
    const envelope = mismatch(ledger, { unreadableMigrations: [MISSING] });

    expect(envelope).toMatchObject({
      summary: SUMMARY,
      why: `${OPENING} The database applied ${MISSING}, which is on disk but could not be read.`,
      nextActions: [
        choice(
          'Repair the migration that could not be read first, as its own warning says, then run this command again',
        ),
      ],
      meta: { missingMigrations: [] },
    });
  });

  it('gives the authored migrations last when the change policy permits only migrations', () => {
    const envelope = mismatch(ledger, { change: ['migrate'] });

    expect(envelope.nextActions).toEqual([
      FETCH,
      FIND,
      MERGE_STEP,
      PLAN_STEP,
      choice(`${NOT_ON_A_BRANCH}: this ${migrationsOnlyPolicy(HASH_A).slice('This '.length)}`),
    ]);
    expect(JSON.stringify(envelope)).not.toContain('db update');
  });

  describe('when the change policy permits only db update', () => {
    const previewStep = (command: string) => ({
      kind: 'run-command',
      label:
        "Preview the change, since this database's change policy permits only db update. Apply it only if the preview drops nothing you or another branch needs, and make your own data changes by hand, because db update runs none",
      command,
    });
    const mergeSteps = (
      rows: readonly LedgerEntryRecord[],
      overrides: Partial<ContractSignatureOutsideGraph> = {},
    ) => mismatch(rows, { change: ['reconcile'], ...overrides }).nextActions?.slice(2, -1);
    const moved = [
      applied('20261001T0000_initial', null, HASH_A),
      applied(MISSING, HASH_A, HASH_OTHER),
      movedByDbUpdate(HASH_OTHER, HASH_DELETED),
    ];

    it('plans, moves the ref, then previews db update to it', () => {
      expect(mergeSteps(ledger, { targetRefName: 'production' })).toEqual([
        MERGE_STEP,
        planStep(`, then ${REF_SET}`),
        previewStep('{bin} db update --to production --dry-run --db <url>'),
      ]);
    });

    it.each([
      {
        case: 'without a ref',
        rows: ledger,
        targetRefName: undefined,
        merge: MERGE_STEP,
        rest: `. ${MOVE_ANY_REF}`,
      },
      { case: 'with the db ref', rows: ledger, targetRefName: 'db', merge: MERGE_STEP, rest: '' },
      {
        case: 'when the database was moved again',
        rows: moved,
        targetRefName: undefined,
        merge: MERGE_MOVED_STEP,
        rest: `. ${MOVE_ANY_REF}`,
      },
    ])(
      'plans, then previews db update to the emitted contract, $case',
      ({ rows, targetRefName, merge, rest }) => {
        expect(mergeSteps(rows, { targetRefName })).toEqual([
          merge,
          planStep(rest),
          previewStep('{bin} db update --dry-run --db <url>'),
        ]);
      },
    );

    it.each([
      { case: 'by the missing migration', rows: ledger, merge: MERGE },
      { case: 'by a later db update', rows: moved, merge: MERGE_MOVED },
    ])(
      'has nothing to apply when the database was brought to the target $case',
      ({ rows, merge }) => {
        expect(mergeSteps(rows, { targetHash: HASH_DELETED })).toEqual([
          choice(
            `${merge} ${EMIT}. The database is already at the target, so there is nothing to apply`,
          ),
        ]);
      },
    );
  });

  it('gives the authored migrations last when db update cannot reach the target', () => {
    const envelope = mismatch(ledger, { targetHash: HASH_OTHER });

    expect(envelope.nextActions).toEqual([
      FETCH,
      FIND,
      MERGE_STEP,
      planStep(
        `. Before you deploy, ${COPY} and run that file. ${MOVE_ANY_REF}. Then deploy without \`--to\`: \`{bin} db migrate --db <url>\``,
      ),
      choice(
        `${NOT_ON_A_BRANCH}: plan ${migrationsOnly(HASH_A, HASH_OTHER).slice('Plan '.length)}`,
      ),
    ]);
  });

  it('still leads to the branch when the policies cannot be read, and prints no db update', () => {
    const envelope = mismatch(ledger, { change: undefined });

    expect(envelope.nextActions).toEqual([
      FETCH,
      FIND,
      MERGE_STEP,
      PLAN_STEP,
      choice(
        `${NOT_ON_A_BRANCH}: the database's change policy cannot be read, so the way back onto the graph cannot be chosen. Have whoever owns the database make its policies readable first.`,
      ),
    ]);
    expect(JSON.stringify(envelope)).not.toContain('db update');
  });

  it.each([
    { case: 'the first migration here is another one', overrides: {} },
    { case: 'there are no migrations here', overrides: { graph: buildGraph([]) } },
  ])(
    'names the missing migrations in the text, and none in meta, when no ledger entry ends in the graph: $case',
    ({ overrides }) => {
      const envelope = mismatch(
        [applied(EARLIER, null, HASH_OTHER), applied(MISSING, HASH_OTHER, HASH_DELETED)],
        overrides,
      );

      expect(envelope).toMatchObject({
        summary: SEVERAL,
        why: `The database applied ${EARLIER}, ${MISSING}, which are not in this checkout. They are usually from another branch that was deployed and is not merged here. ${NOT_IN_GRAPH}`,
        nextActions: [
          FETCH,
          { command: FIND.command },
          choice(`${mergeKeeping('the missing migrations')} ${EMIT}`),
          { command: PLAN_STEP.command },
          { kind: 'run-command' },
        ],
      });
      expect(envelope.meta).toEqual({ ...META, missingMigrations: [] });
    },
  );

  it.each([
    {
      case: 'a subdirectory of the repository',
      cwd: '/work/app/src',
      migrationsDir: '/work/app/migrations',
      path: `../migrations/app/${MISSING}`,
    },
    {
      case: 'a path with a space',
      cwd: '/work/app',
      migrationsDir: '/work/app/my migrations',
      path: `'my migrations/app/${MISSING}'`,
    },
  ])(
    'gives git a path it resolves from where the command ran, for $case',
    ({ cwd, migrationsDir, path }) => {
      const envelope = mismatch(ledger, { migrationsDir, invocation: { ...invocation, cwd } });

      expect(envelope.nextActions?.[1]).toMatchObject({
        command: `git log --all --source --oneline -- ${path}`,
      });
    },
  );
});

describe('errorSignatureOutsideGraph on a database with no recorded change policy', () => {
  const byMigration = [
    applied('20261001T0000_initial', null, HASH_A),
    applied('20261014T0000_request_description_again', HASH_A, HASH_DELETED),
  ];
  const byDbUpdate = [
    applied('20261001T0000_initial', null, HASH_A),
    movedByDbUpdate(HASH_A, HASH_DELETED),
  ];
  const author = (reason: string, from = HASH_A) => ({
    kind: 'user-choice',
    label: `${reason} migrations that bring it back onto the graph: one from ${from} to its current contract, then one from there to ${HASH_B}. Commit them and deploy again.`,
  });
  const DB_UPDATE = [
    { kind: 'run-command', label: PREVIEW, command: DRY_RUN },
    { kind: 'run-command', label: RECONCILE_LABEL, command: RECONCILE },
  ];
  const BY_MIGRATIONS =
    'This database has been changed by migrations. Unless its history does not need to be kept, as for a preview database, author';
  const NOTHING_SHOWS =
    'Nothing this database records shows how it is changed. Unless its history does not need to be kept, as for a preview database, author';
  const undeclared = (
    ledger: readonly LedgerEntryRecord[] | undefined,
    overrides: Partial<ContractSignatureOutsideGraph> = {},
  ) => mismatch(ledger, { declaredChange: undefined, ...overrides });

  it('advises migrations, and no db update, when a migration changed it last', () => {
    const envelope = undeclared(byMigration);

    expect(envelope.nextActions).toEqual([author(BY_MIGRATIONS)]);
    expect(envelope.fix).not.toContain('db update');
    expect(envelope.meta?.['change']).toEqual(DEFAULT_CHANGE);
  });

  it('offers db update when db update changed it last, after migrations', () => {
    expect(undeclared(byDbUpdate).nextActions).toEqual(DB_UPDATE);
  });

  it('advises migrations when it was signed by hand after a migration, which writes no ledger row', () => {
    expect(undeclared([applied('20261001T0000_initial', null, HASH_A)]).nextActions).toEqual([
      author(BY_MIGRATIONS),
    ]);
  });

  it.each([
    { case: 'is empty', ledger: [] },
    { case: 'could not be read', ledger: undefined },
  ])('advises migrations when the ledger $case', ({ ledger }) => {
    expect(undeclared(ledger).nextActions).toEqual([
      author(NOTHING_SHOWS, 'the nearest contract in the migration graph'),
    ]);
  });

  it('advises migrations last, and no db update, when a migration this checkout lacks changed it', () => {
    const envelope = undeclared([
      applied('20261001T0000_initial', null, HASH_A),
      applied('20261013T0910_waiting_list', HASH_A, HASH_DELETED),
    ]);

    expect(envelope.nextActions).toHaveLength(5);
    expect(envelope.nextActions?.[4]).toEqual(
      author(
        'Only if 20261013T0910_waiting_list was planned again under another name, or deleted on purpose: this database has been changed by migrations. Unless its history does not need to be kept, as for a preview database, author',
      ),
    );
    expect(JSON.stringify(envelope)).not.toContain('db update');
  });

  it('lets a policy that permits db update decide before the ledger', () => {
    expect(undeclared(byMigration, { declaredChange: ['reconcile'] }).nextActions).toEqual(
      DB_UPDATE,
    );
  });

  it('lets a ref that declares only migrations decide before the ledger', () => {
    const envelope = undeclared(byDbUpdate, {
      declaredChange: ['migrate'],
      targetRefName: 'production',
    });

    expect(envelope.nextActions).toEqual([
      author('production declares that its database changes only through migrations. Author'),
    ]);
  });
});

describe('errorSignatureOutsideGraph on a database an earlier release migrated, with other hash rules', () => {
  const HASH_OLD_INITIAL = '1'.repeat(64);
  const HASH_OLD_LATEST = '2'.repeat(64);
  const EVERY_MIGRATION =
    'Every migration its ledger records is still on disk under the same name, but its contract signature and ledger record the hashes an earlier release gave those contracts.';
  const GUIDES_URL =
    'https://github.com/prisma/orm/tree/main/skills/prisma-8/upgrading/app/upgrades';
  const SIGN_AFTER_RC_29 = `If the database was last deployed with a release from 8.0.0-rc.26 to 8.0.0-rc.28, sign it as the upgrade instructions from 8.0.0-rc.28 to 8.0.0-rc.29 say, under "Deploy and sign every database". ${GUIDES_URL}/8.0.0-rc.28-to-8.0.0-rc.29`;
  const SIGN_AFTER_RC_26 = `If the database was last deployed before 8.0.0-rc.26, sign it as the upgrade instructions from 8.0.0-rc.25 to 8.0.0-rc.26 say, in \`contract-hash-inputs\`, under "Sign every database in that release's deploy". ${GUIDES_URL}/8.0.0-rc.25-to-8.0.0-rc.26`;
  const GUIDE_ADVICE = {
    fix: [
      'The upgrade instructions of the release that changed these hashes say whether the database needs signing, at which contract, and with which command.',
      SIGN_AFTER_RC_29,
      SIGN_AFTER_RC_26,
    ].join('\n'),
    nextActions: [
      { kind: 'user-choice', label: SIGN_AFTER_RC_29 },
      { kind: 'user-choice', label: SIGN_AFTER_RC_26 },
    ],
  };
  const RECONCILE_ADVICE = {
    fix: [MOVE_WITH_DB_UPDATE, `  ${DRY_RUN}`, `  ${RECONCILE}`].join('\n'),
    nextActions: [
      { kind: 'run-command', label: PREVIEW, command: DRY_RUN },
      { kind: 'run-command', label: RECONCILE_LABEL, command: RECONCILE },
    ],
  };
  const oldLedger = [
    applied('20261001T0000_initial', null, HASH_OLD_INITIAL),
    applied('20261014T0000_request_description_again', HASH_OLD_INITIAL, HASH_OLD_LATEST),
  ];
  const graphWithInserted = buildGraph([
    entry(EMPTY_CONTRACT_HASH, HASH_A, '20261001T0000_initial'),
    entry(HASH_A, HASH_OTHER, '20261010T0000_teammate_inserted'),
    entry(HASH_OTHER, HASH_B, '20261014T0000_request_description_again'),
  ]);

  function earlierRelease(
    ledger: readonly LedgerEntryRecord[] | undefined,
    overrides: Partial<ContractSignatureOutsideGraph> = {},
  ) {
    const envelope = mismatch(ledger, {
      signatureHash: ledger?.at(-1)?.to ?? HASH_OLD_LATEST,
      ...overrides,
    });
    return { why: envelope.why, fix: envelope.fix, nextActions: envelope.nextActions };
  }

  function whyFor(signatureHash: string, cause: string, spaceId = 'app'): string {
    return `The database's contract signature names ${signatureHash}, which no migration in migrations/${spaceId} starts or ends at. ${cause}`;
  }

  it('points to the signing step of the upgrade instructions, and prints no command', () => {
    expect(earlierRelease(oldLedger)).toEqual({
      why: whyFor(HASH_OLD_LATEST, EVERY_MIGRATION),
      ...GUIDE_ADVICE,
    });
  });

  it.each([
    [
      'the emitted contract is further on',
      {
        graph: graphWithThird,
        owner: { kind: 'application', emittedContractHash: HASH_EMITTED },
        targetHash: HASH_EMITTED,
      },
    ],
    ['the change policy permits only migrations', { change: ['migrate'] }],
    ['the command was given a ref', { targetRefName: 'production' }],
  ] as const)('gives the same pointer when %s', (_, overrides) => {
    expect(earlierRelease(oldLedger, overrides)).toEqual({
      why: whyFor(HASH_OLD_LATEST, EVERY_MIGRATION),
      ...GUIDE_ADVICE,
    });
  });

  it('explains one application migration at another hash, among migrations at theirs, as planned again, and gives the recovery of a database off its graph', () => {
    const oneChanged = [
      applied('20261001T0000_initial', null, HASH_A),
      applied('20261014T0000_request_description_again', HASH_A, HASH_OLD_LATEST),
    ];

    expect(earlierRelease(oneChanged)).toEqual({
      why: whyFor(
        HASH_OLD_LATEST,
        `After ${HASH_A}, the last graph contract it reached, it applied 20261014T0000_request_description_again, which has since been planned again with different content.`,
      ),
      ...RECONCILE_ADVICE,
    });
  });

  it('points to the signing step when two of the application migrations it applied are at another hash and an earlier one is not', () => {
    const partlyChanged = [
      applied('20261001T0000_initial', null, HASH_A),
      applied('20261014T0000_request_description_again', HASH_A, HASH_OLD_INITIAL),
      applied('20261020T0000_add_post', HASH_OLD_INITIAL, HASH_OLD_LATEST),
    ];

    expect(earlierRelease(partlyChanged, { graph: graphWithThird })).toEqual({
      why: whyFor(
        HASH_OLD_LATEST,
        'Every migration its ledger records is still on disk under the same name, but for 20261014T0000_request_description_again and 20261020T0000_add_post the ledger records the hashes an earlier release gave those contracts, and its contract signature names the one 20261020T0000_add_post ended at.',
      ),
      ...GUIDE_ADVICE,
    });
  });

  it('names the migration of the last ledger row as the one the signature names, after a reset that applied it again', () => {
    const resetAfterAnUpgrade = [
      applied('20261001T0000_initial', null, HASH_OLD_INITIAL),
      applied('20261014T0000_request_description_again', HASH_OLD_INITIAL, HASH_OLD_LATEST),
      applied('20261020T0000_add_post', HASH_B, HASH_EMITTED),
      applied('20261001T0000_initial', null, HASH_OLD_INITIAL),
    ];

    expect(earlierRelease(resetAfterAnUpgrade, { graph: graphWithThird }).why).toBe(
      whyFor(
        HASH_OLD_INITIAL,
        'Every migration its ledger records is still on disk under the same name, but for 20261001T0000_initial and 20261014T0000_request_description_again the ledger records the hashes an earlier release gave those contracts, and its contract signature names the one 20261001T0000_initial ended at.',
      ),
    );
  });

  it('says a single applied migration may have been planned again, and gives the recovery of a database off its graph', () => {
    expect(earlierRelease(oldLedger.slice(0, 1))).toEqual({
      why: whyFor(
        HASH_OLD_INITIAL,
        'The one migration its ledger records, 20261001T0000_initial, is still on disk under the same name, but with another hash: either an earlier release, which gave its contract another hash, applied it, or it has since been planned again with different content.',
      ),
      ...RECONCILE_ADVICE,
    });
  });

  it('counts a migration its ledger records twice once, and gives the recovery of a database off its graph', () => {
    const appliedTwice = [
      applied('20261001T0000_initial', null, HASH_OLD_INITIAL),
      applied('20261001T0000_initial', HASH_OLD_INITIAL, HASH_OLD_INITIAL),
    ];

    expect(earlierRelease(appliedTwice)).toEqual({
      why: whyFor(
        HASH_OLD_INITIAL,
        'The one migration its ledger records, 20261001T0000_initial, is still on disk under the same name, but with another hash: either an earlier release, which gave its contract another hash, applied it, or it has since been planned again with different content.',
      ),
      ...RECONCILE_ADVICE,
    });
  });

  it('gives the recovery of a database off its graph when a migration was inserted before one its ledger records', () => {
    expect(earlierRelease(oldLedger, { graph: graphWithInserted })).toEqual({
      why: whyFor(HASH_OLD_LATEST, CAUSE_UNKNOWN),
      ...RECONCILE_ADVICE,
    });
  });

  it('gives the recovery of a database off its graph when the first migration its ledger records does not start at the empty contract', () => {
    const fromTheMiddle = [
      applied('20261014T0000_request_description_again', HASH_OLD_INITIAL, HASH_OLD_LATEST),
      applied('20261020T0000_add_post', HASH_OLD_LATEST, HASH_DELETED),
    ];

    expect(earlierRelease(fromTheMiddle, { graph: graphWithThird }).nextActions).toEqual(
      RECONCILE_ADVICE.nextActions,
    );
  });

  it.each([
    ['the ledger could not be read', undefined, HASH_OLD_LATEST],
    ['the ledger is empty', [], HASH_OLD_LATEST],
    [
      'its last row names no migration on disk',
      [...oldLedger.slice(0, 1), movedByDbUpdate(HASH_OLD_INITIAL, HASH_OLD_LATEST)],
      HASH_OLD_LATEST,
    ],
    [
      'a migration it applied ends at the hash the ledger recorded',
      [
        applied('20261001T0000_initial', null, HASH_A),
        applied('20261014T0000_request_description_again', HASH_A, HASH_OLD_LATEST),
      ],
      HASH_OLD_LATEST,
    ],
    ['the signature is not where the ledger ends', oldLedger, HASH_DELETED],
  ] as const)(
    'keeps the recovery of a database off its graph when %s',
    (_, ledger, signatureHash) => {
      expect(earlierRelease(ledger, { signatureHash }).nextActions).toEqual(
        RECONCILE_ADVICE.nextActions,
      );
    },
  );

  it('keeps the migrations-only recovery when the ledger cannot place the database', () => {
    const advice = earlierRelease(
      [...oldLedger.slice(0, 1), movedByDbUpdate(HASH_OLD_INITIAL, HASH_OLD_LATEST)],
      { change: ['migrate'] },
    );

    expect(advice.nextActions).toEqual([
      {
        kind: 'user-choice',
        label: migrationsOnlyPolicy('the nearest contract in the migration graph'),
      },
    ]);
  });

  describe('for an extension space', () => {
    const extension = {
      spaceId: 'pgvector',
      targetHash: HASH_B,
      owner: { kind: 'extension' },
    } as const;

    it('points to the signing step of the upgrade instructions', () => {
      expect(earlierRelease(oldLedger, extension)).toEqual({
        why: whyFor(HASH_OLD_LATEST, EVERY_MIGRATION, 'pgvector'),
        ...GUIDE_ADVICE,
      });
    });

    it('points to the signing step when only the later contracts got new hashes, as when a release renames a namespace only some of them have', () => {
      const partlyChanged = [
        applied('20261001T0000_initial', null, HASH_A),
        applied('20261014T0000_request_description_again', HASH_A, HASH_OLD_LATEST),
      ];

      expect(earlierRelease(partlyChanged, extension)).toEqual({
        why: whyFor(
          HASH_OLD_LATEST,
          'Every migration its ledger records is still on disk under the same name, but for 20261014T0000_request_description_again the ledger records the hash an earlier release gave that contract, and its contract signature names it.',
          'pgvector',
        ),
        ...GUIDE_ADVICE,
      });
    });

    it('points there when the one migration it ships was applied, since its user cannot plan that migration again', () => {
      expect(
        earlierRelease(oldLedger.slice(0, 1), {
          ...extension,
          graph: buildGraph([entry(EMPTY_CONTRACT_HASH, HASH_A, '20261001T0000_initial')]),
          targetHash: HASH_A,
        }),
      ).toEqual({
        why: whyFor(
          HASH_OLD_INITIAL,
          'The one migration its ledger records, 20261001T0000_initial, is still on disk under the same name, but its contract signature and ledger record the hash an earlier release gave that contract.',
          'pgvector',
        ),
        ...GUIDE_ADVICE,
      });
    });

    it('gives the extension advice when a migration was inserted before one its ledger records', () => {
      expect(
        earlierRelease(oldLedger, { ...extension, graph: graphWithInserted }).nextActions[0],
      ).toEqual({
        kind: 'user-choice',
        label: `Install a version of the extension whose migrations include the contract the database is at (${HASH_OLD_LATEST}), or ask the extension's maintainers for one.`,
      });
    });
  });
});

describe('readLedgerQuietly', () => {
  it('returns the ledger the read gives', async () => {
    const ledger = [applied('20261001T0000_initial', null, HASH_A)];

    expect(await readLedgerQuietly(async () => ledger)).toEqual(ledger);
  });

  it('returns undefined when the read fails', async () => {
    expect(
      await readLedgerQuietly(async () => {
        throw new Error('permission denied for table _prisma_ledger');
      }),
    ).toBeUndefined();
  });
});
