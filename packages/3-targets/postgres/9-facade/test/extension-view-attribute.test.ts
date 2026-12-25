/** An extension that had a `@@view` of its own before Prisma added one keeps it (ADR 342). */
import { modelAttribute } from '@internal/psl-parser';
import { describe, expect, it } from 'vitest';
import { controlComponents } from '../src/config/components';
import { defineConfig } from '../src/config/define-config';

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

/** The second way to register an attribute, which has no effect on a contract. */
const specOnly = {
  ...acme,
  authoring: { attributeSpecs: { model: { view: () => undefined }, field: {} } },
};

const hasOurs = (family: unknown) =>
  Object.hasOwn(
    Reflect.get(Reflect.get(Reflect.get(Object(family), 'authoring'), 'attributeSpecs'), 'model'),
    'view',
  );

describe('defineConfig', () => {
  const familyWith = (extensions: (typeof acme | typeof specOnly)[]) =>
    defineConfig({ contract: './contract.prisma', extensions }).family;

  it("has our @@view, and gives way to an extension's", () => {
    expect(familyWith([])).toBe(controlComponents.family);
    expect(hasOurs(familyWith([]))).toBe(true);
    expect(hasOurs(familyWith([acme]))).toBe(false);
    expect(hasOurs(familyWith([specOnly]))).toBe(false);
  });
});
