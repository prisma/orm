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
  'A migration it applied was planned again or deleted, or `db update` moved it to a contract no migration ends at.';
const MOVE_WITH_DB_UPDATE =
  'db update moves the database without a reset, and asks before losing data unless the database permits it. Preview the changes, then reconcile it:';
const PREVIEW =
  'db update moves the database without a reset, and asks before losing data unless the database permits it. Preview the changes';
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
      { kind: 'run-command', label: PREVIEW, command: DRY_RUN },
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
        label: PREVIEW,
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
      { kind: 'run-command', label: 'Reconcile the database', command: RECONCILE },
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
