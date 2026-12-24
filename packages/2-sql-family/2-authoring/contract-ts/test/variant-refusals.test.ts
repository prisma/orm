import { crossRef } from '@internal/contract/types';
import { validateSqlFieldsAndVariantStorage } from '@internal/sql-contract/validators';
import { describe, expect, it } from 'vitest';
import type { ContractDefinition, ModelNode } from '../src/contract-definition';
import { enumType, member } from '../src/enum-type';
import { build, definitionOf, field } from './table-node-helpers';

/** Builds a definition the builder accepts, and checks that the runtime would load the contract. */
function accepted(definition: ContractDefinition) {
  const contract = build(definition);
  validateSqlFieldsAndVariantStorage(contract);
  return contract;
}

const task = (extraFields: ModelNode['fields'] = [], withKey = true): ModelNode => ({
  modelName: 'Task',
  tableName: 'tasks',
  fields: [field('id'), field('title', 'pg/text@1'), field('type', 'pg/text@1'), ...extraFields],
  ...(withKey ? { id: { columns: ['id'] } } : {}),
});

const sharing = (modelName: string, fields: ModelNode['fields']): ModelNode => ({
  modelName,
  tableName: 'tasks',
  sharesBaseTable: true,
  base: crossRef('Task', 'public'),
  fields,
});

const ownTable = (fields: ModelNode['fields'], extra: Partial<ModelNode> = {}): ModelNode => ({
  modelName: 'Feature',
  tableName: 'features',
  base: crossRef('Task', 'public'),
  fields,
  ...extra,
});

/** An own-table variant as the PSL source builds it: the base's key is its primary key, with a foreign key to the base. */
const linked = (fields: ModelNode['fields'], extra: Partial<ModelNode> = {}): ModelNode =>
  ownTable([field('id'), ...fields], {
    id: { columns: ['id'] },
    foreignKeys: [
      {
        columns: ['id'],
        references: { model: 'Task', table: 'tasks', columns: ['id'] },
        constraint: true,
        onDelete: 'cascade',
      },
    ],
    ...extra,
  });

const nullableText = (name: string) => field(name, 'pg/text@1', { nullable: true });

const text = { codecId: 'pg/text@1' } as const;
const Kind = enumType('Kind', text, member('A', 'a'));
const OtherKind = enumType('OtherKind', text, member('A', 'a'));

