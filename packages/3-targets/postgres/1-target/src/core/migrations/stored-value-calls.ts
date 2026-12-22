import type { Contract } from '@internal/contract/types';
import type {
  RowsHoldingValueMark,
  StoredKeyFill,
  StoredKeyRewrite,
  StoredValueCallClasses,
  StoredValueCodec,
  StoredValueRewrite,
  VariantColumnClear,
  VariantRowRewrite,
  VariantStorageMove,
} from '@internal/family-sql/control';
import type { CodecLookupWithDescriptors } from '@internal/framework-components/codec';
import {
  enumValueCoordinateJson,
  type OpFactoryCall,
} from '@internal/framework-components/control';
import type { SqlStorage } from '@internal/sql-contract/types';
import {
  ClearVariantColumnCall,
  DeleteRowsCall,
  FillStoredKeyCall,
  type PostgresOpFactoryCall,
  RawSqlCall,
  RemoveStoredKeyCall,
  RemoveStoredValueCall,
  RenameStoredKeyCall,
  ReplaceStoredValueCall,
} from './op-factory-call';
import { requireNoVariantRows } from './operations/variant-fills';
import type { CallMigrationStrategy } from './planner-strategies';
import { emissionSchemaForNamespace } from './resolve-ddl-schema';

/** The calls that carry out a plan's stored value rewrites, each with the rewrite it carries out. */
export function postgresStoredValueCalls(
  rewrites: readonly StoredValueRewrite[],
  contract: Contract<SqlStorage>,
  codecs: Pick<CodecLookupWithDescriptors, 'descriptorFor'>,
): ReadonlyMap<PostgresOpFactoryCall, StoredValueRewrite> {
  return new Map(
    rewrites.map((rewrite): readonly [PostgresOpFactoryCall, StoredValueRewrite] => {
      const schemaName = emissionSchemaForNamespace(contract, rewrite.namespaceId);
      const codec: StoredValueCodec | undefined =
        rewrite.codecRef === undefined ? undefined : { codecRef: rewrite.codecRef, codecs };
      const { member } = rewrite;
      const call =
        rewrite.to === undefined
          ? new RemoveStoredValueCall(
              schemaName,
              rewrite.table,
              rewrite.column,
              rewrite.from,
              rewrite.many,
              codec,
              enumValueCoordinateJson(rewrite.enumValue),
              member?.path,
              member?.nullable === true ? true : undefined,
            )
          : new ReplaceStoredValueCall(
              schemaName,
              rewrite.table,
              rewrite.column,
              rewrite.from,
              rewrite.to,
              rewrite.many,
              codec,
              member?.path,
            );
      return [call, rewrite];
    }),
  );
}

/** The calls that carry out a plan's key rewrites of value object fields, each with the rewrite it carries out. */
export function postgresStoredKeyCalls(
  rewrites: readonly StoredKeyRewrite[],
  contract: Contract<SqlStorage>,
): ReadonlyMap<PostgresOpFactoryCall, StoredKeyRewrite> {
  return new Map(
    rewrites.map((rewrite): readonly [PostgresOpFactoryCall, StoredKeyRewrite] => {
      const schemaName = emissionSchemaForNamespace(contract, rewrite.namespaceId);
      const call =
        rewrite.to === undefined
          ? new RemoveStoredKeyCall(schemaName, rewrite.table, rewrite.column, rewrite.path)
          : new RenameStoredKeyCall(
              schemaName,
              rewrite.table,
              rewrite.column,
              rewrite.path,
              rewrite.to,
            );
      return [call, rewrite];
    }),
  );
}

/** The calls that carry out a plan's fills of value object fields, each with the fill it carries out. */
export function postgresStoredKeyFillCalls(
  fills: readonly StoredKeyFill[],
  contract: Contract<SqlStorage>,
): ReadonlyMap<FillStoredKeyCall, StoredKeyFill> {
  return new Map(
    fills.map((fill) => [
      new FillStoredKeyCall(
        emissionSchemaForNamespace(contract, fill.namespaceId),
        fill.table,
        fill.column,
        fill.path,
        fill.value,
        { text: fill.field, check: undefined },
      ),
      fill,
    ]),
  );
}

