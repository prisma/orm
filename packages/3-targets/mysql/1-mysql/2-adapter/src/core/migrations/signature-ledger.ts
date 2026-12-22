import type { LedgerEntryRecord } from '@internal/contract/types';
import { parseSignatureRowSafely } from '@internal/errors/execution';
import {
  type ContractSignatureDestination,
  type DatabasePolicies,
  storedDatabasePolicies,
} from '@internal/framework-components/control';
import { ledgerOriginFromStored } from '@internal/migration-tools/ledger-origin';
import type { SqlControlDriverInstance } from '@internal/sql-contract/types';
import { decodeMysqlDatetime } from '@internal/target-mysql/codecs';
import { PRISMA_TABLE_NAMES } from '@internal/target-mysql/contract-free';
import { quoteIdentifier } from '@internal/target-mysql/sql-utils';
import { prismaTableExists } from '../prisma-tables-state';
import { parseJsonColumn } from '../signature-read';

type Driver = SqlControlDriverInstance<string>;

const SIGNATURES = quoteIdentifier(PRISMA_TABLE_NAMES.signatures);
const CONFIG = quoteIdentifier(PRISMA_TABLE_NAMES.config);
const LEDGER = quoteIdentifier(PRISMA_TABLE_NAMES.ledger);

/** The one key `prisma_config` admits, which its first migration's check constraint enforces. */
const CONFIG_ROW_ID = 1;

const LEDGER_COLUMNS =
  'space, migration_name, migration_hash, origin_core_hash, destination_core_hash, operations, created_at';

function operationCount(operations: unknown): number {
  const parsed = typeof operations === 'string' ? parseOperations(operations) : operations;
  return Array.isArray(parsed) ? parsed.length : 0;
}

