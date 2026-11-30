import type { Contract } from '@internal/contract/types';
import {
  planOriginOf,
  type ResolvedMigrationStatement,
  type SchemaOwnership,
} from '@internal/framework-components/control';
import type { getTargetMigrations } from '../../utils/command-helpers';
import type { assertFrameworkComponentsCompatible } from '../../utils/framework-components';

export type TargetMigrationsApi = NonNullable<ReturnType<typeof getTargetMigrations>>;

export type OfflinePlanner = ReturnType<TargetMigrationsApi['createPlanner']>;

/**
 * The plan `migration plan` makes from one contract to another, with no database: the origin is the
 * schema `fromContract` describes, or an empty database when it is `null`. The snapshot step judges
 * this same plan, so what it decides matches what `migration plan` would show.
 */
export function planOffline(inputs: {
  readonly planner: OfflinePlanner;
  readonly migrations: TargetMigrationsApi;
  readonly frameworkComponents: ReturnType<typeof assertFrameworkComponentsCompatible>;
  readonly contract: Contract;
  readonly fromContract: Contract | null;
  readonly statements: readonly ResolvedMigrationStatement[];
  readonly spaceId: string;
  /**
   * The aggregate's ownership: a table the plan's contracts drop is a genuine drop, and a table
   * another space owns is never dropped.
   */
  readonly ownership: SchemaOwnership;
  readonly snapshotsImportPath: string;
}): ReturnType<OfflinePlanner['plan']> {
  return inputs.planner.plan({
    contract: inputs.contract,
    schema: inputs.migrations.contractToSchema(inputs.fromContract, inputs.frameworkComponents),
    policy: { allowedOperationClasses: ['additive', 'widening', 'destructive', 'data'] },
    fromContract: inputs.fromContract,
    origin: planOriginOf(inputs.fromContract),
    statements: inputs.statements,
    frameworkComponents: inputs.frameworkComponents,
    spaceId: inputs.spaceId,
    ownership: inputs.ownership,
    snapshotsImportPath: inputs.snapshotsImportPath,
  });
}
