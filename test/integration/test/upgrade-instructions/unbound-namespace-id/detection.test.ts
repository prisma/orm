import { describe, expect, it } from 'vitest';
import { detectionPatterns } from '../guide-detections';

const APP_GUIDE =
  'skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.28-to-8.0.0-rc.29/instructions.md';
const EXTENSION_GUIDE =
  'skills/prisma-8/upgrading/extension/upgrades/8.0.0-rc.28-to-8.0.0-rc.29/instructions.md';

const matcher = (path: string, id: string) => (content: string) =>
  detectionPatterns(path, id).some((pattern) => pattern.test(content));

describe('the app unbound-namespace-id detection', () => {
  const matches = matcher(APP_GUIDE, 'unbound-namespace-id');

  it('matches a stored file or code that names __unbound__, and not one that names unbound', () => {
    expect([
      matches('{"storage":{"namespaces":{"__unbound__":{"id":"__unbound__"}}}}'),
      matches("type Input = FieldInputTypes['__unbound__']['Product'];"),
      matches('const roles = db.enums.__unbound__.Role;'),
      matches('{"storage":{"namespaces":{"unbound":{"id":"unbound"}}}}'),
      matches("type Input = FieldInputTypes['unbound']['Product'];"),
    ]).toEqual([true, true, true, false, false]);
  });
});

describe('the app psl-namespace-unbound-spelling detection', () => {
  const matches = matcher(APP_GUIDE, 'psl-namespace-unbound-spelling');

  it('matches a namespace block or a type written with __unbound__, and not one written with unbound', () => {
    expect([
      matches('namespace __unbound__ {\n  role anon {}\n}\n'),
      matches('model Post {\n  author __unbound__.User\n}\n'),
      matches('namespace unbound {\n  role anon {}\n}\n'),
      matches('model Post {\n  author unbound.User\n}\n'),
    ]).toEqual([true, true, false, false]);
  });
});

describe('the extension unbound-psl-namespace-name-removed detection', () => {
  const matches = matcher(EXTENSION_GUIDE, 'unbound-psl-namespace-name-removed');

  it('matches the removed constant, and not the namespace id constant', () => {
    expect([
      matches(
        "import { UNBOUND_PSL_NAMESPACE_NAME } from '@prisma/orm-framework/components/psl-ast';",
      ),
      matches("import { UNBOUND_NAMESPACE_ID } from '@prisma/orm-framework/contract/types';"),
    ]).toEqual([true, false]);
  });
});