describe('a column that single-table variants share', () => {
  it('is refused when two variants give it different types, naming both', () => {
    expect(() =>
      build(
        definitionOf([
          task([nullableText('note')]),
          sharing('Bug', [field('note', 'pg/text@1')]),
          sharing('Chore', [field('note', 'pg/int4@1', { nullable: true })]),
        ]),
      ),
    ).toThrow(
      expect.objectContaining({
        code: 'CONTRACT.VARIANT_COLUMN_TYPE_CONFLICT',
        message:
          'Models "Bug" and "Chore" share table "tasks" (single-table inheritance) and give its column "note" different types: "pg/text@1" and "pg/int4@1". A column has one type; give one of the fields a column of its own.',
        meta: {
          modelName: 'Chore',
          otherModelName: 'Bug',
          namespaceId: 'public',
          tableName: 'tasks',
          columnName: 'note',
        },
      }),
    );
  });

  it('is refused when one variant maps it as a list and another as one value', () => {
    expect(() =>
      build(
        definitionOf([
          task([field('tags', 'pg/text@1', { nullable: true, many: true })]),
          sharing('Bug', [field('tags', 'pg/text@1', { many: true })]),
          sharing('Chore', [nullableText('tags')]),
        ]),
      ),
    ).toThrow(
      expect.objectContaining({
        code: 'CONTRACT.VARIANT_COLUMN_TYPE_CONFLICT',
        message: expect.stringContaining(
          'give its column "tags" different types: a list of "pg/text@1" and "pg/text@1".',
        ),
      }),
    );
  });

  it('is refused when a variant gives a base column another type', () => {
    expect(() =>
      build(definitionOf([task(), sharing('Bug', [field('title', 'pg/int4@1')])])),
    ).toThrow(
      expect.objectContaining({
        code: 'CONTRACT.VARIANT_FIELD_DIFFERS_FROM_BASE',
        message:
          'Model "Bug" shares table "tasks" with its base model "Task" (single-table inheritance), and its field "title" gives column "title" type "pg/int4@1", where the table declares "pg/text@1". Give the field a column of its own.',
        meta: {
          modelName: 'Bug',
          baseModelName: 'Task',
          namespaceId: 'public',
          tableName: 'tasks',
          fieldName: 'title',
        },
      }),
    );
  });

  it('accepts one type', () => {
    expect(() =>
      accepted(
        definitionOf([
          task([nullableText('note')]),
          sharing('Bug', [field('note', 'pg/text@1')]),
          sharing('Chore', [nullableText('note')]),
        ]),
      ),
    ).not.toThrow();
  });

  it('is refused when a foreign key of the variant uses a column it inherits, which the base already constrains', () => {
    const toTask = {
      columns: ['parentId'],
      references: { model: 'Task', table: 'tasks', columns: ['id'] },
      constraint: true,
    };
    const base = {
      ...task([field('parentId', 'pg/int4@1', { nullable: true })]),
      foreignKeys: [toTask],
    };
    expect(() =>
      build(
        definitionOf([
          base,
          { ...sharing('Bug', [field('severity', 'pg/text@1')]), foreignKeys: [toTask] },
        ]),
      ),
    ).toThrow(
      expect.objectContaining({
        code: 'CONTRACT.VARIANT_CONSTRAINT_ON_INHERITED_FIELD',
        message:
          'Model "Bug" shares table "tasks" with its base model "Task" (single-table inheritance) and inherits its field "parentId", but its foreign key uses it, and "Task" already declares that foreign key. Declare the relation on the base model, or use a field of the variant\'s own.',
        meta: {
          modelName: 'Bug',
          baseModelName: 'Task',
          namespaceId: 'public',
          tableName: 'tasks',
          fieldName: 'parentId',
        },
      }),
    );
  });

  it('compares the foreign key of the variant with the base one by its column pairs, in any order', () => {
    const owner: ModelNode = {
      modelName: 'Owner',
      tableName: 'owners',
      fields: [field('tenantId'), field('id')],
      id: { columns: ['tenantId', 'id'] },
    };
    const toOwner = (columns: readonly string[], targets: readonly string[]) => ({
      columns,
      references: { model: 'Owner', table: 'owners', columns: targets },
      constraint: true,
    });
    const base = {
      ...task([
        field('tenantId', 'pg/int4@1', { nullable: true }),
        field('ownerId', 'pg/int4@1', { nullable: true }),
      ]),
      foreignKeys: [toOwner(['tenantId', 'ownerId'], ['tenantId', 'id'])],
    };
    const bug = {
      ...sharing('Bug', [field('severity', 'pg/text@1')]),
      foreignKeys: [toOwner(['ownerId', 'tenantId'], ['id', 'tenantId'])],
    };
    expect(() => build(definitionOf([owner, base, bug]))).toThrow(
      expect.objectContaining({ code: 'CONTRACT.VARIANT_CONSTRAINT_ON_INHERITED_FIELD' }),
    );
  });

  it('is refused with an autoincrement() default', () => {
    const seq = field('seq', 'pg/int4@1', {
      nullable: true,
      default: { kind: 'function', expression: 'autoincrement()' },
    });
    expect(() => build(definitionOf([task([seq]), sharing('Bug', [seq])]))).toThrow(
      expect.objectContaining({
        code: 'CONTRACT.VARIANT_SHARED_AUTOINCREMENT',
        message:
          'Model "Bug" shares table "tasks" with its base model "Task" (single-table inheritance), and its field "seq" has an autoincrement() default. The column holds null for the rows of other models of the table, which a column filled from a sequence cannot; declare the field on the base model, or give the variant a table of its own.',
        meta: {
          modelName: 'Bug',
          baseModelName: 'Task',
          namespaceId: 'public',
          tableName: 'tasks',
          fieldName: 'seq',
        },
      }),
    );
  });
});

