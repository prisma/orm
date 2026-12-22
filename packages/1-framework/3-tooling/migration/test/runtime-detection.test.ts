import { afterEach, describe, expect, it } from 'vitest';
import { detectScaffoldRuntime, shebangLineFor } from '../src/runtime-detection';

type GlobalWithRuntimes = typeof globalThis & {
  Bun?: unknown;
  Deno?: unknown;
};

describe('detectScaffoldRuntime', () => {
  afterEach(() => {
    const g = globalThis as GlobalWithRuntimes;
    delete g.Bun;
    delete g.Deno;
  });

  it('returns "bun" when globalThis.Bun is defined', () => {
    (globalThis as GlobalWithRuntimes).Bun = {};
    expect(detectScaffoldRuntime()).toBe('bun');
  });

  it('returns "node" when Bun is not defined', () => {
    expect(detectScaffoldRuntime()).toBe('node');
  });

  it('returns "node" under Deno, which Prisma does not support', () => {
    (globalThis as GlobalWithRuntimes).Deno = {};
    expect(detectScaffoldRuntime()).toBe('node');
  });
});

describe('shebangLineFor', () => {
  it('emits the node shebang', () => {
    expect(shebangLineFor('node')).toBe('#!/usr/bin/env -S node');
  });

  it('emits the bun shebang', () => {
    expect(shebangLineFor('bun')).toBe('#!/usr/bin/env -S bun');
  });

  it.each(['deno', 'workerd'])('refuses %s, a runtime it writes no shebang for', (runtime) => {
    expect(() => shebangLineFor(runtime)).toThrow(
      expect.objectContaining({
        code: 'MIGRATION.SCAFFOLD_RUNTIME_UNKNOWN',
        meta: { runtime },
      }),
    );
  });
});
