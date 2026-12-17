import { timestampNowRuntimeGenerator } from '@internal/family-mongo/runtime';
import type { RuntimeMutationDefaultGenerator } from '@internal/framework-components/runtime';
import { builtinGeneratorIds } from '@internal/ids';
import { generateId } from '@internal/ids/runtime';
import { assembleMongoCodecRegistry } from '@internal/mongo-codec';
import type {
  MongoExecutionStack,
  MongoRuntimeAdapterDescriptor,
  MongoRuntimeAdapterInstance,
} from '@internal/mongo-runtime';
import { mongoNowGenerators } from '@internal/target-mongo/runtime';
import { createMongoAdapter } from '../mongo-adapter';

const mongoRuntimeAdapterDescriptor: MongoRuntimeAdapterDescriptor<
  'mongo',
  MongoRuntimeAdapterInstance<'mongo'>
> = {
  kind: 'adapter',
  id: 'mongo',
  familyId: 'mongo',
  targetId: 'mongo',
  version: '0.0.1',
  mutationDefaultGenerators: () => [
    ...builtinGeneratorIds.map(
      (id): RuntimeMutationDefaultGenerator => ({
        id,
        generate: (params?: Record<string, unknown>) =>
          generateId(params ? { id, params } : { id }),
        stability: 'field',
      }),
    ),
    timestampNowRuntimeGenerator(),
    ...mongoNowGenerators.map(
      ({ id, generate }): RuntimeMutationDefaultGenerator => ({ id, generate, stability: 'query' }),
    ),
  ],
  create(stack: MongoExecutionStack<'mongo'>): MongoRuntimeAdapterInstance<'mongo'> {
    const adapter = createMongoAdapter(
      assembleMongoCodecRegistry([stack.target, stack.adapter, ...stack.extensions]),
    );
    return {
      familyId: 'mongo' as const,
      targetId: 'mongo' as const,
      lower: adapter.lower.bind(adapter),
      structuralLower: adapter.structuralLower.bind(adapter),
      resolveParams: adapter.resolveParams.bind(adapter),
    };
  },
};

export default mongoRuntimeAdapterDescriptor;