describe('a variant with a table of its own', () => {
  it('accepts the base key it is joined on', () => {
    expect(() => accepted(definitionOf([task(), linked([field('priority')])]))).not.toThrow();
  });

  it('is refused when its table does not have the base key as its primary key', () => {
    expect(() => build(definitionOf([task(), ownTable([field('priority')])]))).toThrow(
      expect.objectContaining({
        code: 'CONTRACT.VARIANT_TABLE_NEEDS_BASE_KEY',
        message:
          'Model "Feature" has table "features" of its own, joined to its base model "Task" by the primary key of "Task", but its primary key is not that key. Give it the primary key "id", and a foreign key on it to table "tasks", or store "Feature" in the table of "Task".',
        meta: { modelName: 'Feature', baseModelName: 'Task', namespaceId: 'public' },
      }),
    );
  });

  it.each([
    ['declares none', undefined],
    ['declares it without a constraint', false],
  ] as const)(
    'is refused when it has no foreign key to the base key: it %s',
    (_what, constraint) => {
      const { foreignKeys = [], ...unlinked } = linked([field('priority')]);
      const variant =
        constraint === undefined
          ? unlinked
          : { ...unlinked, foreignKeys: foreignKeys.map((key) => ({ ...key, constraint })) };
      expect(() => build(definitionOf([task(), variant]))).toThrow(
        expect.objectContaining({
          code: 'CONTRACT.VARIANT_TABLE_NEEDS_BASE_KEY',
          message:
            'Model "Feature" has table "features" of its own, joined to its base model "Task" by the primary key of "Task", but it has no foreign key to that key. Give it a foreign key on "id" to the same columns of table "tasks", or store "Feature" in the table of "Task".',
        }),
      );
    },
  );

  it('is refused when its base has no primary key', () => {
    expect(() => build(definitionOf([task([], false), ownTable([field('priority')])]))).toThrow(
      expect.objectContaining({
        code: 'CONTRACT.VARIANT_TABLE_NEEDS_BASE_KEY',
        message:
          'Model "Feature" has table "features" of its own, joined to its base model "Task" by the primary key of "Task", but "Task" has none. Give "Task" a primary key, or store "Feature" in the table of "Task".',
        meta: { modelName: 'Feature', baseModelName: 'Task', namespaceId: 'public' },
      }),
    );
  });

  it('inherits a field it restates exactly, and keeps the base key in its table only', () => {
    const contract = accepted(
      definitionOf([task(), linked([field('title', 'pg/text@1'), field('priority')])]),
    );
    const feature = contract.domain.namespaces['public']?.models['Feature'];
    expect(Object.keys(feature?.fields ?? {})).toEqual(['priority']);
    expect(
      Object.keys(
        contract.storage.namespaces['public']?.entries.table?.['features']?.columns ?? {},
      ),
    ).toEqual(['id', 'priority']);
  });

  it('accepts a field named like a field a single-table sibling puts on the base table', () => {
    const bugAssignee = field('assigneeId', 'pg/int4@1', {
      columnName: 'bug_assignee_id',
      nullable: true,
    });
    expect(() =>
      accepted(
        definitionOf([
          task([bugAssignee]),
          sharing('Bug', [bugAssignee]),
          linked([field('assigneeId', 'pg/int4@1', { columnName: 'feature_assignee_id' })]),
        ]),
      ),
    ).not.toThrow();
  });

  it.each([
    [
      'unique constraint',
      (model: ModelNode): ModelNode => ({ ...model, uniques: [{ columns: ['title'] }] }),
    ],
    [
      'foreign key',
      (model: ModelNode): ModelNode => ({
        ...model,
        foreignKeys: [
          ...(model.foreignKeys ?? []),
          { columns: ['title'], references: { model: 'Task', table: 'tasks', columns: ['id'] } },
        ],
      }),
    ],
  ] as const)('is refused when its %s uses a field it restates exactly', (what, using) => {
    const definition = definitionOf([task(), using(linked([field('title', 'pg/text@1')]))]);
    expect(() => build(definition)).toThrow(
      expect.objectContaining({
        code: 'CONTRACT.VARIANT_CONSTRAINT_ON_INHERITED_FIELD',
        message: `Model "Feature" restates field "title" of its base model "Task", so it inherits the field, but its ${what} uses it, and its table "features" has no column for an inherited field. Declare the ${what} on the base model, or use a field of the variant's own.`,
      }),
    );
  });

  it('leaves out the execution default of the base key its table joins on, which the base fills', () => {
    const generatedId = field('id', 'pg/text@1', {
      executionDefaults: { onCreate: { kind: 'generator', id: 'uuidv4' } },
    });
    const base = { ...task(), fields: [generatedId, field('title', 'pg/text@1')] };
    const contract = accepted(
      definitionOf([
        base,
        ownTable([generatedId, field('priority')], {
          id: { columns: ['id'] },
          foreignKeys: [
            {
              columns: ['id'],
              references: { model: 'Task', table: 'tasks', columns: ['id'] },
              constraint: true,
              onDelete: 'cascade',
            },
          ],
        }),
      ]),
    );
    expect(contract.execution?.mutations.defaults.map(({ ref }) => ref.entry)).toEqual(['tasks']);
  });

  it('is refused when the key its table joins on has another type than the base key', () => {
    expect(() =>
      build(
        definitionOf([
          task(),
          { ...linked([]), fields: [field('id', 'pg/text@1'), field('priority')] },
        ]),
      ),
    ).toThrow(
      expect.objectContaining({
        code: 'CONTRACT.VARIANT_FIELD_DIFFERS_FROM_BASE',
        message:
          'Model "Feature" joins its table "features" to its base model "Task" on column "id", but its field "id" stores it as "pg/text@1", where the base stores it as "pg/int4@1". Give the join key the type of the base\'s key.',
      }),
    );
  });

  describe('when a field of another name is stored in the column of the base key', () => {
    const taskId = (codecId?: string, extra = {}) =>
      field('taskId', codecId, { columnName: 'id', ...extra });
    const refusal = expect.objectContaining({
      code: 'CONTRACT.VARIANT_FIELD_DIFFERS_FROM_BASE',
      message:
        'Model "Feature" stores its field "taskId" in column "id" of its table "features", which holds the key of its base model "Task" that the table joins on. The variant inherits that key, so remove "taskId" from "Feature", or give it a column of its own.',
      meta: {
        modelName: 'Feature',
        baseModelName: 'Task',
        namespaceId: 'public',
        tableName: 'features',
        fieldName: 'taskId',
      },
    });

    it.each([
      ['of the same type', { ...linked([]), fields: [taskId(), field('priority')] }],
      ['of another type', { ...linked([]), fields: [taskId('pg/text@1')] }],
      [
        'that is optional, with no primary key',
        ownTable([taskId('pg/int4@1', { nullable: true })]),
      ],
    ])('is refused: a field %s', (_what, variant) => {
      expect(() => build(definitionOf([task(), variant]))).toThrow(refusal);
    });

    it('is refused though a single-table sibling maps that column too', () => {
      const bug = sharing('Bug', [field('bugId', 'pg/int4@1', { columnName: 'id' })]);
      expect(() => build(definitionOf([task(), bug, ownTable([taskId()])]))).toThrow(refusal);
    });
  });

  it('is refused when it restates the base key with another type, though a single-table sibling maps that column', () => {
    const bug = sharing('Bug', [field('bugId', 'pg/int4@1', { columnName: 'id' })]);
    expect(() => build(definitionOf([task(), bug, ownTable([field('id', 'pg/text@1')])]))).toThrow(
      expect.objectContaining({
        code: 'CONTRACT.VARIANT_FIELD_DIFFERS_FROM_BASE',
        message: expect.stringContaining('but its field "id" stores it as "pg/text@1"'),
      }),
    );
  });

  it('leaves the restated base key out of its domain though a single-table sibling maps that column', () => {
    const bug = sharing('Bug', [field('bugId', 'pg/int4@1', { columnName: 'id' })]);
    const contract = accepted(definitionOf([task(), bug, linked([field('priority')])]));
    const feature = contract.domain.namespaces['public']?.models['Feature'];
    expect(Object.keys(feature?.fields ?? {})).toEqual(['priority']);
  });

  it.each([
    ['a default', { default: { kind: 'literal', value: 5 } }],
    ['a generated value', { executionDefaults: { onCreate: { kind: 'generator', id: 'uuidv4' } } }],
    ['an optionality', { nullable: true }],
  ] as const)(
    'is refused when it restates the base key with %s the base does not have',
    (_what, extra) => {
      expect(() =>
        build(
          definitionOf([
            task(),
            { ...linked([]), fields: [field('id', 'pg/int4@1', extra), field('priority')] },
          ]),
        ),
      ).toThrow(
        expect.objectContaining({
          code: 'CONTRACT.VARIANT_FIELD_DIFFERS_FROM_BASE',
          message: expect.stringContaining(
            'restates field "id" of its base model "Task" differently.',
          ),
        }),
      );
    },
  );

  describe('when an enum types the base key', () => {
    const keyedBy = (extra: Parameters<typeof field>[2]) =>
      definitionOf(
        [
          {
            ...task(),
            fields: [
              field('id', 'pg/text@1', { enumTypeHandle: Kind }),
              field('type', 'pg/text@1'),
            ],
          },
          { ...linked([]), fields: [field('id', 'pg/text@1', extra), field('priority')] },
        ],
        { enums: { Kind, OtherKind } },
      );

    it('accepts a key field that states that enum, or none', () => {
      expect(() => accepted(keyedBy({ enumTypeHandle: Kind }))).not.toThrow();
      expect(() => accepted(keyedBy({}))).not.toThrow();
    });

    it('is refused when its key field states another enum', () => {
      expect(() => build(keyedBy({ enumTypeHandle: OtherKind }))).toThrow(
        expect.objectContaining({ code: 'CONTRACT.VARIANT_FIELD_DIFFERS_FROM_BASE' }),
      );
    });
  });

  it('is refused when a field restates a base field differently', () => {
    expect(() => build(definitionOf([task(), linked([field('title', 'pg/int4@1')])]))).toThrow(
      expect.objectContaining({
        code: 'CONTRACT.VARIANT_FIELD_DIFFERS_FROM_BASE',
        message:
          'Model "Feature" restates field "title" of its base model "Task" differently. A variant\'s rows hold its base\'s fields, so restate it exactly or remove it from the variant.',
        meta: {
          modelName: 'Feature',
          baseModelName: 'Task',
          namespaceId: 'public',
          tableName: 'features',
          fieldName: 'title',
        },
      }),
    );
  });
});

