import { flag } from '@prisma/cli-engine';

/**
 * The database connection override, declared from here by every command that
 * accepts one so its brief and placeholder cannot drift apart. Resolution
 * order is the flag, then `config.db.connection`, then
 * `CONFIG.DB_CONNECTION_REQUIRED`.
 */
export const dbFlag = flag.string({
  brief: 'Database connection string',
  placeholder: 'url',
});

/** Consent for `db migrate` and `db update` to write the ref's declared policies into the database. */
export const permitPolicyChangeFlag = flag.boolean({
  brief:
    "Check the run against the ref's declared policies and write them into the database when it succeeds",
});

/** `--advance-ref <name>` on the commands that change the database and then advance a ref. */
export const advanceRefFlag = flag.string({
  brief: 'Advance the named ref, instead of db, to the contract the database is at afterwards',
  placeholder: 'name',
});

/** `--no-advance-ref` on the commands that change the database and then advance a ref. */
export const noAdvanceRefFlag = flag.boolean({
  brief: 'Advance no ref (no ref file or snapshot is written)',
});

/** How `db init`, `db update` and `db migrate` choose the ref they advance, for their help. */
export const REF_ADVANCEMENT_HELP =
  "After a successful run it advances the db ref to the database's new\n" +
  'contract, so the next migration plan starts there. It does so only when\n' +
  'the connection comes from prisma.config.ts and the CLI does not detect CI:\n' +
  'without --advance-ref, never with --db and never in CI. Unless CI=false,\n' +
  'which wins over everything else, the CLI detects CI when CI is set or when\n' +
  'a variable that CI services set is present, such as BUILD_NUMBER or\n' +
  'GITHUB_ACTIONS; when CI is the only reason no ref moves, it says so.\n' +
  '--advance-ref <name> advances that ref instead, also with --db and in CI;\n' +
  '--no-advance-ref advances none. A ref that cannot be written is a warning:\n' +
  'the database has already changed. A db migrate that failed after it recorded\n' +
  'migrations also moves db, to the contract they reached.';
