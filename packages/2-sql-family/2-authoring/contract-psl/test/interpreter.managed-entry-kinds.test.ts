import type { AuthoringContributions } from '@internal/framework-components/authoring';
import type { PslBlockSpecDescriptor } from '@internal/psl-parser';
import { modelAttribute, structBlock } from '@internal/psl-parser';
import { describe, expect, it } from 'vitest';
import { createTestSqlNamespace } from '../../../1-core/contract/test/test-support';
import { sqlAttributeSpecs } from '../src/sql-attribute-specs';
import { fixtureInterpreterTypes } from './fixture-codec-descriptors';
import { interpretSqlContract, postgresScalarTypeDescriptors, postgresTarget } from './fixtures';

const interpretingWith = (authoringContributions: AuthoringContributions, schema: string) => () =>
  interpretSqlContract(schema, {
    target: postgresTarget,
    scalarColumnDescriptors: postgresScalarTypeDescriptors,
    composedExtensionContracts: new Map(),
    createNamespace: createTestSqlNamespace,
    ...fixtureInterpreterTypes,
    requiredCapabilities: ['db.scalarList'],
    authoringContributions,
  });

const nameOnly = (block: { readonly name: string }): object => ({ name: block.name });

const blockStoringUnder = (discriminator: string, factory = nameOnly): AuthoringContributions => ({
  entityTypes: {
    acmeThing: {
      kind: 'entity',
      discriminator,
      output: { factory },
    },
  },
  pslBlockDescriptors: {
    acme_thing: {
      kind: 'pslBlock',
      keyword: 'acme_thing',
      discriminator,
      name: { required: true },
      spec: () => structBlock({ parameters: {} }),
    } satisfies PslBlockSpecDescriptor,
  },
});

const { view: _view, ...modelAttributesBeside } = sqlAttributeSpecs.model;

const attributeStoringUnder = (attribute: string): AuthoringContributions => ({
  attributeSpecs: { ...sqlAttributeSpecs, model: modelAttributesBeside },
  modelAttributes: {
    acmeThing: {
      kind: 'modelAttribute',
      attribute,
      spec: () => modelAttribute(attribute, { documentation: 'Stores an entry for this model.' }),
      lower: (_parsed: unknown, ctx) => ({ key: ctx.storageName, entity: { name: ctx.modelName } }),
    },
  },
});

const user = (attribute = '') => `model User {\n  id Int @id\n  ${attribute}\n}\n`;

describe('an extension that stores entries under a kind', () => {
  it.each([
    ['block', blockStoringUnder('view'), `acme_thing totals {}\n${user()}`],
    ['model attribute', attributeStoringUnder('view'), user('@@view')],
  ])('is refused for a %s when Prisma has a kind of that name', (_, contributions, schema) => {
    expect(interpretingWith(contributions, schema)).toThrow(
      expect.objectContaining({
        code: 'CONTRACT.ENTITY_KIND_INVALID',
        meta: { entityKind: 'view', namespaceId: 'public' },
      }),
    );
  });

  it.each([
    ['block', blockStoringUnder('acme-view'), `acme_thing totals {}\n${user()}`],
    ['model attribute', attributeStoringUnder('acme-view'), user('@@acme-view')],
  ])('is accepted for a %s when the kind has a prefix', (_, contributions, schema) => {
    expect(interpretingWith(contributions, schema)()).toMatchObject({ ok: true });
  });

  it('is accepted for a block that stores a table in a namespace without one', () => {
    const table = {
      columns: { id: { dataType: 'pg/int4', codecId: 'pg/int4@1', nullable: false } },
      uniques: [],
      indexes: [],
      foreignKeys: [],
    };
    const result = interpretingWith(
      blockStoringUnder('table', () => table),
      `namespace audit {\n  acme_thing log {}\n}\n${user()}`,
    )();
    expect(result).toMatchObject({
      ok: true,
      value: { storage: { namespaces: { audit: { entries: { table: { log: table } } } } } },
    });
  });
});