describe('a variant field or relation with the name of one its base declares', () => {
  const nullableInt = (name: string) => field(name, 'pg/int4@1', { nullable: true });
  const user: ModelNode = {
    modelName: 'User',
    tableName: 'users',
    fields: [field('id')],
    id: { columns: ['id'] },
  };
  const toUser = (fieldName: string, parentTable: string, parentColumn: string) => ({
    fieldName,
    toModel: 'User',
    toTable: 'users',
    cardinality: 'N:1' as const,
    nullable: true,
    on: {
      parentTable,
      parentColumns: [parentColumn],
      childTable: 'users',
      childColumns: ['id'],
    },
  });
  const reviewerId = nullableInt('reviewerId');
  const base = {
    ...task([nullableInt('ownerId'), reviewerId]),
    relations: [toUser('owner', 'tasks', 'ownerId')],
  };
  const bug = (relation: string) => ({
    ...sharing('Bug', [reviewerId]),
    relations: [toUser(relation, 'tasks', 'reviewerId')],
  });
  const feature = (relation: string) =>
    linked([nullableInt('approverId')], {
      relations: [toUser(relation, 'features', 'approverId')],
    });

  it.each([
    ['a shared-table relation and a base relation', 'owner', bug('owner')],
    ['a shared-table relation and a base field', 'title', bug('title')],
    [
      'a shared-table field and a base field in another column',
      'title',
      sharing('Bug', [{ ...reviewerId, fieldName: 'title' }]),
    ],
    ['an own-table relation and a base relation', 'owner', feature('owner')],
    ['an own-table relation and a base field', 'title', feature('title')],
    ['an own-table field and a base relation', 'owner', ownTable([field('owner', 'pg/text@1')])],
  ])('is refused: %s', (_what, name, variant) => {
    expect(() => build(definitionOf([user, base, variant]))).toThrow(
      expect.objectContaining({
        code: 'CONTRACT.VARIANT_FIELD_DIFFERS_FROM_BASE',
        message: `Model "${variant.modelName}" declares "${name}", which is the name of a field or relation of its base model "Task". A variant inherits its base's fields and relations; remove "${name}" from "${variant.modelName}", or give it another name.`,
      }),
    );
  });

  it.each([
    ['shared-table', bug('reviewer')],
    ['own-table', feature('approver')],
  ])('accepts another name on a %s variant', (_what, variant) => {
    expect(() => accepted(definitionOf([user, base, variant]))).not.toThrow();
  });
});

