import type {
  AggregateCodecTraits,
  AggregateDescriptor,
} from '@internal/framework-components/components';
import {
  isAggregateDescriptor,
  settleAggregateOverloads,
} from '@internal/framework-components/components';
import { structuredError } from '@internal/utils/structured-error';
import {
  createSqlOperationRegistry,
  type SqlOperationDescriptors,
  type SqlQueryOperations,
} from './index';

/** What settling reads of a target, adapter or extension descriptor, on either plane. */
export interface SqlStackComponent {
  readonly id: string;
  readonly queryOperations?: () => SqlOperationDescriptors;
  readonly types?: { readonly aggregateDescriptors?: ReadonlyArray<AggregateDescriptor> };
}

export interface SqlStackComponents {
  readonly target: SqlStackComponent;
  readonly adapter: SqlStackComponent;
  readonly extensions: readonly SqlStackComponent[];
}

const RENAME_ADVICE =
  'Compose only one of these packages, or rename the operation in one of them; an extension avoids this by giving its operations a prefix of its own.';

/**
 * Settles a SQL stack's query operations against its codecs and refuses the operations and aggregate operations that clash, so `contract emit` refuses exactly what the client refuses when it starts, since both call this. The name refusals are `createSqlOperationRegistry`'s; this adds the refusals between query and aggregate operations.
 *
 * The target and its adapter count as one package, under the target's id. Beyond what the registry refuses, an extension's aggregate operation is refused beside any query operation of its name, since both are `fns.<name>` where a query aggregates, and overloads of one aggregate operation from two packages that reach one codec are refused. It runs before the aggregate registry is built, so a clash between packages is reported naming both, and it skips a malformed aggregate descriptor, which that registry refuses.
 */
export function settleSqlQueryOperations(
  { target, adapter, extensions }: SqlStackComponents,
  codecs: Iterable<AggregateCodecTraits>,
): SqlQueryOperations {
  const codecList = [...codecs];
  const packages = [
    { component: target, packId: target.id },
    { component: adapter, packId: target.id },
    ...extensions.map((component) => ({ component, packId: component.id })),
  ];

  const registry = createSqlOperationRegistry();
  const operationPackIds = new Map<string, string>();
  for (const { component, packId } of packages) {
    for (const [name, operation] of Object.entries(component.queryOperations?.() ?? {})) {
      registry.register(name, operation, packId);
      if (!operationPackIds.has(name)) operationPackIds.set(name, packId);
    }
  }
  const settled = registry.settle(codecList, target.id);

  for (const extension of extensions) {
    for (const descriptor of extension.types?.aggregateDescriptors ?? []) {
      if (!isAggregateDescriptor(descriptor)) continue;
      const { operation } = descriptor;
      const operationPackId = operationPackIds.get(operation);
      if (operationPackId === undefined) continue;
      throw structuredError(
        'CONTRACT.PACK_CONTRIBUTION_INVALID',
        operationPackId === extension.id
          ? `Package "${extension.id}" provides both an aggregate operation and a query operation named "${operation}", which share fns.${operation} where a query aggregates. Rename one of them; a prefix of the extension's own avoids clashes with other packages too.`
          : `Package "${extension.id}" provides the aggregate operation "${operation}" and package "${operationPackId}" the query operation "${operation}", which share fns.${operation} where a query aggregates. ${RENAME_ADVICE}`,
        { meta: { operation, packIds: [...new Set([extension.id, operationPackId])] } },
      );
    }
  }

  refuseAggregateOverloadsFromTwoPackages(packages, codecList);

  return settled;
}

/** The codecs each aggregate operation of one package reaches: those its exact and trait overloads settle to, every codec when it has an input-agnostic overload, and those two of its trait overloads both claim. */
function codecsReachedByOperation(
  descriptors: readonly AggregateDescriptor[],
  codecs: readonly AggregateCodecTraits[],
): ReadonlyMap<string, ReadonlySet<string>> {
  const settled = settleAggregateOverloads(descriptors, codecs);
  const reached = new Map<string, Set<string>>();
  for (const [operation, overloads] of settled.operations) {
    reached.set(
      operation,
      new Set(
        overloads.anyInput === undefined
          ? overloads.byCodecId.keys()
          : codecs.map(({ codecId }) => codecId),
      ),
    );
  }
  for (const { operation, codecId } of settled.ambiguities) {
    reached.get(operation)?.add(codecId);
  }
  return reached;
}

/** Refuses overloads of one aggregate operation from two packages that reach one codec. Within one package the order of specificity decides; across packages a later exact overload would otherwise silently take a codec from another package's overload. */
function refuseAggregateOverloadsFromTwoPackages(
  packages: readonly { readonly component: SqlStackComponent; readonly packId: string }[],
  codecs: readonly AggregateCodecTraits[],
): void {
  const byPackage = new Map<string, AggregateDescriptor[]>();
  for (const { component, packId } of packages) {
    const valid = (component.types?.aggregateDescriptors ?? []).filter(isAggregateDescriptor);
    byPackage.set(packId, [...(byPackage.get(packId) ?? []), ...valid]);
  }
  const owners = new Map<string, string>();
  for (const [packId, descriptors] of byPackage) {
    for (const [operation, codecIds] of codecsReachedByOperation(descriptors, codecs)) {
      for (const codecId of codecIds) {
        const key = `${operation}\u0000${codecId}`;
        const owner = owners.get(key);
        if (owner !== undefined && owner !== packId) {
          throw structuredError(
            'CONTRACT.PACK_CONTRIBUTION_INVALID',
            `Packages "${owner}" and "${packId}" both provide the aggregate operation "${operation}" for codec "${codecId}". A codec can have an operation's overloads from only one package. ${RENAME_ADVICE}`,
            { meta: { operation, codecId, packIds: [owner, packId] } },
          );
        }
        owners.set(key, packId);
      }
    }
  }
}
