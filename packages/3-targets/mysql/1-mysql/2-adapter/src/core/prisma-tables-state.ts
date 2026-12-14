import { PRISMA_SPACE_ID } from '@internal/framework-components/control';
import {
  PRISMA_SPACE_SIGNATURE_COLUMNS,
  PRISMA_TABLE_NAMES,
  type PrismaTableName,
  RELEASE_CANDIDATE_TABLE_NAMES,
  type ReleaseCandidateTableName,
} from '@internal/target-mysql/contract-free';
import { isNoSuchTableError, isTableAccessRefusal } from '@internal/target-mysql/errors';
import { firstValueHolds, quoteIdentifier } from '@internal/target-mysql/sql-utils';

/** A connection as the reads of Prisma's own tables use it: one statement at a time, its rows returned whole. */
export interface StatementRunner {
  query<Row = Record<string, unknown>>(
    sql: string,
    params?: readonly unknown[],
  ): Promise<{ readonly rows: readonly Row[] }>;
}

/**
 * Whether the database has `table`, one of Prisma's tables or of the release candidates', as a base table. `information_schema` lists only the tables the role holds a privilege on, so the server is first asked to open the table: only its answer that no such table exists means the table is missing, and any other failure, such as a refusal for a role without a grant on it, is thrown.
 */
export async function prismaTableExists(
  driver: StatementRunner,
  table: PrismaTableName | ReleaseCandidateTableName,
): Promise<boolean> {
  try {
    await driver.query(`SELECT 1 FROM ${quoteIdentifier(table)} LIMIT 0`);
  } catch (error) {
    if (isNoSuchTableError(error)) return false;
    throw error;
  }
  const { rows } = await driver.query(
    "SELECT TABLE_NAME FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND TABLE_TYPE = 'BASE TABLE'",
    [table],
  );
  return rows.length > 0;
}

/**
 * What a release candidate's table still there says about the move of Prisma's records out of the release candidates' tables, as far as the role reading them can tell:
 *
 * - `not-started`: no run has created `prisma_signatures` as Prisma's first migration does;
 * - `stopped-part-way`: a run created it, its first table, and stopped before it finished;
 * - `cannot-tell`: the role may not read `prisma_signatures`, so either nothing has moved the records, or the move finished and a release candidate's tool created the tables seen again.
 */
export type MoveProgress = 'not-started' | 'stopped-part-way' | 'cannot-tell';

/** The release candidates' tables still there while the move out of them has not finished, or may not have, and how far it got. */
export interface ReleaseCandidateTablesLeft {
  readonly tablesLeft: readonly string[];
  readonly progress: MoveProgress;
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

/** What a database's `prisma_signatures` is: missing, a table in Prisma's form (it has the columns, with their data types, that every release reads the Prisma space's row through, as the first migration's own check of the table asks), or a table of that name in another form. A project's own table with those columns also has Prisma's form. */
export type SignaturesTable = 'missing' | 'prisma-form' | 'other';

/** What Prisma's tables say before a reader reads them: what `prisma_signatures` is, or `refused` when the role may not read it and a release candidate's table is there, and the release candidates' tables still there while the move out of them has not finished, or may not have. */
export interface PrismaTablesState {
  readonly signaturesTable: SignaturesTable | 'refused';
  readonly releaseCandidateTablesLeft: ReleaseCandidateTablesLeft | undefined;
}

/** What `prisma_signatures` is. A table the role may not read fails the read, as {@link prismaTableExists} does. */
export async function readSignaturesTable(driver: StatementRunner): Promise<SignaturesTable> {
  if (!(await prismaTableExists(driver, PRISMA_TABLE_NAMES.signatures))) {
    return 'missing';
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
  return firstValueHolds(rows) ? 'prisma-form' : 'other';
}

async function prismaSpaceRowExists(driver: StatementRunner): Promise<boolean> {
  const row = await driver.query<Record<string, unknown>>(
    `SELECT EXISTS (SELECT 1 FROM ${quoteIdentifier(PRISMA_TABLE_NAMES.signatures)} WHERE ${quoteIdentifier('space')} = ?) AS result`,
    [PRISMA_SPACE_ID],
  );
  return firstValueHolds(row.rows);
}

/** The release candidates' tables still there. One the role may not read is left out once another is seen, since either shows the database is behind; when none is seen, the refusal is thrown, so a role that may not look does not take the move as finished. Any other failure, such as a lost connection, is thrown as it is. */
async function releaseCandidateTablesThere(driver: StatementRunner): Promise<readonly string[]> {
  const left: string[] = [];
  let refusal: { readonly error: unknown } | undefined;
  for (const table of Object.values(RELEASE_CANDIDATE_TABLE_NAMES)) {
    try {
      if (await prismaTableExists(driver, table)) left.push(table);
    } catch (error) {
      if (!isTableAccessRefusal(error)) throw error;
      refusal ??= { error };
    }
  }
  if (left.length === 0 && refusal !== undefined) throw refusal.error;
  return left;
}

/**
 * What Prisma's tables say before a reader reads them. MySQL commits each statement of the `_prisma` space's first migration as it runs, so a run that stopped part way leaves a release candidate's table beside the new ones. The move has finished once `prisma_signatures` has the `_prisma` space's row, which only the runner writes, after the migration's last statement drops `_prisma_marker`; a release candidate's table seen after that was created again by a release candidate's tool, which creates both tables whenever it changes or signs a database, and holds nothing this release reads, so it is not looked at: a role need not be able to read it.
 *
 * Every table is asked of the server, not of `information_schema`, which hides a table the role holds no grant on, so a role that may not read a table fails instead of taking it as missing. The one exception is a role refused `prisma_signatures` that can see a release candidate's table, typically one granted the release candidates' tables by name before the move created the new ones. Its read reports the tables left with progress `cannot-tell`, whose message says both what to run and what to grant, where the refusal would name a table the user may not have heard of.
 */
export async function readPrismaTablesState(driver: StatementRunner): Promise<PrismaTablesState> {
  let signaturesTable: SignaturesTable;
  try {
    signaturesTable = await readSignaturesTable(driver);
  } catch (error) {
    if (!isTableAccessRefusal(error)) throw error;
    const left = await releaseCandidateTablesThere(driver).catch((other: unknown) => {
      if (isTableAccessRefusal(other)) return [];
      throw other;
    });
    if (left.length === 0) throw error;
    return {
      signaturesTable: 'refused',
      releaseCandidateTablesLeft: { tablesLeft: left, progress: 'cannot-tell' },
    };
  }
  const prismaForm = signaturesTable === 'prisma-form';
  if (prismaForm && (await prismaSpaceRowExists(driver))) {
    return { signaturesTable, releaseCandidateTablesLeft: undefined };
  }
  const left = await releaseCandidateTablesThere(driver);
  return {
    signaturesTable,
    releaseCandidateTablesLeft:
      left.length === 0
        ? undefined
        : { tablesLeft: left, progress: prismaForm ? 'stopped-part-way' : 'not-started' },
  };
}