describe('a reference to a field a variant restates', () => {
  type Uses = 'foreignKey' | 'relation';
  const uses: readonly Uses[] = ['foreignKey', 'relation'];
  const post = (
    model: string,
    table: string,
    column: string,
    codecId: string,
    by: Uses,
  ): ModelNode => ({
    modelName: 'Post',
    tableName: 'posts',
    fields: [field('id'), field('ref', codecId)],
    id: { columns: ['id'] },
    ...(by === 'foreignKey'
      ? {
          foreignKeys: [
            { columns: ['ref'], references: { model, table, columns: [column] }, constraint: true },
          ],
        }
      : {
          relations: [
            {
              fieldName: 'target',
              toModel: model,
              toTable: table,
              cardinality: 'N:1' as const,
              nullable: false,
              on: {
                parentTable: 'posts',
                parentColumns: ['ref'],
                childTable: table,
                childColumns: [column],
              },
            },
          ],
        }),
  });
  const refusal = (variant: string, fieldName: string) =>
    expect.objectContaining({
      code: 'CONTRACT.VARIANT_CONSTRAINT_ON_INHERITED_FIELD',
      message: `Model "Post" references field "${fieldName}" of model "${variant}", which "${variant}" restates and so inherits from its base model "Task". A reference to a field a variant inherits is not supported yet; reference "${fieldName}" of "Task" instead.`,
    });
  const feature = linked([field('title', 'pg/text@1'), field('priority')]);

  it.each(uses)('is refused for a field of an own-table variant, in a %s', (by) => {
    expect(() =>
      build(definitionOf([task(), feature, post('Feature', 'features', 'title', 'pg/text@1', by)])),
    ).toThrow(refusal('Feature', 'title'));
  });

  it.each(uses)('is refused for the base key of an own-table variant, in a %s', (by) => {
    expect(() =>
      build(definitionOf([task(), feature, post('Feature', 'features', 'id', 'pg/int4@1', by)])),
    ).toThrow(refusal('Feature', 'id'));
  });

  it.each(uses)('is refused for the base key of a shared-table variant, in a %s', (by) => {
    const bug = sharing('Bug', [field('id')]);
    expect(() =>
      build(definitionOf([task(), bug, post('Bug', 'tasks', 'id', 'pg/int4@1', by)])),
    ).toThrow(refusal('Bug', 'id'));
  });

  it('is refused in a foreign key of a table no model maps', () => {
    const { foreignKeys } = post('Feature', 'features', 'id', 'pg/int4@1', 'foreignKey');
    const definition = definitionOf([task(), feature], {
      tables: [
        {
          tableName: 'links',
          columns: [{ columnName: 'ref', descriptor: { codecId: 'pg/int4@1' }, nullable: false }],
          ...(foreignKeys === undefined ? {} : { foreignKeys }),
        },
      ],
    });
    expect(() => build(definition)).toThrow(
      expect.objectContaining({
        code: 'CONTRACT.VARIANT_CONSTRAINT_ON_INHERITED_FIELD',
        message: expect.stringContaining('Table "links" references field "id" of model "Feature"'),
      }),
    );
  });

  describe('when another namespace has a table or model of the same name', () => {
    const inAudit: ModelNode = {
      ...feature,
      namespaceId: 'audit',
      foreignKeys: (feature.foreignKeys ?? []).map((foreignKey) => ({
        ...foreignKey,
        references: { ...foreignKey.references, namespaceId: 'public' },
      })),
    };
    const namesake: ModelNode = {
      modelName: 'Feature',
      tableName: 'features',
      fields: [field('id'), field('title', 'pg/text@1')],
      id: { columns: ['id'] },
      uniques: [{ columns: ['title'] }],
    };
    const referencing = (
      model: string | undefined,
      namespaceId: string | undefined,
    ): ModelNode => ({
      ...post('Feature', 'features', 'title', 'pg/text@1', 'foreignKey'),
      foreignKeys: [
        {
          columns: ['ref'],
          references: {
            ...(model === undefined ? {} : { model }),
            table: 'features',
            columns: ['title'],
            ...(namespaceId === undefined ? {} : { namespaceId }),
          },
          constraint: true,
        },
      ],
    });
    const buildWith = (owner: ModelNode) =>
      accepted(definitionOf([task(), inAudit, namesake, owner]));

    it.each([
      ['a table with no namespace, which is in the default one', undefined, undefined],
      ['a table of the other namespace', undefined, 'public'],
      ['a model of the other namespace', 'Feature', 'public'],
    ])('accepts a foreign key to %s', (_what, model, namespaceId) => {
      expect(() => buildWith(referencing(model, namespaceId))).not.toThrow();
    });

    it.each([
      ['table', undefined],
      ['model', 'Feature'],
    ])("is refused in a foreign key to the variant's own %s", (_what, model) => {
      expect(() => buildWith(referencing(model, 'audit'))).toThrow(refusal('Feature', 'title'));
    });
  });

  it.each(uses)("accepts a shared-table variant's own column, in a %s", (by) => {
    const note = nullableText('note');
    const bug = sharing('Bug', [note]);
    expect(() =>
      accepted(definitionOf([task([note]), bug, post('Bug', 'tasks', 'note', 'pg/text@1', by)])),
    ).not.toThrow();
  });

  it('accepts the base key, referenced on the base', () => {
    const toBase = post('Task', 'tasks', 'id', 'pg/int4@1', 'relation');
    const bug = sharing('Bug', [field('severity')]);
    expect(() =>
      accepted(definitionOf([task([field('severity')]), feature, bug, toBase])),
    ).not.toThrow();
  });
});

