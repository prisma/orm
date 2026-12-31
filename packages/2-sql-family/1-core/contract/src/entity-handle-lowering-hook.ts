/**
 * SQL-family extension to the pack authoring contributions: a pack whose
 * `entityTypes` registers entity kinds may implement a batch lowering hook
 * that turns author-declared pack-entity handles (the generic `entities`
 * list on the TS contract input) into `entries` rows.
 *
 * The generic contract build (`contract-ts`) owns the kind-agnostic walk: it
 * groups handles by the pack that registered each `entityKind`, resolves
 * each handle's declared model refs to storage table coordinates using the
 * same model→table maps the relation lowering uses, and calls the owning
 * pack's hook once with all of its claimed handles — batch, so the hook's
 * diagnostics can see sibling handles. Neither the walk nor these types name
 * any specific entity kind.
 *
 * SQL-family concept — the resolved-ref shape is a table coordinate, so the
 * hook lives here beside {@link ../value-set-derivation-hook} instead of on
 * the framework contributions type.
 */

/**
 * An authored pack-entity handle: branded by the `entityKind` its owning
 * pack registered, optionally declaring model refs under `refs` (actual
 * model-handle objects, resolved by the generic walk before lowering).
 */
export interface PackEntityHandle {
  readonly entityKind: string;
  readonly refs?: Readonly<Record<string, unknown>>;
}

/**
 * A declared model ref after the generic walk resolved it: a storage table
 * coordinate for a model of this contract, the coordinate plus `spaceId` for
 * a cross-space (extensionModel) handle, or `unresolved` when the handle
 * does not correspond to any model in the contract. `modelName` is carried
 * for diagnostics where the handle declares one.
 */
export type ResolvedEntityHandleRef =
  | {
      readonly kind: 'resolved';
      readonly namespaceId: string;
      readonly tableName: string;
      readonly modelName?: string;
    }
  | {
      readonly kind: 'cross-space';
      readonly spaceId: string;
      readonly namespaceId: string;
      readonly tableName: string;
      readonly modelName?: string;
    }
  | {
      readonly kind: 'unresolved';
      readonly modelName?: string;
    };

/** One claimed handle paired with its resolved declared refs. */
export interface ResolvedPackEntityHandle {
  readonly handle: PackEntityHandle;
  readonly refs: Readonly<Record<string, ResolvedEntityHandleRef>>;
}

export interface EntityHandleLoweringInput {
  /** Every handle in the `entities` list whose `entityKind` this pack registered, in authored order. */
  readonly handles: readonly ResolvedPackEntityHandle[];
  readonly defaultNamespaceId: string;
}

/** One lowered entity row: filed into `storage.namespaces[namespaceId].entries[entityKind][key]`. */
export interface LoweredPackEntity {
  readonly namespaceId: string;
  readonly entityKind: string;
  readonly key: string;
  readonly entity: unknown;
}

export interface SqlEntityHandleLoweringContribution {
  /**
   * Method syntax keeps the declaration bivariant, so a pack's concretely
   * typed implementation stays structurally compatible (the same convention
   * as `SqlValueSetDerivingEntityTypeOutput.deriveValueSet`).
   */
  lowerEntityHandles(input: EntityHandleLoweringInput): readonly LoweredPackEntity[];
}

/** Structural check for {@link SqlEntityHandleLoweringContribution}: no casts. */
export function providesEntityHandleLowering(
  authoring: unknown,
): authoring is SqlEntityHandleLoweringContribution {
  if (typeof authoring !== 'object' || authoring === null || !('lowerEntityHandles' in authoring)) {
    return false;
  }
  const { lowerEntityHandles } = authoring;
  return typeof lowerEntityHandles === 'function';
}

export type ResolvedPslModelRefs = Readonly<
  Record<string, { readonly namespaceId: string; readonly tableName: string }>
>;

export interface SqlPslEntityPlacementOutput {
  pslPlacement(entity: unknown): Pick<LoweredPackEntity, 'namespaceId'>;
}

export function providesPslEntityPlacement(output: unknown): output is SqlPslEntityPlacementOutput {
  if (typeof output !== 'object' || output === null || !('pslPlacement' in output)) {
    return false;
  }
  const { pslPlacement } = output;
  return typeof pslPlacement === 'function';
}

/**
 * An entity-type output whose entities are unique by name across the whole contract, not per namespace: the PSL interpreter refuses one name declared in two namespaces. An extension pack declares such entities in the unbound namespace, and only one contract space may declare each.
 */
export interface SqlNameUniqueAcrossNamespacesOutput {
  readonly nameUniqueAcrossNamespaces: true;
}

/**
 * An entity-type output whose entities belong to the table of a model: the model a model attribute is declared on, or a model a block names. The PSL interpreter refuses such an entity for a single-table variant, because the variant shares its table with its base and the other variants, so the entity would apply to their rows too. Set this on every entity stored under the name of a model's table: a single-table variant and its base have the same table name, so the entity of one would silently replace the entity of the other. An entity that only records which model it is about leaves this out.
 */
export interface SqlModelTableEntityOutput {
  readonly onModelTable: true;
}

export function belongsToModelTable(output: unknown): output is SqlModelTableEntityOutput {
  return (
    typeof output === 'object' &&
    output !== null &&
    'onModelTable' in output &&
    output.onModelTable === true
  );
}

export function requiresNameUniqueAcrossNamespaces(
  output: unknown,
): output is SqlNameUniqueAcrossNamespacesOutput {
  return (
    typeof output === 'object' &&
    output !== null &&
    'nameUniqueAcrossNamespaces' in output &&
    output.nameUniqueAcrossNamespaces === true
  );
}
