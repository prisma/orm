import { asNamespaceId } from '@internal/contract/types';
import { contractToMongoSchemaIR, mongoFamilyDescriptor } from '@internal/family-mongo/control';
import { assembleDataTypeSupport } from '@internal/framework-components/authoring';
import {
  extractCodecLookup,
  planOriginOf,
  type ResolvedMigrationStatement,
} from '@internal/framework-components/control';
import {
  buildMongoContractFromDefinition,
  type ContractDefinition,
  nameIndexes,
} from '@internal/mongo-contract-ts/contract-builder';
import { MongoMigrationPlanner, mongoTargetDescriptor } from '@internal/target-mongo/control';
import { describe, expect, it } from 'vitest';
import { enumType, member } from '../src/exports/contract-builder';
import mongoTarget from '../src/exports/target';

type ModelNode = ContractDefinition['models'][number];
type FieldNode = ModelNode['fields'][number];

const packs = [mongoFamilyDescriptor, mongoTargetDescriptor];
const codecLookup = extractCodecLookup(packs);
const { support } = assembleDataTypeSupport(
  packs,
  (codecId) => codecLookup.descriptorFor(codecId)?.dataType,
);

const text = {
  type: { kind: 'scalar', codecId: 'mongo/string@1' },
  nullable: false,
  many: false,
} as const;
const id: FieldNode = {
  ...text,
  fieldName: 'id',
  storedName: '_id',
  type: { kind: 'scalar', codecId: 'mongo/objectId@1' },
};
const field = (fieldName: string, storedName = fieldName): FieldNode => ({
  ...text,
  fieldName,
  storedName,
});

const contractOf = (...models: readonly ModelNode[]) => contractWith({}, ...models);

function contractWith(
  types: Pick<ContractDefinition, 'valueObjects' | 'enums'>,
  ...models: readonly ModelNode[]
) {
  const built = buildMongoContractFromDefinition(
    nameIndexes({
      target: mongoTarget,
      models,
      ...types,
      writesCollectionValidators: false,
      warnings: undefined,
    }),
    codecLookup,
    support,
  );
  if (!built.ok) throw new Error(JSON.stringify(built.failure.refusals));
  return built.value.contract;
}

type BuiltContract = ReturnType<typeof contractOf>;

function planResult(
  from: BuiltContract,
  contract: BuiltContract,
  statements: readonly ResolvedMigrationStatement[],
) {
  return new MongoMigrationPlanner().plan({
    spaceId: 'app',
    contract,
    schema: contractToMongoSchemaIR(from),
    policy: { allowedOperationClasses: ['additive', 'widening', 'destructive', 'data'] },
    fromContract: from,
    origin: planOriginOf(from),
    statements,
    frameworkComponents: [mongoTargetDescriptor],
    snapshotsImportPath: '../../snapshots',
  });
}

async function plan(from: BuiltContract, contract: BuiltContract) {
  const result = planResult(from, contract, []);
  return result.kind === 'success'
    ? (await Promise.all(result.plan.operations)).map(({ label }) => label)
    : result.conflicts.map(({ summary }) => summary);
}

describe('a variant that becomes a root model, and no longer maps a field its documents hold', () => {
  const asVariant = contractOf(
    {
      modelName: 'Task',
      collection: 'tasks',
      fields: [id, field('type')],
      discriminator: { field: 'type', listedVariants: ['Bug'] },
    },
    {
      modelName: 'Bug',
      fields: [field('legacy')],
      base: { model: 'Task', value: { kind: 'string', text: 'bug' } },
    },
  );
  const bug = { modelName: 'Bug', collection: 'tasks', fields: [id, field('type')] };
  const unmappedFields = [{ ...text, storedName: 'legacy' }];

  it('keeps the values when the new contract lists the field as unmapped', async () => {
    expect(await plan(asVariant, contractOf({ ...bug, unmappedFields }))).toEqual([]);
  });

  it('keeps them in a collection that is renamed, too', async () => {
    const renamed = contractOf({ ...bug, collection: 'bugs', unmappedFields });
    expect(await plan(asVariant, renamed)).toEqual(['Rename collection tasks to bugs']);
  });

  it('does not rename them away', async () => {
    const renaming = { ...bug, fields: [...bug.fields, field('legacy', 'other')], unmappedFields };
    expect(await plan(asVariant, contractOf(renaming))).toEqual([
      expect.stringContaining('the new contract also stores "legacy"'),
    ]);
  });

  it('removes them when the new contract does not list the field', async () => {
    expect(await plan(asVariant, contractOf(bug))).toEqual([
      'Remove field legacy from collection tasks in documents whose type is "bug"',
    ]);
  });
});

