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
  'A migration it applied was planned again or deleted, or `db update` moved it to a contract no migration ends at.';
const MOVE_WITH_DB_UPDATE = 'Move it with db update; its data stays:';
const DRY_RUN = `{bin} db update --to ${HASH_B} --dry-run --db <url>`;
const RECONCILE = `{bin} db update --to ${HASH_B} --db <url>`;

function migrationsOnlyPolicy(from: string, to = HASH_B): string {
  return `This database's change policy permits only migrations. Author migrations that bring it back onto the graph: one from ${from} to its current contract, then one from there to ${to}. Commit them and deploy again.`;
}

const DEFAULT_CHANGE = ['migrate', 'reconcile'] as const;

function migrationsOnly(from: string, to: string): string {
  return `Plan a migration from ${from} to the database's current contract, then one to ${to}, commit them, and deploy again.`;
}

function expectedEnvelope(args: {
  readonly why: string;
  readonly from: string;
  readonly meta: Record<string, unknown>;
}) {
  return {
    ok: false,
    code: 'MIGRATION.SIGNATURE_NOT_IN_GRAPH',
    severity: 'error',
    summary: SUMMARY,
    why: `${OPENING} ${args.why}`,
    fix: [MOVE_WITH_DB_UPDATE, `  ${DRY_RUN}`, `  ${RECONCILE}`].join('\n'),
    nextActions: [
      { kind: 'run-command', label: 'Preview the changes', command: DRY_RUN },
      { kind: 'run-command', label: 'Reconcile the database', command: RECONCILE },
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
    targetRefName: undefined,
    prismaRecordsBroughtUpToDate: false,
    ...overrides,
  }).toEnvelope();
}

const META = {
  spaceId: 'app',
  signatureHash: HASH_DELETED,
  targetHash: HASH_B,
  change: DEFAULT_CHANGE,
};

