import type {
  AggregateCodecTraits,
  AggregateDescriptor,
} from '@internal/framework-components/components';
import { settleAggregateOverloads } from '@internal/framework-components/components';
import {
  createSqlOperationRegistry,
  type SqlOperationDescriptors,
  type SqlQueryOperations,
} from '@internal/sql-operations';
import { structuredError } from '@internal/utils/structured-error';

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
 * Settles the query operations of a SQL stack against its codecs and applies every refusal of ADR 342 to them, so `contract emit` refuses exactly what the client refuses when it starts: both call this.
 *
 * The target and its adapter count as one package, under the target's id. Beyond what the registry refuses, an extension's aggregate operation is refused beside any query operation of its name, since both are `fns.<name>` where a query aggregates, and overloads of one aggregate operation from two packages that reach one codec are refused.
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
    for (const { operation } of extension.types?.aggregateDescriptors ?? []) {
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

  const aggregatePackIds = new Map<AggregateDescriptor, string>();
  for (const { component, packId } of packages) {
    for (const descriptor of component.types?.aggregateDescriptors ?? []) {
      aggregatePackIds.set(descriptor, packId);
    }
  }
  const [clash] = settleAggregateOverloads(
    [...aggregatePackIds.keys()],
    codecList,
    (descriptor) => aggregatePackIds.get(descriptor) ?? target.id,
  ).clashes;
  if (clash !== undefined) {
    const [first, second] = clash.contributedBy;
    throw structuredError(
      'CONTRACT.PACK_CONTRIBUTION_INVALID',
      `Packages "${first}" and "${second}" both provide the aggregate operation "${clash.operation}" for codec "${clash.codecId}". A codec can have an operation's overloads from only one package. ${RENAME_ADVICE}`,
      { meta: { operation: clash.operation, codecId: clash.codecId, packIds: [first, second] } },
    );
  }

  return settled;
}