describe('the base key an own-table variant restates', () => {
  const linkedFeature = linked([field('priority')]);
  const holdingKey: ModelNode = {
    ...linkedFeature,
    uniques: [{ columns: ['priority', 'id'] }],
    foreignKeys: [
      ...(linkedFeature.foreignKeys ?? []),
      {
        columns: ['id'],
        references: { model: 'Person', table: 'people', columns: ['id'] },
        constraint: true,
      },
    ],
  };
  const person = (relations: ModelNode['relations'] = []): ModelNode => ({
    modelName: 'Person',
    tableName: 'people',
    fields: [field('id')],
    id: { columns: ['id'] },
    relations,
  });

  it('is accepted in a unique constraint and a foreign key of the variant', () => {
    expect(() => accepted(definitionOf([task(), person(), holdingKey]))).not.toThrow();
  });

  it('is refused in a relation of the variant', () => {
    const variant: ModelNode = {
      ...holdingKey,
      relations: [
        {
          fieldName: 'person',
          toModel: 'Person',
          toTable: 'people',
          cardinality: 'N:1',
          nullable: false,
          on: {
            parentTable: 'features',
            parentColumns: ['id'],
            childTable: 'people',
            childColumns: ['id'],
          },
        },
      ],
    };
    expect(() => build(definitionOf([task(), person(), variant]))).toThrow(
      expect.objectContaining({
        code: 'CONTRACT.VARIANT_CONSTRAINT_ON_INHERITED_FIELD',
        message:
          'Model "Feature" restates field "id" of its base model "Task", so it inherits the field, but its relation "person" uses it. A relation of a variant cannot use a field it inherits yet; declare the relation on the base model, or use a field of the variant\'s own.',
      }),
    );
  });

  it('is refused in the other side of such a relation', () => {
    const owner = person([
      {
        fieldName: 'features',
        toModel: 'Feature',
        toTable: 'features',
        cardinality: '1:N',
        on: {
          parentTable: 'people',
          parentColumns: ['id'],
          childTable: 'features',
          childColumns: ['id'],
        },
      },
    ]);
    expect(() => build(definitionOf([task(), owner, holdingKey]))).toThrow(
      expect.objectContaining({
        code: 'CONTRACT.VARIANT_CONSTRAINT_ON_INHERITED_FIELD',
        message: expect.stringContaining('Model "Person" references field "id" of model "Feature"'),
      }),
    );
  });
});

