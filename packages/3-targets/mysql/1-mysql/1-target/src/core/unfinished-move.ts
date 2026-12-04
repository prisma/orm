import { type CliStructuredError, errorPrismaSpaceBehind } from '@internal/errors/control';
import { errorPrismaTablesFromEarlierRelease } from '@internal/family-sql/control';
import { PRISMA_SPACE_ID } from '@internal/framework-components/control';
import { type PrismaTablesQuery, prismaTableExists } from './prisma-table-exists';
import {
  PRISMA_SPACE_SIGNATURE_COLUMNS,
  PRISMA_TABLE_NAMES,
  PRISMA_TABLES_LOCATIONS,
  RELEASE_CANDIDATE_TABLE_NAMES,
} from './prisma-tables';
import { quoteIdentifier } from './sql-utils';

/** A move of Prisma's records out of the release candidates' tables that has not finished: the release candidates' tables still there, and whether a run of the move stopped part way, which is so once it has created `prisma_signatures`, its first table, with the columns every release reads. */
export interface UnfinishedMove {
  readonly tablesLeft: readonly string[];
  readonly stoppedPartWay: boolean;
}

/** Whether a statement's one value is true, as MySQL and MariaDB return a boolean: a number or its text. */
function holds(rows: readonly Record<string, unknown>[]): boolean {
  const value = rows[0] === undefined ? undefined : Object.values(rows[0])[0];
  if (typeof value === 'string') return value !== '0' && value.length > 0;
  return Boolean(value);
}

/** The data type of each column every release reads the Prisma space's row through, as Prisma's first migration created it. */
const PRISMA_SPACE_SIGNATURE_COLUMN_TYPES: Readonly<
  Record<(typeof PRISMA_SPACE_SIGNATURE_COLUMNS)[number], string>
> = {
  space: 'varchar',
  core_hash: 'varchar',
  profile_hash: 'varchar',
  invariants: 'text',
};

/** What a database's `prisma_signatures` is: missing, the table Prisma's first migration created, or a table of that name that Prisma did not create. */
export interface SignaturesTable {
  readonly exists: boolean;
  /** Whether the table has the columns, with their data types, that every release reads the Prisma space's row through, as the first migration's own check of the table asks. */
  readonly isPrismas: boolean;
}

/**
 * What Prisma's tables say before a reader reads them: what `prisma_signatures` is, and the move out of the release candidates' tables when it has not finished. `signaturesTable` is `undefined` when the role may not read `prisma_signatures` and a release candidate's table is there: a database not yet brought up to date, read by a role granted only the release candidates' tables.
 */
export interface PrismaTablesState {
  readonly signaturesTable: SignaturesTable | undefined;
  readonly unfinishedMove: UnfinishedMove | undefined;
}

/** What `prisma_signatures` is. A table the role may not read fails the read, as {@link prismaTableExists} does. */
export async function readSignaturesTable(driver: PrismaTablesQuery): Promise<SignaturesTable> {
  if (!(await prismaTableExists(driver, PRISMA_TABLE_NAMES.signatures))) {
    return { exists: false, isPrismas: false };
  }
  const pairs = PRISMA_SPACE_SIGNATURE_COLUMNS.map(() => '(?, ?)').join(', ');
  const { rows } = await driver.query<Record<string, unknown>>(
    `SELECT COUNT(DISTINCT LOWER(COLUMN_NAME)) = ${PRISMA_SPACE_SIGNATURE_COLUMNS.length} AS result FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND (LOWER(COLUMN_NAME), DATA_TYPE) IN (${pairs})`,
    [
      PRISMA_TABLE_NAMES.signatures,
      ...PRISMA_SPACE_SIGNATURE_COLUMNS.flatMap((column) => [
        column,
        PRISMA_SPACE_SIGNATURE_COLUMN_TYPES[column],
      ]),
    ],
  );
  return { exists: true, isPrismas: holds(rows) };
}

async function prismaSpaceRowExists(driver: PrismaTablesQuery): Promise<boolean> {
  const row = await driver.query<Record<string, unknown>>(
    `SELECT EXISTS (SELECT 1 FROM ${quoteIdentifier(PRISMA_TABLE_NAMES.signatures)} WHERE ${quoteIdentifier('space')} = ?) AS result`,
    [PRISMA_SPACE_ID],
  );
  return holds(row.rows);
}

