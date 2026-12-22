import { afterEach, describe, expect, it, vi } from 'vitest';

describe('moduleBase', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  it('is the workspace package when the build defines no published name', async () => {
    const { moduleBase } = await import('../src/core/module-base');
    expect(moduleBase).toBe('@internal/extension-ltree');
  });

  it('is the published name the build defines', async () => {
    vi.stubGlobal(
      '__PRISMA_PUBLISHED_MODULE_BASE__EXTENSION_LTREE',
      '@prisma/orm-postgres-contrib/ltree',
    );
    vi.resetModules();
    const { moduleBase } = await import('../src/core/module-base');
    expect(moduleBase).toBe('@prisma/orm-postgres-contrib/ltree');
  });
});
