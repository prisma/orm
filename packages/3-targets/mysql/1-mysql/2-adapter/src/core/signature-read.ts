import type { ContractSignatureRecord } from '@internal/contract/types';
import { withSignatureReadErrorHandling } from '@internal/errors/execution';
import { parseContractSignatureRow } from '@internal/family-sql/verify';
import type { ContractSignatureReadResult } from '@internal/sql-relational-core/ast';
import { decodeMysqlDatetime } from '@internal/target-mysql/codecs';
import { MARKER_TABLE_NAME } from '@internal/target-mysql/control-tables';
import { quoteIdentifier } from '@internal/target-mysql/sql-utils';
import { structuredError } from '@internal/utils/structured-error';

/** What reading the signature needs of a connection: one statement at a time, its rows returned whole. */
export interface ContractSignatureQuery {
  query<Row = Record<string, unknown>>(
    sql: string,
    params?: readonly unknown[],
  ): Promise<{ readonly rows: Row[] }>;
}

const SIGNATURE_COLUMNS =
  'space, core_hash, profile_hash, contract_json, canonical_version, updated_at, app_tag, meta, invariants';

/** Whether the connection's database has the table `name`. */
export async function tableExists(driver: ContractSignatureQuery, name: string): Promise<boolean> {
  const { rows } = await driver.query(
    'SELECT TABLE_NAME FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ?',
    [name],
  );
  return rows.length > 0;
}

export function parseJsonColumn(column: string, text: unknown): unknown {
  if (typeof text !== 'string') return text;
  try {
    return JSON.parse(text);
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw structuredError(
      'CONTRACT.SIGNATURE_ROW_CORRUPT',
      `Invalid contract signature row: ${column} is not valid JSON: ${detail}`,
      { meta: { detail }, cause: error },
    );
  }
}

/** A signature row as MySQL's text arrives, in the shape the family's signature parser reads. */
export function decodeMysqlSignatureRow(
  row: Readonly<Record<string, unknown>>,
): ContractSignatureRecord {
  const canonicalVersion = row['canonical_version'];
  const updatedAt = row['updated_at'];
  return parseContractSignatureRow({
    ...row,
    canonical_version:
      typeof canonicalVersion === 'string' ? Number(canonicalVersion) : canonicalVersion,
    updated_at: typeof updatedAt === 'string' ? decodeMysqlDatetime(updatedAt) : updatedAt,
    invariants: parseJsonColumn('invariants', row['invariants']),
  });
}

export async function readSignatureRows(
  driver: ContractSignatureQuery,
  space: string | undefined,
): Promise<readonly Readonly<Record<string, unknown>>[] | undefined> {
  if (!(await tableExists(driver, MARKER_TABLE_NAME))) return undefined;
  const select = `SELECT ${SIGNATURE_COLUMNS} FROM ${quoteIdentifier(MARKER_TABLE_NAME)}`;
  const { rows } =
    space === undefined
      ? await driver.query(select)
      : await driver.query(`${select} WHERE space = ?`, [space]);
  return rows;
}

/** The signature of `space`, or whether the signature table or the space's row is missing. */
export async function readSignatureResult(
  driver: ContractSignatureQuery,
  space: string,
): Promise<ContractSignatureReadResult> {
  return withSignatureReadErrorHandling(
    async () => {
      const rows = await readSignatureRows(driver, space);
      if (rows === undefined) return { kind: 'no-table' };
      const [row] = rows;
      return row === undefined
        ? { kind: 'absent' }
        : { kind: 'present', record: decodeMysqlSignatureRow(row) };
    },
    { space, signatureLocation: MARKER_TABLE_NAME },
  );
}
