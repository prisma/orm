import { PRISMA_SPACE_ID } from '@internal/framework-components/control';
import { PRISMA_TABLE_NAMES, RELEASE_CANDIDATE_TABLE_NAMES } from './prisma-tables';
import { quoteIdentifier } from './sql-utils';

/** What finding an unfinished move needs of a connection: one statement at a time, its rows returned whole. */
export interface UnfinishedMoveQuery {
  query<Row = Record<string, unknown>>(
    sql: string,
    params?: readonly unknown[],
  ): Promise<{ readonly rows: readonly Row[] }>;
}

/** A move of Prisma's records out of the release candidates' tables that has not finished: the release candidates' tables still there, and whether a run of the move stopped part way, which is so once it has created `prisma_signatures`, its first table. */
export interface UnfinishedMove {
  readonly left: readonly string[];
  readonly stoppedPartWay: boolean;
}

/** Whether a statement's one value is true, as MySQL and MariaDB return a boolean: a number or its text. */
function holds(rows: readonly Record<string, unknown>[]): boolean {
  const value = rows[0] === undefined ? undefined : Object.values(rows[0])[0];
  if (typeof value === 'string') return value !== '0' && value.length > 0;
  return Boolean(value);
}

async function tableExists(driver: UnfinishedMoveQuery, name: string): Promise<boolean> {
  const { rows } = await driver.query(
    "SELECT TABLE_NAME FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND TABLE_TYPE = 'BASE TABLE'",
    [name],
  );
  return rows.length > 0;
}

async function prismaSpaceRowExists(driver: UnfinishedMoveQuery): Promise<boolean> {
  const column = await driver.query<Record<string, unknown>>(
    "SELECT COUNT(*) AS result FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND LOWER(COLUMN_NAME) = 'space'",
    [PRISMA_TABLE_NAMES.signatures],
  );
  if (!holds(column.rows)) return false;
  const row = await driver.query<Record<string, unknown>>(
    `SELECT EXISTS (SELECT 1 FROM ${quoteIdentifier(PRISMA_TABLE_NAMES.signatures)} WHERE ${quoteIdentifier('space')} = ?) AS result`,
    [PRISMA_SPACE_ID],
  );
  return holds(row.rows);
}

/**
 * The move of Prisma's records out of the release candidates' `_prisma_marker` and `_prisma_ledger` when it has not finished, or `undefined`. MySQL commits each statement of the `_prisma` space's first migration as it runs, so a run that stopped part way leaves a release candidate's table beside the new ones. The move has finished once `prisma_signatures` has the `_prisma` space's row, which only the runner writes, after the migration's last statement drops `_prisma_marker`; a release candidate's table seen after that was created again by a release candidate's tool, which creates both tables whenever it changes or signs a database, and holds nothing this release reads.
 */
export async function unfinishedMove(
  driver: UnfinishedMoveQuery,
): Promise<UnfinishedMove | undefined> {
  const left: string[] = [];
  for (const table of Object.values(RELEASE_CANDIDATE_TABLE_NAMES)) {
    if (await tableExists(driver, table)) left.push(table);
  }
  if (left.length === 0) return undefined;
  const stoppedPartWay = await tableExists(driver, PRISMA_TABLE_NAMES.signatures);
  if (stoppedPartWay && (await prismaSpaceRowExists(driver))) return undefined;
  return { left, stoppedPartWay };
}

/** The release candidates' tables as messages name them, ``the table `_prisma_marker` `` or ``the tables `_prisma_marker` and `_prisma_ledger` ``. */
export function releaseCandidateTablesNamed(tables: readonly string[]): string {
  const quoted = tables.map((table) => `\`${table}\``);
  return quoted.length === 1
    ? `the table ${quoted[0]}`
    : `the tables ${quoted.slice(0, -1).join(', ')} and ${quoted.at(-1)}`;
}
