import { isPrismaContractSpace } from '@internal/framework-components/control';
import type { SqlStorage } from '@internal/sql-contract/types';
import { structuredError } from '@internal/utils/structured-error';
import { APP_UPGRADE_GUIDES_URL } from '@internal/utils/upgrade-guides';
import type { SameName } from './model-storage';
import type {
  SqlMigrationRunnerExecuteOptions,
  SqlPlannerConflict,
  SqlPlannerConflictLocation,
} from './types';

/** A name in a contract that is reserved for Prisma's own tables, with what the refusal says about it. */
export interface ReservedNameUse {
  readonly summary: string;
  readonly why: string;
  readonly location: SqlPlannerConflictLocation;
  readonly meta: Readonly<Record<string, string>>;
}

/** The contract a plan starts from: `null` when it starts from none, `undefined` when that is not known, as in the runner. Either way, the refusal cannot say whether a database holds the project's rows in a reserved table. */
export type ReservedNamesFrom = { readonly storage: SqlStorage } | null | undefined;

/** The names a SQL target keeps Prisma's own tables under, now or in the release candidates of Prisma 8, which a contract space other than `_prisma` may not take. */
export interface PrismaReservedNames {
  readonly usesIn: (storage: SqlStorage, from: ReservedNamesFrom) => readonly ReservedNameUse[];
}

/** Each reserved name the contract of `spaceId` takes. Only the `_prisma` space's contract may declare them, so Prisma's tables are never mixed with a project's own. */
export function reservedNameUses(
  spaceId: string,
  storage: SqlStorage,
  from: ReservedNamesFrom,
  reserved: PrismaReservedNames,
): readonly ReservedNameUse[] {
  return isPrismaContractSpace(spaceId) ? [] : reserved.usesIn(storage, from);
}

/** The planner's refusal of a contract that takes a reserved name, one conflict for each. */
export function reservedNameConflicts(
  spaceId: string,
  storage: SqlStorage,
  from: ReservedNamesFrom,
  reserved: PrismaReservedNames,
): readonly SqlPlannerConflict[] {
  return reservedNameUses(spaceId, storage, from, reserved).map(
    ({ summary, why, location }): SqlPlannerConflict => ({
      kind: 'unsupportedOperation',
      summary,
      why,
      location,
    }),
  );
}

/** Refuses, before any space runs, a space other than `_prisma` whose destination contract takes a reserved name; the planner refuses such a contract too, so this stops only migrations planned before that, or written by hand. */
export function ensureNoSpaceDeclaresReservedName<TTargetDetails>(
  perSpaceOptions: ReadonlyArray<SqlMigrationRunnerExecuteOptions<TTargetDetails>>,
  reserved: PrismaReservedNames,
): void {
  for (const spaceOptions of perSpaceOptions) {
    const space = spaceOptions.space ?? spaceOptions.plan.spaceId;
    const [use] = reservedNameUses(
      space,
      spaceOptions.destinationContract.storage,
      undefined,
      reserved,
    );
    if (use === undefined) continue;
    throw structuredError('MIGRATION.CONTRACT_SPACE_VIOLATION', use.summary, {
      why: use.why,
      meta: { space, ...use.meta },
    });
  }
}

/** A target that keeps Prisma's own records in tables of the project's schema. */
export interface ReservedTables {
  readonly prismaTables: readonly string[];
  readonly releaseCandidateTables: readonly string[];
  /** Whether the database takes two table names for the same table. */
  readonly sameName: SameName;
  /** The statement that renames table `name` by hand, ending where the new name goes. */
  readonly renameStatement: (name: string) => string;
  /** Whether the refusal says that the names are reserved in any letter case. */
  readonly saysAnyLetterCase: boolean;
}

/** The reserved names of a target that keeps Prisma's own records in tables. */
export function prismaReservedTables(tables: ReservedTables): PrismaReservedNames {
  const reservedNames = [...tables.prismaTables, ...tables.releaseCandidateTables];
  const tablesOf = (storage: SqlStorage): readonly string[] =>
    Object.values(storage.namespaces)
      .flatMap((namespace) => Object.keys(namespace.entries.table ?? {}))
      .filter((table) => reservedNames.some((reserved) => tables.sameName(table, reserved)));
  return {
    usesIn: (storage, from) =>
      tablesOf(storage).map((table) => ({
        summary: `Table "${table}" of this contract takes a name reserved for Prisma's own tables.`,
        why: reservedTableWhy(
          tables,
          table,
          from == null
            ? undefined
            : tablesOf(from.storage).some((mapped) => tables.sameName(mapped, table)),
        ),
        location: { entityKind: 'table', entityName: table },
        meta: { table },
      })),
  };
}

/**
 * Why a contract may not map a model to the table `name`, and what to do instead. `mappedBefore` says whether the contract the plan starts from already maps a model to it, so a database may hold the project's rows there; `undefined` when that is not known.
 */
function reservedTableWhy(
  tables: ReservedTables,
  name: string,
  mappedBefore: boolean | undefined,
): string {
  const letterCase = tables.saysAnyLetterCase ? ', in any letter case' : '';
  const reserved = `Prisma keeps its own records in the tables ${tables.prismaTables.join(', ')}, and the release candidates of Prisma 8 kept them in ${tables.releaseCandidateTables.join(' and ')}. A project's own table never takes one of these names${letterCase}, so that Prisma's tables are never mixed with it. This command has changed none of the project's tables.`;
  const throughMigration = `rename it through a migration planned and applied with the Prisma release the project used before, as the upgrade instructions at ${APP_UPGRADE_GUIDES_URL} say, and not by hand, which would leave the contract signature at a table that no longer exists; a database that records no contract signature for the contract space whose model maps to it may have it renamed by hand`;
  const byHand = `rename it by hand first, with ${tables.renameStatement(name)}`;
  const remap =
    'map the model to another table name in the contract, emit the contract, and run the command again';
  if (mappedBefore === true) {
    return `${reserved} The contract the plan starts from already maps a model to table "${name}", so a database may hold the project's rows there: ${throughMigration}.`;
  }
  if (mappedBefore === false) {
    return `${reserved} The contract the plan starts from maps no model to table "${name}", so ${remap}. If a database has a table "${name}" that the application created itself, ${byHand}.`;
  }
  return `${reserved} If the contract a database is at maps a model to table "${name}", ${throughMigration}. Otherwise, ${remap}; if a database has a table "${name}" that the application created itself, ${byHand}.`;
}
