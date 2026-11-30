import type {
  AuthoringContributions,
  AuthoringTypeNamespace,
} from '@internal/framework-components/authoring';
import { collectScalarTypeConstructors } from '@internal/framework-components/authoring';
import { describe, expect, it } from 'vitest';
import { createTestSqlNamespace } from '../../../1-core/contract/test/test-support';
import { fixtureInterpreterTypes } from './fixture-codec-descriptors';
import { fixtureGeneratorFunctions } from './fixture-generator-functions';
import { fixturePostgresTypeNamespace, interpretSqlContract, postgresTarget } from './fixtures';
import { sqlStorageFromSuccessfulSqlInterpretation } from './interpret-sql-contract-storage';
import { builtinControlMutationDefaults } from './interpreter-defaults-support';

describe('generator defaults never mutate storage — the type position is the only storage decider', () => {
  // Mirrors the adapter contribution shape, with the scalar view derived
  // the same way the provider derives it (collectScalarTypeConstructors).
  const authoringTypes = {
    ...fixturePostgresTypeNamespace,
    Uuid: { kind: 'typeConstructor', output: { codecId: 'pg/uuid@1' } },
    Char: {
      kind: 'typeConstructor',
      args: [{ kind: 'value', dataType: 'pg/int4', name: 'length', optional: true }],
      output: {
        codecId: 'sql/char@1',
        typeParams: { length: { kind: 'arg', index: 0 } },
      },
    },
  } satisfies AuthoringTypeNamespace;
  const authoringContributions = {
    entityTypes: {},
    pslBlockDescriptors: {},
    modelAttributes: {},
    type: authoringTypes,
  } satisfies AuthoringContributions;

  const interpret = (schema: string) =>
    interpretSqlContract(schema, {
      ...fixtureInterpreterTypes,
      target: postgresTarget,
      scalarColumnDescriptors: collectScalarTypeConstructors(authoringTypes),
      authoringContributions,
      composedExtensionContracts: new Map(),
      controlMutationDefaults: builtinControlMutationDefaults,
      generatorFunctions: fixtureGeneratorFunctions,
      createNamespace: createTestSqlNamespace,
      requiredCapabilities: { db: { scalarList: true } },
    });

  it('keeps pg/uuid@1 for a bare native scalar field under @onCreate(uuid())', () => {
    const result = interpret(`model F {
id Uuid @id @onCreate(uuid())
}`);

    expect(result.ok).toBe(true);
    if (!result.ok) return;

    const storage = sqlStorageFromSuccessfulSqlInterpretation(result.value);
    expect(storage.namespaces['public']?.entries.table?.['F']?.columns['id']).toEqual({
      many: false,
      codecId: 'pg/uuid@1',
      dataType: 'pg/uuid',
      nullable: false,
    });
    expect(result.value.execution?.mutations.defaults).toEqual([
      {
        ref: { namespace: 'public', entry: 'F', field: 'id' },
        onCreate: { kind: 'generator', id: 'uuidv4' },
      },
    ]);
  });

  it('keeps pg/uuid@1 for a named type aliasing the native scalar under @onCreate(uuid())', () => {
    const result = interpret(`types {
TUuid = Uuid
}

model E {
id TUuid @id @onCreate(uuid())
}`);

    expect(result.ok).toBe(true);
    if (!result.ok) return;

    const storage = sqlStorageFromSuccessfulSqlInterpretation(result.value);
    expect(storage.namespaces['public']?.entries.table?.['E']?.columns['id']).toEqual({
      many: false,
      codecId: 'pg/uuid@1',
      dataType: 'pg/uuid',
      nullable: false,
    });
  });

  it('keeps explicit char storage for a constructor-form field under a non-uuid generator default', () => {
    const result = interpret(`model M {
id Char(30) @id @onCreate(cuid(2))
}`);

    expect(result.ok).toBe(true);
    if (!result.ok) return;

    const storage = sqlStorageFromSuccessfulSqlInterpretation(result.value);
    expect(storage.namespaces['public']?.entries.table?.['M']?.columns['id']).toEqual({
      many: false,
      codecId: 'sql/char@1',
      dataType: 'pg/char',
      nullable: false,
      typeParams: { length: 30 },
    });
    expect(result.value.execution?.mutations.defaults).toEqual([
      {
        ref: { namespace: 'public', entry: 'M', field: 'id' },
        onCreate: { kind: 'generator', id: 'cuid2' },
      },
    ]);
  });

  it('keeps the target String storage (text) for String under @onCreate(uuid()) and emits the uuidv4 execution default', () => {
    const result = interpret(`model L {
id String @id @onCreate(uuid())
}`);

    expect(result.ok).toBe(true);
    if (!result.ok) return;

    const storage = sqlStorageFromSuccessfulSqlInterpretation(result.value);
    expect(storage.namespaces['public']?.entries.table?.['L']?.columns['id']).toEqual({
      many: false,
      codecId: 'pg/text@1',
      dataType: 'pg/text',
      nullable: false,
    });
    expect(result.value.execution?.mutations.defaults).toEqual([
      {
        ref: { namespace: 'public', entry: 'L', field: 'id' },
        onCreate: { kind: 'generator', id: 'uuidv4' },
      },
    ]);
  });

  it('lowers the zero-arg call form String() identically to bare String under @onCreate(uuid())', () => {
    const result = interpret(`model P {
id String() @id @onCreate(uuid())
}`);

    expect(result.ok).toBe(true);
    if (!result.ok) return;

    const storage = sqlStorageFromSuccessfulSqlInterpretation(result.value);
    expect(storage.namespaces['public']?.entries.table?.['P']?.columns['id']).toEqual({
      many: false,
      codecId: 'pg/text@1',
      dataType: 'pg/text',
      nullable: false,
    });
  });

  it('keeps text storage for nanoid and cuid generator defaults on String fields', () => {
    const result = interpret(`model N {
id String @id @onCreate(nanoid())
sized String @onCreate(nanoid(16))
ref String @onCreate(cuid(2))
}`);

    expect(result.ok).toBe(true);
    if (!result.ok) return;

    const storage = sqlStorageFromSuccessfulSqlInterpretation(result.value);
    const columns = storage.namespaces['public']?.entries.table?.['N']?.columns;
    expect(columns?.['id']).toEqual({
      many: false,
      codecId: 'pg/text@1',
      dataType: 'pg/text',
      nullable: false,
    });
    expect(columns?.['sized']).toEqual({
      many: false,
      codecId: 'pg/text@1',
      dataType: 'pg/text',
      nullable: false,
    });
    expect(columns?.['ref']).toEqual({
      many: false,
      codecId: 'pg/text@1',
      dataType: 'pg/text',
      nullable: false,
    });
    expect(result.value.execution?.mutations.defaults).toEqual(
      expect.arrayContaining([
        {
          ref: { namespace: 'public', entry: 'N', field: 'sized' },
          onCreate: { kind: 'generator', id: 'nanoid', params: { size: 16 } },
        },
      ]),
    );
  });

  it('keeps text storage for a named type aliasing String under @onCreate(uuid())', () => {
    const result = interpret(`types {
TId = String
}

model T {
id TId @id @onCreate(uuid())
}`);

    expect(result.ok).toBe(true);
    if (!result.ok) return;

    const storage = sqlStorageFromSuccessfulSqlInterpretation(result.value);
    expect(storage.namespaces['public']?.entries.table?.['T']?.columns['id']).toEqual({
      many: false,
      codecId: 'pg/text@1',
      dataType: 'pg/text',
      nullable: false,
    });
  });

  it('diagnoses a generator function the codec does not bind (Int @onCreate(uuid()))', () => {
    const result = interpret(`model B {
id Int @id @onCreate(uuid())
}`);

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(
      result.failure.diagnostics.map(({ code, message, sourceId }) => ({
        code,
        message,
        sourceId,
      })),
    ).toEqual([
      {
        code: 'PSL_GENERATOR_NOT_APPLICABLE',
        sourceId: 'schema.prisma',
        message:
          'Field "B.id": uuid() does not apply to codec "pg/int4@1". No generator function applies to this codec.',
      },
    ]);
  });
});
