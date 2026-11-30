import { errorDatabasePoliciesCorrupt } from '@internal/errors/execution';
import {
  compareDatabasePolicies,
  type DatabasePolicies,
  databasePoliciesMovedFailure,
  type MigrationRunnerFailure,
} from '@internal/framework-components/control';
import type { SqlControlDriverInstance } from '@internal/sql-contract/types';
import { notOk, okVoid, type Result } from '@internal/utils/result';
import type { SqlControlFamilyInstance } from '../control-instance';

/**
 * Compares the policies a caller checked with those the database's config records. A runner calls it
 * before its first space, under its lock or inside its transaction: a change fails the run as
 * `MIGRATION.SIGNATURE_CAS_FAILURE`, and policies that cannot be read throw `CONTRACT.DATABASE_POLICIES_CORRUPT`.
 */
export async function checkDatabasePoliciesHeld(
  family: SqlControlFamilyInstance,
  driver: SqlControlDriverInstance<string>,
  checked: DatabasePolicies,
): Promise<Result<void, MigrationRunnerFailure>> {
  const comparison = compareDatabasePolicies(await family.readDatabaseConfig({ driver }), checked);
  switch (comparison.kind) {
    case 'held':
      return okVoid();
    case 'moved':
      return notOk(databasePoliciesMovedFailure(checked, comparison.found));
    case 'unreadable':
      throw errorDatabasePoliciesCorrupt({
        why: comparison.why,
        databaseConfigLocation: family.databaseConfigLocation,
      });
  }
}
