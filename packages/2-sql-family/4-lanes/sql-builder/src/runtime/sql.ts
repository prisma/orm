import type { Contract } from '@internal/contract/types';
import {
  type CodecDescriptor,
  resolveCodecDescriptorOrThrow,
} from '@internal/framework-components/codec';
import { modelSourceNamed } from '@internal/sql-contract/family-wiring';
import type { SqlStorage } from '@internal/sql-contract/types';
import type { ExecutionContext } from '@internal/sql-relational-core/execution-context';
import type { RawCodecInferer } from '@internal/sql-relational-core/expression';
import { booleanCodecIdOf } from '@internal/sql-relational-core/functions';
import { blindCast } from '@internal/utils/casts';
import type { Db, TableProxyContract } from '../types/db';
import type { BuilderContext } from './builder-base';
import { TableProxyImpl } from './table-proxy-impl';
import { ViewProxyImpl } from './view-proxy-impl';

export interface SqlOptions<C extends Contract<SqlStorage> & TableProxyContract> {
  readonly context: ExecutionContext<C>;
  readonly rawCodecInferer: RawCodecInferer;
}

function descriptorMaterializesWithoutTypeParams(descriptor: CodecDescriptor<unknown>): boolean {
  const schema = descriptor.paramsSchema;
  if (schema === undefined) return true;
  const result = schema['~standard'].validate({});
  return !(result instanceof Promise) && result.issues === undefined;
}

export function sql<C extends Contract<SqlStorage> & TableProxyContract>(
  options: SqlOptions<C>,
): Db<C> {
  const { context, rawCodecInferer } = options;
  const ctx: BuilderContext = {
    capabilities: context.contract.requiredCapabilities,
    queryOperationTypes: context.queryOperations,
    target: context.contract.target ?? 'unknown',
    storageHash: context.contract.storage.storageHash ?? 'unknown',
    storage: context.contract.storage,
    applyMutationDefaults: (options) => context.applyMutationDefaults(options),
    rawCodecInferer,
    aggregates: context.aggregateDescriptors,
    projectionCodecOf: (codecId) => {
      const descriptor = resolveCodecDescriptorOrThrow(
        (id) => context.codecDescriptors.descriptorFor(id),
        { codecId },
        'RUNTIME.CODEC_DESCRIPTOR_MISSING',
      );
      return descriptorMaterializesWithoutTypeParams(descriptor) ? { codecId } : undefined;
    },
    booleanCodecId: booleanCodecIdOf(context),
  };

  const { storage } = context.contract;

  return new Proxy(
    blindCast<Db<C>, 'the handler answers every property; the target is an empty carrier'>({}),
    {
      get(_target, prop: string | symbol) {
        if (typeof prop !== 'string') {
          return undefined;
        }
        if (!Object.hasOwn(storage.namespaces, prop)) {
          return undefined;
        }
        const namespaceId = prop;
        return new Proxy(
          {},
          {
            get(_facetTarget, name: string | symbol) {
              if (typeof name !== 'string') {
                return undefined;
              }
              const source = modelSourceNamed(storage, namespaceId, name);
              // `namespaceId` is a dynamic Proxy key with no static literal here, so the
              // proxy's `NsId` type param lands on its `string` default at this boundary.
              // The proxy still forwards `NsId` through its `as()`/join chain.
              switch (source?.entityKind) {
                case 'table':
                  return new TableProxyImpl(name, source.table, name, ctx, namespaceId);
                case 'view':
                  return new ViewProxyImpl(name, source.view, name, ctx, namespaceId);
                default:
                  return undefined;
              }
            },
          },
        );
      },
    },
  );
}
