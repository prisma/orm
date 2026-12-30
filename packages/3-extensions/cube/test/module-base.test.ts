import { afterEach, describe, expect, it, vi } from 'vitest';

describe('moduleBase', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  it('is the workspace package when the build defines no published name', async () => {
    const { moduleBase } = await import('../src/core/module-base');
    expect(moduleBase).toBe('@internal/extension-cube');
  });

  it('is the published name the build defines', async () => {
    vi.stubGlobal(
      '__PRISMA_PUBLISHED_MODULE_BASE__EXTENSION_CUBE',
      '@prisma/orm-postgres-contrib/cube',
    );
    vi.resetModules();
    const { moduleBase } = await import('../src/core/module-base');
    expect(moduleBase).toBe('@prisma/orm-postgres-contrib/cube');
  });
});