function parseOperations(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

function text(row: Readonly<Record<string, unknown>>, column: string): string {
  const value = row[column];
  return typeof value === 'string' ? value : String(value);
}

/** The ledger's entries for `space`, or for every space, in the order they were applied, or none when `prisma_ledger` does not exist. */
export async function readLedgerEntries(
  driver: Driver,
  space: string | undefined,
): Promise<readonly LedgerEntryRecord[] | undefined> {
  if (!(await prismaTableExists(driver, PRISMA_TABLE_NAMES.ledger))) return undefined;
  const select = `SELECT ${LEDGER_COLUMNS} FROM ${LEDGER}`;
  const { rows } =
    space === undefined
      ? await driver.query(`${select} ORDER BY id`)
      : await driver.query(`${select} WHERE space = ? ORDER BY id`, [space]);
  return rows.map((row) => {
    const origin = row['origin_core_hash'];
    return {
      space: text(row, 'space'),
      migrationName: text(row, 'migration_name'),
      migrationHash: text(row, 'migration_hash'),
      from: ledgerOriginFromStored(typeof origin === 'string' ? origin : null),
      to: text(row, 'destination_core_hash'),
      appliedAt: decodeMysqlDatetime(text(row, 'created_at')),
      operationCount: operationCount(row['operations']),
    };
  });
}

/** The policies as `prisma_config` holds them, JSON text, or `undefined` when the table or its row does not exist. Text that is not JSON is returned as it is, which the framework reports as policies it cannot read, never as the defaults. */
export async function readStoredPolicies(driver: Driver): Promise<unknown> {
  const { rows } = await driver.query(`SELECT policies FROM ${CONFIG} WHERE id = ?`, [
    CONFIG_ROW_ID,
  ]);
  const [row] = rows;
  if (row === undefined) return undefined;
  const policies = row['policies'];
  if (typeof policies !== 'string') return policies;
  try {
    return JSON.parse(policies);
  } catch {
    return policies;
  }
}

/** Records the database's policies, in the form the framework stores them, as the one row of `prisma_config`. It is the only code outside the migrations of the `_prisma` contract space that writes the table. */
export async function recordPolicies(driver: Driver, policies: DatabasePolicies): Promise<void> {
  const stored = JSON.stringify(storedDatabasePolicies(policies));
  await driver.query(
    `INSERT INTO ${CONFIG} (id, policies) VALUES (?, ?) ON DUPLICATE KEY UPDATE policies = ?`,
    [CONFIG_ROW_ID, stored, stored],
  );
}

const SIGNATURE_INSERT = `INSERT INTO ${SIGNATURES} (space, core_hash, profile_hash, invariants, signed_at) VALUES (?, ?, ?, ?, CURRENT_TIMESTAMP(3))`;

function signatureInsertParams(
  space: string,
  destination: Pick<ContractSignatureDestination, 'storageHash' | 'profileHash' | 'invariants'>,
): readonly unknown[] {
  return [
    space,
    destination.storageHash,
    destination.profileHash,
    JSON.stringify(destination.invariants ?? []),
  ];
}

/** Inserts the signature row of `space`; fails when the space already has one. */
export async function insertSignatureRow(
  driver: Driver,
  space: string,
  destination: Pick<ContractSignatureDestination, 'storageHash' | 'profileHash' | 'invariants'>,
): Promise<void> {
  await driver.query(SIGNATURE_INSERT, signatureInsertParams(space, destination));
}

/** Writes the signature row of `space`, replacing the row the space already has, and records the destination's policies, when it records them, in `prisma_config`. The update binds its values again instead of naming a row alias, which MariaDB does not accept, or `VALUES()`, which MySQL deprecates. */
export async function upsertSignatureRow(
  driver: Driver,
  space: string,
  destination: ContractSignatureDestination,
): Promise<void> {
  await driver.query(
    `${SIGNATURE_INSERT} ON DUPLICATE KEY UPDATE core_hash = ?, profile_hash = ?, invariants = ?, signed_at = CURRENT_TIMESTAMP(3)`,
    [
      ...signatureInsertParams(space, destination),
      destination.storageHash,
      destination.profileHash,
      JSON.stringify(destination.invariants ?? []),
    ],
  );
  if (destination.databasePolicies !== undefined) {
    await recordPolicies(driver, destination.databasePolicies);
  }
}

function invariantsOf(text: unknown, space: string): readonly string[] {
  const parsed = parseSignatureRowSafely(text, (value) => parseJsonColumn('invariants', value), {
    space,
    signatureLocation: PRISMA_TABLE_NAMES.signatures,
  });
  return Array.isArray(parsed) ? parsed.filter((item) => typeof item === 'string') : [];
}

/**
 * Advances the signature row of `space` from `expectedFrom` to `destination`, and says whether it did. MySQL has no `RETURNING`, so the row is read and locked with `FOR UPDATE` first, inside the transaction the caller holds, and written only when it still holds `expectedFrom`. Supplied invariants are merged with the stored ones; supplied policies replace those `prisma_config` records.
 */
export async function compareAndSwapSignatureRow(
  driver: Driver,
  space: string,
  expectedFrom: string,
  destination: ContractSignatureDestination,
): Promise<boolean> {
  const { rows } = await driver.query(
    `SELECT core_hash, invariants FROM ${SIGNATURES} WHERE space = ? FOR UPDATE`,
    [space],
  );
  const [row] = rows;
  if (row === undefined || row['core_hash'] !== expectedFrom) return false;
  const invariants =
    destination.invariants === undefined
      ? undefined
      : [...new Set([...invariantsOf(row['invariants'], space), ...destination.invariants])].sort();
  await driver.query(
    `UPDATE ${SIGNATURES} SET core_hash = ?, profile_hash = ?, signed_at = CURRENT_TIMESTAMP(3)${invariants === undefined ? '' : ', invariants = ?'} WHERE space = ? AND core_hash = ?`,
    [
      destination.storageHash,
      destination.profileHash,
      ...(invariants === undefined ? [] : [JSON.stringify(invariants)]),
      space,
      expectedFrom,
    ],
  );
  if (destination.databasePolicies !== undefined) {
    await recordPolicies(driver, destination.databasePolicies);
  }
  return true;
}

/** Deletes the signature row of `space` while its storage hash is `storageHash`, and says whether it did. Run it in a transaction: the row is locked while it is checked. */
export async function deleteSignatureRow(
  driver: Driver,
  space: string,
  storageHash: string,
): Promise<boolean> {
  const { rows } = await driver.query(
    `SELECT core_hash FROM ${SIGNATURES} WHERE space = ? FOR UPDATE`,
    [space],
  );
  const [row] = rows;
  if (row === undefined || row['core_hash'] !== storageHash) return false;
  await driver.query(`DELETE FROM ${SIGNATURES} WHERE space = ? AND core_hash = ?`, [
    space,
    storageHash,
  ]);
  return true;
}

/** Appends a ledger entry for `space`. */
export async function insertLedgerRow(
  driver: Driver,
  space: string,
  entry: {
    readonly from: string;
    readonly to: string;
    readonly migrationName: string;
    readonly migrationHash: string;
    readonly operations: readonly unknown[];
  },
): Promise<void> {
  await driver.query(
    `INSERT INTO ${LEDGER} (space, migration_name, migration_hash, origin_core_hash, destination_core_hash, operations) VALUES (?, ?, ?, ?, ?, ?)`,
    [
      space,
      entry.migrationName,
      entry.migrationHash,
      entry.from,
      entry.to,
      JSON.stringify(entry.operations),
    ],
  );
}