describe('the copy that a refusal advises, for documents that move to another collection', () => {
  const unmappedX = [{ ...text, storedName: 'x' }];
  const type = field('type');

  function advice(
    from: BuiltContract,
    to: BuiltContract,
    statements: readonly ResolvedMigrationStatement[] = [],
  ) {
    const result = planResult(from, to, statements);
    if (result.kind === 'success') throw new Error('the change was planned');
    return result.conflicts.map(({ why }) => why).join('\n');
  }

  it('leaves the old values of a renamed field where the new contract lists them as unmapped', () => {
    const admin = { modelName: 'Admin', collection: 'users', fields: [id, field('admin')] };
    const from = contractOf(admin, {
      modelName: 'User',
      collection: 'users',
      fields: [id, field('name', 'x')],
    });
    const to = contractOf(admin, {
      modelName: 'Member',
      collection: 'members',
      fields: [id, field('name', 'y')],
      unmappedFields: unmappedX,
    });
    const at = (model: string) => ({ namespaceId: asNamespaceId('unbound'), model });
    const rename = {
      kind: 'rename',
      entity: 'model',
      from: at('User'),
      to: at('Member'),
    } as const;
    expect(advice(from, to, [rename])).toContain(
      '    { $set: { y: "$x" } },\n    { $merge: { into: "members" } },',
    );
  });

  it("does not write a base's renamed field over the variant's own", () => {
    const base = (modelName: string, variant: string, ...fields: readonly FieldNode[]) => ({
      modelName,
      collection: 'tasks',
      fields: [id, type, ...fields],
      discriminator: { field: 'type', listedVariants: [variant] },
    });
    const variantOf = (model: string, modelName: string, value: string) => ({
      modelName,
      base: { model, value: { kind: 'string', text: value } as const },
    });
    const from = contractOf(
      base('Task', 'Bug'),
      { ...variantOf('Task', 'Bug', 'bug'), fields: [] },
      base('Job', 'Defect', field('a', 'x')),
      { ...variantOf('Job', 'Defect', 'bug'), fields: [field('own', 'y')] },
    );
    const to = contractOf(
      base('Task', 'Bug'),
      { ...variantOf('Task', 'Bug', 'issue'), fields: [] },
      { modelName: 'Job', collection: 'jobs', fields: [id, type, field('a', 'y')] },
      {
        modelName: 'Defect',
        collection: 'defects',
        fields: [id, type, field('own', 'y')],
        unmappedFields: unmappedX,
      },
    );
    expect(advice(from, to)).toContain(
      '    { $match: <a filter that selects only those documents> },\n    { $merge: { into: "defects" } },',
    );
  });
});

