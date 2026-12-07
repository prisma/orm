import { test } from 'vitest';
import { mysqlTargetDescriptorMetaRuntime } from '../src/core/descriptor-meta-runtime';
import { createMysqlRuntimeTargetDescriptor } from '../src/core/runtime/runtime-target';

test('the factory supplies the query operations, so its options do not take them', () => {
  createMysqlRuntimeTargetDescriptor({
    descriptorMeta: {
      ...mysqlTargetDescriptorMetaRuntime,
      // @ts-expect-error the factory sets queryOperations, which would drop this one
      queryOperations: () => ({}),
    },
  });
});
