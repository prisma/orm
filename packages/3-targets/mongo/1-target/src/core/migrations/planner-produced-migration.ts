import type {
  MigrationPlanWithAuthoringSurface,
  OpFactoryCall,
} from '@internal/framework-components/control';
import { Migration, type MigrationMeta } from '@internal/migration-tools/migration';
import type { AnyMongoMigrationOperation } from '@internal/mongo-query-ast/control';
import { renderOps } from './render-ops';
import { renderCallsToTypeScript } from './render-typescript';

/**
 * Planner-produced Mongo migration, returned by `MongoMigrationPlanner.plan(...)`
 * and `MongoMigrationPlanner.emptyMigration(...)`.
 *
 * Unlike user-authored migrations (which extend `MongoMigration` from
 * `@internal/family-mongo`), this class lives inside the target and holds
 * the richer authoring IR (`OpFactoryCall[]`) needed to render itself back to
 * TypeScript source. It implements `MigrationPlanWithAuthoringSurface` so
 * that the CLI can uniformly ask any planner result to serialize itself to a
 * `migration.ts`.
 *
 * It extends the framework `Migration` base directly and declares its own
 * `targetId` rather than inheriting `MongoMigration`, whose added value is
 * the lazily-built contract views a planner result never reads.
 */
export class PlannerProducedMongoMigration
  extends Migration<AnyMongoMigrationOperation>
  implements MigrationPlanWithAuthoringSurface
{
  readonly targetId = 'mongo' as const;

  constructor(
    private readonly calls: readonly OpFactoryCall[],
    private readonly meta: MigrationMeta,
    private readonly snapshotsImportPath: string,
  ) {
    super();
  }

  override get operations(): readonly (
    | AnyMongoMigrationOperation
    | Promise<AnyMongoMigrationOperation>
  )[] {
    return renderOps(this.calls);
  }

  override describe(): MigrationMeta {
    return this.meta;
  }

  renderTypeScript(migrationModule: string): string {
    return renderCallsToTypeScript(this.calls, {
      from: this.meta.from,
      to: this.meta.to,
      snapshotsImportPath: this.snapshotsImportPath,
      migrationModule,
    });
  }
}

/** A plan made without the contract the database is at, so that no `--backfill` can be planned in its place. */
export class PlanWithoutOriginContract extends PlannerProducedMongoMigration {}