/** The calls that carry out a plan's row rewrites of variants, each with the rewrite it carries out. */
export function postgresVariantRowCalls(
  rewrites: readonly VariantRowRewrite[],
  contract: Contract<SqlStorage>,
  codecs: Pick<CodecLookupWithDescriptors, 'descriptorFor'>,
): ReadonlyMap<PostgresOpFactoryCall, VariantRowRewrite> {
  return new Map(
    rewrites.map((rewrite): readonly [PostgresOpFactoryCall, VariantRowRewrite] => {
      const schemaName = emissionSchemaForNamespace(contract, rewrite.namespaceId);
      const codec: StoredValueCodec = { codecRef: rewrite.codecRef, codecs };
      const call =
        rewrite.to === undefined
          ? new DeleteRowsCall(schemaName, rewrite.table, rewrite.column, rewrite.from, codec)
          : new ReplaceStoredValueCall(
              schemaName,
              rewrite.table,
              rewrite.column,
              rewrite.from,
              rewrite.to,
              false,
              codec,
            );
      return [call, rewrite];
    }),
  );
}

/** Puts the stored value calls among the calls the diff plans, which order them. */
export function storedValueCallsStrategy(
  calls: readonly PostgresOpFactoryCall[],
): CallMigrationStrategy {
  return (issues) => (calls.length === 0 ? { kind: 'no_match' } : { kind: 'match', issues, calls });
}

/** How the family's stored value code tells Postgres removals apart and builds replacements. */
export const postgresStoredValueCallClasses: StoredValueCallClasses<RemoveStoredValueCall> = {
  isRemoval: (call): call is RemoveStoredValueCall => call instanceof RemoveStoredValueCall,
  replacementOf: (removal, { from, to }) =>
    new ReplaceStoredValueCall(
      removal.schemaName,
      removal.tableName,
      removal.columnName,
      from,
      to,
      removal.many,
      removal.codec,
      removal.path?.text,
    ),
};

const RENDER_ONLY_CODECS: Pick<CodecLookupWithDescriptors, 'descriptorFor'> = {
  descriptorFor: () => undefined,
};

/** The removal a failed check's mark describes, in the schema its operation names, as `migration.ts` writes it. */
export function postgresMarkedRemoval(
  schema: string,
  mark: RowsHoldingValueMark,
): RemoveStoredValueCall {
  const codec =
    mark.codecRef === undefined
      ? undefined
      : { codecRef: mark.codecRef, codecs: RENDER_ONLY_CODECS };
  return new RemoveStoredValueCall(
    schema,
    mark.table,
    mark.column,
    mark.value,
    false,
    codec,
    mark.enumValue,
    mark.path,
  );
}

/**
 * For the variants that move between their base's table and a table of their own, the checks a plan starts with, each that the variant has no rows; and for the variant fields whose shared column the plan clears, the clears, each with the field and how to keep its values. Both name tables as the origin contract does: the checks run before anything else, and the clears name a table and column the plan neither renames nor drops. The clears run after the structural calls, which drop or rewrite a derived required check that would refuse them.
 */
export function postgresVariantStartCalls(
  moves: readonly VariantStorageMove[],
  clears: readonly VariantColumnClear[],
  fromContract: Contract<SqlStorage>,
): {
  readonly checks: readonly PostgresOpFactoryCall[];
  readonly clears: readonly PostgresOpFactoryCall[];
  readonly clearedFields: ReadonlyMap<OpFactoryCall, VariantColumnClear>;
} {
  const schemaOf = (namespaceId: string) => emissionSchemaForNamespace(fromContract, namespaceId);
  const checks = moves.map(
    (move) => new RawSqlCall(requireNoVariantRows(schemaOf(move.namespaceId), move)),
  );
  const cleared = clears.map(
    (clear) =>
      [
        new ClearVariantColumnCall(
          schemaOf(clear.namespaceId),
          clear.table,
          clear.column,
          clear.rows,
        ),
        clear,
      ] as const,
  );
  return {
    checks,
    clears: cleared.map(([call]) => call),
    clearedFields: new Map(cleared),
  };
}