describe('errorSignatureOutsideGraph', () => {
  it('names the last graph contract and the migration no longer on disk', () => {
    const ledger = [
      applied('20261001T0000_initial', null, HASH_A),
      applied('20261013T0910_request_description', HASH_A, HASH_DELETED),
    ];

    expect(mismatch(ledger)).toEqual(
      expectedEnvelope({
        why: `${AFTER_LAST} it applied 20261013T0910_request_description, which is no longer on disk.`,
        from: HASH_A,
        meta: {
          ...META,
          lastGraphHash: HASH_A,
          missingMigrations: ['20261013T0910_request_description'],
        },
      }),
    );
  });

  it('lists every migration applied after the last graph contract, oldest first', () => {
    const ledger = [
      applied('20261001T0000_initial', null, HASH_A),
      applied('20261013T0910_first', HASH_A, HASH_OTHER),
      applied('20261013T0911_second', HASH_OTHER, HASH_DELETED),
    ];

    expect(mismatch(ledger)).toEqual(
      expectedEnvelope({
        why: `${AFTER_LAST} it applied 20261013T0910_first, 20261013T0911_second, which are no longer on disk.`,
        from: HASH_A,
        meta: {
          ...META,
          lastGraphHash: HASH_A,
          missingMigrations: ['20261013T0910_first', '20261013T0911_second'],
        },
      }),
    );
  });

  it('names five missing migrations and counts the rest, keeping all of them in meta', () => {
    const names = Array.from({ length: 7 }, (_, index) => `20261013T091${index}_change`);
    const ledger = [
      applied('20261001T0000_initial', null, HASH_A),
      ...names.map((name) => applied(name, HASH_A, HASH_DELETED)),
    ];

    expect(mismatch(ledger)).toEqual(
      expectedEnvelope({
        why: `${AFTER_LAST} it applied ${names.slice(0, 5).join(', ')}, and 2 more, which are no longer on disk.`,
        from: HASH_A,
        meta: { ...META, lastGraphHash: HASH_A, missingMigrations: names },
      }),
    );
  });

  it('says a migration whose directory is still on disk was planned again, and does not list it as missing', () => {
    const ledger = [
      applied('20261001T0000_initial', null, HASH_A),
      applied('20261014T0000_request_description_again', HASH_A, HASH_DELETED),
    ];

    expect(mismatch(ledger)).toEqual(
      expectedEnvelope({
        why: `${AFTER_LAST} it applied 20261014T0000_request_description_again, which has since been planned again with different content.`,
        from: HASH_A,
        meta: { ...META, lastGraphHash: HASH_A, missingMigrations: [] },
      }),
    );
  });

  it('names the missing migrations, then the ones planned again', () => {
    const ledger = [
      applied('20261001T0000_initial', null, HASH_A),
      applied('20261013T0910_first', HASH_A, HASH_OTHER),
      applied('20261014T0000_request_description_again', HASH_OTHER, HASH_DELETED),
    ];

    expect(mismatch(ledger)).toEqual(
      expectedEnvelope({
        why: `${AFTER_LAST} it applied 20261013T0910_first, which is no longer on disk, and 20261014T0000_request_description_again, which has since been planned again with different content.`,
        from: HASH_A,
        meta: { ...META, lastGraphHash: HASH_A, missingMigrations: ['20261013T0910_first'] },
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
        from: HASH_A,
        meta: { ...META, lastGraphHash: HASH_A, missingMigrations: [] },
      }),
    );
  });

  it('names the missing migrations and the db update move when both followed the last graph contract', () => {
    const ledger = [
      applied('20261001T0000_initial', null, HASH_A),
      applied('20261013T0910_request_description', HASH_A, HASH_OTHER),
      movedByDbUpdate(HASH_OTHER, HASH_DELETED),
    ];

    expect(mismatch(ledger)).toEqual(
      expectedEnvelope({
        why: `${AFTER_LAST} it applied 20261013T0910_request_description, which is no longer on disk. After that, ${MOVED_BY_DB_UPDATE}`,
        from: HASH_A,
        meta: {
          ...META,
          lastGraphHash: HASH_A,
          missingMigrations: ['20261013T0910_request_description'],
        },
      }),
    );
  });

  it('says the signature moved without a migration when nothing followed the last graph contract', () => {
    const ledger = [applied('20261001T0000_initial', null, HASH_A)];

    expect(mismatch(ledger)).toEqual(
      expectedEnvelope({
        why: `${AFTER_LAST} its contract signature was moved without a migration, for example by \`db sign\`.`,
        from: HASH_A,
        meta: { ...META, lastGraphHash: HASH_A, missingMigrations: [] },
      }),
    );
  });

  it.each([
    { case: 'the ledger is empty', ledger: [] },
    {
      case: 'no ledger entry ends in the graph',
      ledger: [
        applied('20261013T0910_first', null, HASH_OTHER),
        applied('20261013T0911_second', HASH_OTHER, HASH_DELETED),
      ],
    },
  ])(
    'leaves the history out and starts from the nearest graph contract when $case',
    ({ ledger }) => {
      expect(mismatch(ledger)).toEqual(
        expectedEnvelope({
          why: CAUSE_UNKNOWN,
          from: 'the nearest contract in the migration graph',
          meta: { ...META, missingMigrations: [] },
        }),
      );
    },
  );

  it('leaves the history and missingMigrations out when the ledger could not be read', () => {
    expect(mismatch(undefined)).toEqual(
      expectedEnvelope({
        why: CAUSE_UNKNOWN,
        from: 'the nearest contract in the migration graph',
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
        label: 'Preview the changes',
        command: '{bin} db update --dry-run --db <url>',
      },
      {
        kind: 'run-command',
        label: 'Reconcile the database',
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
    const authorOne = `The database is already at the target, but no migration ends there: author a migration from ${HASH_A} to ${HASH_DELETED}, commit it, and deploy again.`;

    expect({ fix: envelope.fix, nextActions: envelope.nextActions }).toEqual({
      fix: authorOne,
      nextActions: [{ kind: 'user-choice', label: authorOne }],
    });
  });

  it('gives only the authored migrations when the change policy permits only migrations', () => {
    const ledger = [
      applied('20261001T0000_initial', null, HASH_A),
      applied('20261013T0910_request_description', HASH_A, HASH_DELETED),
    ];

    expect(mismatch(ledger, { change: ['migrate'] })).toEqual({
      ...expectedEnvelope({
        why: `${AFTER_LAST} it applied 20261013T0910_request_description, which is no longer on disk.`,
        from: HASH_A,
        meta: {
          ...META,
          change: ['migrate'],
          lastGraphHash: HASH_A,
          missingMigrations: ['20261013T0910_request_description'],
        },
      }),
      fix: migrationsOnlyPolicy(HASH_A),
      nextActions: [{ kind: 'user-choice', label: migrationsOnlyPolicy(HASH_A) }],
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
        signatureHash: HASH_DELETED,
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

describe('errorSignatureOutsideGraph on a database whose records this run brought up to date', () => {
  const HASH_OLD_INITIAL = '1'.repeat(64);
  const HASH_OLD_LATEST = '2'.repeat(64);
  const EARLIER_RELEASE =
    'This run first brought the records Prisma keeps for itself in this database up to date, so an earlier release migrated it. Releases before 8.0.0-rc.26 computed contract hashes by other rules, and the signature still names the hash that release computed.';
  const SIGN =
    "Record this release's hashes for the contract the database is at. `db sign` checks the schema matches it and changes nothing in it:";
  const upToDateLedger = [
    applied('20261001T0000_initial', null, HASH_OLD_INITIAL),
    applied('20261014T0000_request_description_again', HASH_OLD_INITIAL, HASH_OLD_LATEST),
  ];

  function signAdvice(sign: string, migrate: string) {
    return {
      fix: [SIGN, `  ${sign}`, 'Then apply what is pending:', `  ${migrate}`].join('\n'),
      nextActions: [
        {
          kind: 'run-command',
          label: "Sign the database with this release's hashes",
          command: sign,
        },
        { kind: 'run-command', label: 'Apply what is pending', command: migrate },
      ],
    };
  }

  function earlierRelease(
    ledger: readonly LedgerEntryRecord[],
    overrides: Partial<ContractSignatureOutsideGraph> = {},
  ) {
    const envelope = mismatch(ledger, {
      signatureHash: HASH_OLD_LATEST,
      prismaRecordsBroughtUpToDate: true,
      ...overrides,
    });
    return { why: envelope.why, fix: envelope.fix, nextActions: envelope.nextActions };
  }

  it('signs the emitted contract with no --to when the last migration the database applied ends at it', () => {
    expect(earlierRelease(upToDateLedger)).toEqual({
      why: `The database's contract signature names ${HASH_OLD_LATEST}, which no migration in migrations/app starts or ends at. ${EARLIER_RELEASE}`,
      ...signAdvice('{bin} db sign --no-advance-ref --db <url>', '{bin} db migrate --db <url>'),
    });
  });

  it('signs at the directory of the last migration the database applied when the emitted contract is further on', () => {
    expect(earlierRelease(upToDateLedger.slice(0, 1))).toMatchObject(
      signAdvice(
        '{bin} db sign 20261001T0000_initial --no-advance-ref --db <url>',
        '{bin} db migrate --db <url>',
      ),
    );
  });

  it('signs the emitted contract when the last ledger row names no migration on disk', () => {
    expect(
      earlierRelease([
        ...upToDateLedger.slice(0, 1),
        movedByDbUpdate(HASH_OLD_INITIAL, HASH_OLD_LATEST),
      ]),
    ).toMatchObject(
      signAdvice('{bin} db sign --no-advance-ref --db <url>', '{bin} db migrate --db <url>'),
    );
  });

  it('adds --force when the change policy permits only migrations', () => {
    const forced = '{bin} db sign --no-advance-ref --force --db <url>';
    const advice = earlierRelease(upToDateLedger, { change: ['migrate'] });

    expect(advice.fix?.split('\n')[0]).toBe(
      `${SIGN.slice(0, -1)}. This database's change policy permits only migrations, so \`db sign\` needs --force, which keeps the policy:`,
    );
    expect(advice.nextActions[0]).toEqual({
      kind: 'run-command',
      label: "Sign the database with this release's hashes",
      command: forced,
    });
  });

  it('runs db migrate again to the contract the command was given, by its hash', () => {
    expect(earlierRelease(upToDateLedger, { targetHash: HASH_A }).nextActions[1]).toEqual({
      kind: 'run-command',
      label: 'Apply what is pending',
      command: `{bin} db migrate --to ${HASH_A} --db <url>`,
    });
  });

  it('runs db migrate again to the ref the command was given', () => {
    expect(earlierRelease(upToDateLedger, { targetRefName: 'production' }).nextActions[1]).toEqual({
      kind: 'run-command',
      label: 'Apply what is pending',
      command: '{bin} db migrate --to production --db <url>',
    });
  });

  it('gives the same signing advice for an extension space', () => {
    expect(
      earlierRelease(upToDateLedger, { spaceId: 'pgvector', owner: { kind: 'extension' } })
        .nextActions[0],
    ).toEqual({
      kind: 'run-command',
      label: "Sign the database with this release's hashes",
      command: '{bin} db sign --no-advance-ref --db <url>',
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