describe('the values of a field that the new contract lists as unmapped stay, or the change is refused', () => {
  const type = field('type');
  const a = field('a', 'x');
  const unmapped = (...storedNames: readonly string[]) =>
    storedNames.map((storedName) => ({ ...text, storedName }));
  const root = (
    modelName: string,
    collection: string,
    fields: readonly FieldNode[],
    unmappedFields: ModelNode['unmappedFields'] = [],
  ): ModelNode => ({ modelName, collection, fields: [id, ...fields], unmappedFields });
  const task: ModelNode = {
    ...root('Task', 'tasks', [type, a]),
    discriminator: { field: 'type', listedVariants: ['Bug'] },
  };
  const bug = (...fields: readonly FieldNode[]): ModelNode => ({
    modelName: 'Bug',
    fields,
    base: { model: 'Task', value: { kind: 'string', text: 'bug' } },
  });
  const at = (model: string) => ({ namespaceId: asNamespaceId('unbound'), model });
  const user = root('User', 'users', [a]);
  const admin = root('Admin', 'users', []);

  interface Change {
    readonly from: BuiltContract;
    readonly to: BuiltContract;
    readonly statements?: readonly ResolvedMigrationStatement[];
    /** The stored name whose values stay, `x` when absent. */
    readonly stored?: string;
    readonly refused?: true;
  }

  const address = (...keys: readonly string[]) => ({
    valueObjects: [{ name: 'Address', fields: keys.map((key) => ({ ...text, fieldName: key })) }],
  });
  const ofAddress = {
    nullable: false,
    many: false,
    type: {
      kind: 'valueObject',
      plane: 'storage',
      namespaceId: 'unbound',
      entityKind: 'valueObject',
      entityName: 'Address',
    },
  } as const;
  const roles = (...names: readonly ('One' | 'Two')[]) => {
    const codec = { codecId: 'mongo/string@1' } as const;
    return {
      enums: {
        Role:
          names.length === 1
            ? enumType('Role', codec, member('One', 'one'))
            : enumType('Role', codec, member('One', 'one'), member('Two', 'two')),
      },
    };
  };
  const ofRole = { ...text, enumName: 'Role' } as const;

  it.each<[string, Change]>([
    [
      'the model no longer maps the field',
      { from: contractOf(user), to: contractOf(root('User', 'users', [], unmapped('x'))) },
    ],
    [
      'the model no longer maps it, and has another name',
      {
        from: contractOf(user),
        to: contractOf(root('Person', 'users', [], unmapped('x'))),
        statements: [{ kind: 'rename', entity: 'model', from: at('User'), to: at('Person') }],
      },
    ],
    [
      'the model no longer maps it, and has another collection',
      { from: contractOf(user), to: contractOf(root('User', 'people', [], unmapped('x'))) },
    ],
    [
      'the field gets another stored name',
      {
        from: contractOf(user),
        to: contractOf(root('User', 'users', [field('a', 'y')], unmapped('x'))),
        refused: true,
      },
    ],
    [
      'its value object loses a key',
      {
        from: contractWith(
          address('street', 'city'),
          root('User', 'users', [
            { ...ofAddress, fieldName: 'a', storedName: 'x' },
            { ...ofAddress, fieldName: 'home' },
          ]),
        ),
        to: contractWith(
          address('street'),
          root(
            'User',
            'users',
            [{ ...ofAddress, fieldName: 'home' }],
            [{ ...ofAddress, storedName: 'x' }],
          ),
        ),
      },
    ],
    [
      'its enum loses a value',
      {
        from: contractWith(
          roles('One', 'Two'),
          root('User', 'users', [
            { ...ofRole, fieldName: 'a', storedName: 'x' },
            { ...ofRole, fieldName: 'role' },
          ]),
        ),
        to: contractWith(
          roles('One'),
          root(
            'User',
            'users',
            [{ ...ofRole, fieldName: 'role' }],
            [{ ...ofRole, storedName: 'x' }],
          ),
        ),
      },
    ],
    [
      'the base goes, and its variant holds the discriminator unmapped',
      {
        from: contractOf(task, bug()),
        to: contractOf(root('Bug', 'tasks', [], unmapped('type', 'x'))),
        stored: 'type',
      },
    ],
    [
      'the variant that mapped it goes, and its base holds it',
      {
        from: contractOf({ ...task, fields: [id, type] }, bug(a)),
        to: contractOf(root('Task', 'tasks', [type], unmapped('x'))),
      },
    ],
    [
      'another model of the collection that mapped it goes',
      {
        from: contractOf(user, admin),
        to: contractOf(root('Admin', 'users', [], unmapped('x'))),
      },
    ],
    [
      'another model that mapped it moves to another collection and no longer stores it',
      {
        from: contractOf(user, admin),
        to: contractOf(root('User', 'people', []), root('Admin', 'users', [], unmapped('x'))),
      },
    ],
    [
      'another model that mapped it moves, and gives it another stored name',
      {
        from: contractOf(user, admin),
        to: contractOf(
          root('User', 'people', [field('a', 'y')]),
          root('Admin', 'users', [], unmapped('x')),
        ),
      },
    ],
    [
      'another model that mapped it moves, and gives it another type',
      {
        from: contractOf(user, admin),
        to: contractOf(
          root('User', 'people', [{ ...a, type: { kind: 'scalar', codecId: 'mongo/int32@1' } }]),
          root('Admin', 'users', [], unmapped('x')),
        ),
      },
    ],
    [
      'another model moves, and gives its field the stored name',
      {
        from: contractOf(user, root('Admin', 'users', [field('b', 'y')])),
        to: contractOf(
          root('User', 'people', [field('a', 'y')]),
          root('Admin', 'users', [], unmapped('y')),
        ),
        stored: 'y',
      },
    ],
    [
      'the base moves without it, and its variant stays as a root model',
      {
        from: contractOf(task, bug()),
        to: contractOf(root('Task', 'items', [type]), root('Bug', 'tasks', [type], unmapped('x'))),
      },
    ],
    [
      'the base moves with another stored name, and its variant stays as a root model',
      {
        from: contractOf(task, bug()),
        to: contractOf(
          root('Task', 'items', [type, field('a', 'y')]),
          root('Bug', 'tasks', [type], unmapped('x')),
        ),
      },
    ],
  ])('%s', async (_, { from, to, statements = [], stored = 'x', refused }) => {
    const result = planResult(from, to, statements);
    expect(result.kind).toBe(refused ? 'failure' : 'success');
    const labels =
      result.kind === 'success'
        ? (await Promise.all(result.plan.operations)).map(({ label }) => label)
        : [];
    expect(labels.filter((label) => label.split(/[ ,]/).includes(stored))).toEqual([]);
  });
});
