import { PRISMA_CONTRACT_SPACE_ID } from '@internal/framework-components/control';
import {
  PRISMA_CONTRACT_SPACE_SIGNATURE_COLUMNS,
  PRISMA_TABLE_NAMES,
  type PrismaTableName,
  RELEASE_CANDIDATE_TABLE_NAMES,
  type ReleaseCandidateTableName,
} from '@internal/target-mysql/contract-free';
import { isNoSuchTableError, isTableAccessRefusal } from '@internal/target-mysql/errors';
import { firstValueHolds, quoteIdentifier } from '@internal/target-mysql/sql-utils';

/** A connection as the reads of the Prisma contract space's tables use it: one statement at a time, its rows returned whole. */
export interface StatementRunner {
  query<Row = Record<string, unknown>>(
    sql: string,
    params?: readonly unknown[],
  ): Promise<{ readonly rows: readonly Row[] }>;
}

/**
 * Whether the database has `table`, a table of the Prisma contract space at this release's contract or at its earlier one, the release candidates', as a base table. `information_schema` lists only the tables the role holds a privilege on, so the server is first asked to open the table: only its answer that no such table exists means the table is missing, and any other failure, such as a refusal for a role without a grant on it, is thrown.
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

/** The data type of each column every release reads the Prisma contract space's row through, as the space's first migration created it. */
const PRISMA_CONTRACT_SPACE_SIGNATURE_COLUMN_TYPES: Readonly<
  Record<(typeof PRISMA_CONTRACT_SPACE_SIGNATURE_COLUMNS)[number], string>
> = {
  space: 'varchar',
  core_hash: 'varchar',
  profile_hash: 'varchar',
  invariants: 'text',
};

/** What a database's `prisma_signatures` is: missing, a table in Prisma's form (it has the columns, with their data types, that every release reads the Prisma contract space's row through, as the first migration's own check of the table asks), or a table of that name in another form. A project's own table with those columns also has Prisma's form. */
export type SignaturesTable = 'missing' | 'prisma-form' | 'other';

/** What the tables of the Prisma contract space say before a reader reads them: what `prisma_signatures` is, and the tables of the space's earlier contract, the release candidates', still there while the space has not reached this release's contract. */
export interface PrismaTablesState {
  readonly signaturesTable: SignaturesTable;
  readonly releaseCandidateTablesLeft: readonly string[] | undefined;
}

/** What `prisma_signatures` is. A table the role may not read fails the read, as {@link prismaTableExists} does. */
export async function readSignaturesTable(driver: StatementRunner): Promise<SignaturesTable> {
  if (!(await prismaTableExists(driver, PRISMA_TABLE_NAMES.signatures))) {
    return 'missing';
  }
  const pairs = PRISMA_CONTRACT_SPACE_SIGNATURE_COLUMNS.map(() => '(?, ?)').join(', ');
  const { rows } = await driver.query<Record<string, unknown>>(
    `SELECT COUNT(DISTINCT LOWER(COLUMN_NAME)) = ${PRISMA_CONTRACT_SPACE_SIGNATURE_COLUMNS.length} AS result FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND (LOWER(COLUMN_NAME), DATA_TYPE) IN (${pairs})`,
    [
      PRISMA_TABLE_NAMES.signatures,
      ...PRISMA_CONTRACT_SPACE_SIGNATURE_COLUMNS.flatMap((column) => [
        column,
        PRISMA_CONTRACT_SPACE_SIGNATURE_COLUMN_TYPES[column],
      ]),
    ],
  );
  return firstValueHolds(rows) ? 'prisma-form' : 'other';
}

async function prismaContractSpaceRowExists(driver: StatementRunner): Promise<boolean> {
  const row = await driver.query<Record<string, unknown>>(
    `SELECT EXISTS (SELECT 1 FROM ${quoteIdentifier(PRISMA_TABLE_NAMES.signatures)} WHERE ${quoteIdentifier('space')} = ?) AS result`,
    [PRISMA_CONTRACT_SPACE_ID],
  );
  return firstValueHolds(row.rows);
}

/** The tables of the Prisma contract space's earlier contract, the release candidates', still there. One the role may not read is left out once another is seen, since either shows the space is behind; when none is seen, the refusal is thrown, so a role that may not look does not take the space as up to date. Any other failure, such as a lost connection, is thrown as it is. */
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
 * What the tables of the Prisma contract space say before a reader reads them. The space is behind while a table of its earlier contract, the release candidates', is still there and `prisma_signatures` has no row of the space, which only the runner writes once the space's migration has finished. A table of the earlier contract seen after that was created again by a release candidate's tool, which creates both tables whenever it changes or signs a database, and holds nothing this release reads, so it is not looked at: a role need not be able to read it.
 *
 * Every table is asked of the server, not of `information_schema`, which hides a table the role holds no grant on, so a role that may not read a table fails instead of taking it as missing.
 */
export async function readPrismaTablesState(driver: StatementRunner): Promise<PrismaTablesState> {
  const signaturesTable = await readSignaturesTable(driver);
  if (signaturesTable === 'prisma-form' && (await prismaContractSpaceRowExists(driver))) {
    return { signaturesTable, releaseCandidateTablesLeft: undefined };
  }
  const left = await releaseCandidateTablesThere(driver);
  return { signaturesTable, releaseCandidateTablesLeft: left.length === 0 ? undefined : left };
}