/** The release candidates' tables still there. One the role may not read is left out once another is seen, since either shows the database is behind; when none is seen, the refusal is thrown, so a role that may not look does not take the move as finished. */
async function releaseCandidateTablesLeft(driver: PrismaTablesQuery): Promise<readonly string[]> {
  const left: string[] = [];
  let refusal: { readonly error: unknown } | undefined;
  for (const table of Object.values(RELEASE_CANDIDATE_TABLE_NAMES)) {
    try {
      if (await prismaTableExists(driver, table)) left.push(table);
    } catch (error) {
      refusal ??= { error };
    }
  }
  if (left.length === 0 && refusal !== undefined) throw refusal.error;
  return left;
}

/**
 * What Prisma's tables say before a reader reads them. MySQL commits each statement of the `_prisma` space's first migration as it runs, so a run that stopped part way leaves a release candidate's table beside the new ones. The move has finished once `prisma_signatures` has the `_prisma` space's row, which only the runner writes, after the migration's last statement drops `_prisma_marker`; a release candidate's table seen after that was created again by a release candidate's tool, which creates both tables whenever it changes or signs a database, and holds nothing this release reads, so it is not looked at: a role need not be able to read it.
 *
 * Every table is asked of the server, not of `information_schema`, which hides a table the role holds no grant on, so a role that may not read a table fails instead of taking it as missing. The one exception is a role refused `prisma_signatures` that can see a release candidate's table: that database is behind whatever `prisma_signatures` holds, and saying so names what to run, where the refusal would name a table the user has not heard of. That role is typically one granted the release candidates' tables by name, before the move created the new ones.
 */
export async function readPrismaTablesState(driver: PrismaTablesQuery): Promise<PrismaTablesState> {
  let signaturesTable: SignaturesTable;
  try {
    signaturesTable = await readSignaturesTable(driver);
  } catch (refusal) {
    const left = await releaseCandidateTablesLeft(driver).catch(() => []);
    if (left.length === 0) throw refusal;
    return {
      signaturesTable: undefined,
      unfinishedMove: { tablesLeft: left, stoppedPartWay: false },
    };
  }
  if (signaturesTable.isPrismas && (await prismaSpaceRowExists(driver))) {
    return { signaturesTable, unfinishedMove: undefined };
  }
  const left = await releaseCandidateTablesLeft(driver);
  return {
    signaturesTable,
    unfinishedMove:
      left.length === 0
        ? undefined
        : { tablesLeft: left, stoppedPartWay: signaturesTable.isPrismas },
  };
}

/** The release candidates' tables as messages name them, ``the table `_prisma_marker` `` or ``the tables `_prisma_marker` and `_prisma_ledger` ``. */
export function releaseCandidateTablesNamed(tables: readonly string[]): string {
  const quoted = tables.map((table) => `\`${table}\``);
  return quoted.length === 1
    ? `the table ${quoted[0]}`
    : `the tables ${quoted.slice(0, -1).join(', ')} and ${quoted.at(-1)}`;
}

/** `CONTRACT.PRISMA_SPACE_BEHIND` for a move that has not finished, naming only the release candidates' tables still there. */
export function errorUnfinishedMove(move: UnfinishedMove): CliStructuredError {
  if (!move.stoppedPartWay) {
    return errorPrismaTablesFromEarlierRelease({
      ...PRISMA_TABLES_LOCATIONS,
      releaseCandidateLocation: releaseCandidateTablesNamed(move.tablesLeft),
    });
  }
  return errorPrismaSpaceBehind({
    why: `They were being moved from ${releaseCandidateTablesNamed(move.tablesLeft)}, where the release candidates of Prisma 8 kept them, into ${PRISMA_TABLES_LOCATIONS.location}, and the move stopped part way, so this release cannot read which contract the database matches until it has finished.`,
    meta: { spaceId: PRISMA_SPACE_ID, situation: 'releaseCandidateSchema' },
  });
}