describe('an optional relation of a variant over a required field', () => {
  const user: ModelNode = {
    modelName: 'User',
    tableName: 'users',
    fields: [field('id')],
    id: { columns: ['id'] },
  };
  const to = (toModel: string, toTable: string, table: string, column: string) => ({
    fieldName: 'related',
    toModel,
    toTable,
    cardinality: 'N:1' as const,
    nullable: true,
    on: {
      parentTable: table,
      parentColumns: [column],
      childTable: toTable,
      childColumns: ['id'],
    },
  });
  const keyToUser = (column: string, constraint = true) => ({
    columns: [column],
    references: { model: 'User', table: 'users', columns: ['id'] },
    constraint,
  });
  const sharingWith = (constraint: boolean): readonly ModelNode[] => [
    user,
    task([field('owner_id', 'pg/int4@1', { nullable: true })]),
    {
      ...sharing('Bug', [field('owner_id')]),
      relations: [to('User', 'users', 'tasks', 'owner_id')],
      foreignKeys: [keyToUser('owner_id', constraint)],
    },
  ];
  const sharingWithKeyOnBase = (constraint: boolean) => {
    const [, base, variant] = sharingWith(constraint);
    const { foreignKeys: _, ...withoutKey } = variant ?? sharing('Bug', []);
    return [
      user,
      { ...(base ?? task()), foreignKeys: [keyToUser('owner_id', constraint)] },
      withoutKey,
    ];
  };
  const ownTableWith = (constraint: boolean) => {
    const variant = linked([field('owner_id')]);
    return [
      user,
      task(),
      {
        ...variant,
        relations: [to('User', 'users', 'features', 'owner_id')],
        foreignKeys: [...(variant.foreignKeys ?? []), keyToUser('owner_id', constraint)],
      },
    ];
  };

  it.each([
    ['shares the table of its base', sharingWith(true), 'Bug'],
    ['shares the table of its base, which lists the key', sharingWithKeyOnBase(true), 'Bug'],
    ['has a table of its own', ownTableWith(true), 'Feature'],
  ])('is refused with a foreign key when the variant %s', (_, models, modelName) => {
    expect(() => build(definitionOf(models))).toThrow(
      expect.objectContaining({
        code: 'CONTRACT.RELATION_INVALID',
        message: expect.stringContaining(
          `Relation "${modelName}.related" is optional but every local field it joins on is required, and its foreign key guarantees the related row`,
        ),
      }),
    );
  });

  it('is refused over the key it joins its base on, which it inherits, with a foreign key or without', () => {
    const variant = { ...linked([]), relations: [to('User', 'users', 'features', 'id')] };
    const foreignKeys = [...(variant.foreignKeys ?? []), keyToUser('id')];
    for (const feature of [variant, { ...variant, foreignKeys }]) {
      expect(() => build(definitionOf([user, task(), feature]))).toThrow(
        'A relation of a variant cannot use a field it inherits yet',
      );
    }
  });

  it.each([
    ['shares the table of its base', sharingWith(false)],
    ['shares the table of its base, which lists the key', sharingWithKeyOnBase(false)],
    ['has a table of its own', ownTableWith(false)],
  ])('is accepted without a foreign key when the variant %s', (_, models) => {
    expect(() => build(definitionOf(models))).not.toThrow();
  });
});
