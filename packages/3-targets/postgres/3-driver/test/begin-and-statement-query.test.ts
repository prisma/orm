import { timeouts } from '@repo/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';

describe('a test that puts something in the place of pg', () => {
  afterEach(() => {
    vi.doUnmock('pg');
    vi.resetModules();
  });

  it(
    'can load the driver without a Query',
    async () => {
      vi.resetModules();
      vi.doMock('pg', () => ({ Client: class {}, Pool: class {}, types: {}, default: {} }));

      await expect(import('../src/exports/runtime')).resolves.toHaveProperty('default');
    },
    timeouts.coldTransformImport,
  );
});
