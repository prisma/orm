/** An extension that had a `@@view` of its own before Prisma added one keeps it (ADR 342). */
import { modelAttribute } from '@internal/psl-parser';
import { describe, expect, it, vi } from 'vitest';
import { defineConfig } from '../src/config/define-config';
import { createPostgresControlClient } from '../src/exports/control';

const { createControlClient } = vi.hoisted(() => ({ createControlClient: vi.fn() }));
vi.mock('@internal/cli/control-api', () => ({ createControlClient }));

const acme = {
  kind: 'extension' as const,
  id: 'acme',
  familyId: 'sql' as const,
  targetId: 'postgres' as const,
  version: '0.0.1',
  authoring: {
    modelAttributes: {
      acmeView: {
        kind: 'modelAttribute' as const,
        attribute: 'view',
        spec: () => modelAttribute('view', { documentation: 'An attribute of acme.' }),
        lower: () => undefined,
      },
    },
  },
  create: () => ({ familyId: 'sql' as const, targetId: 'postgres' as const }),
};

const hasOurs = (family: unknown) =>
  Object.hasOwn(
    Reflect.get(Reflect.get(Reflect.get(Object(family), 'authoring'), 'attributeSpecs'), 'model'),
    'view',
  );

describe.each([
  [
    'the config',
    (extensions: (typeof acme)[]) =>
      defineConfig({ contract: './contract.prisma', extensions }).family,
  ],
  [
    'the control client',
    (extensions: (typeof acme)[]) => {
      createPostgresControlClient({ extensions });
      return createControlClient.mock.lastCall?.[0].family;
    },
  ],
])('%s', (_, familyWith) => {
  it("has our @@view, and gives way to an extension's", () => {
    expect(hasOurs(familyWith([]))).toBe(true);
    expect(hasOurs(familyWith([acme]))).toBe(false);
  });
});
