import { ContractValidationError } from '@internal/contract/contract-validation-error';
import { type ContractModel, crossRef, UNBOUND_NAMESPACE_ID } from '@internal/contract/types';
import { createContract } from '@repo/test-utils';
import { describe, expect, it } from 'vitest';
import { col, fk, pk, table } from '../src/factories';
import type { SqlStorage, StorageColumn } from '../src/types';
import { validateSqlContractFully, validateSqlFieldsAndVariantStorage } from '../src/validators';

const ns = UNBOUND_NAMESPACE_ID;
const int4 = () => col('pg/int4', 'pg/int4@1');
const text = (nullable = false) => col('pg/text', 'pg/text@1', nullable);

type FieldSpec = {
  readonly column: string;
  readonly codecId: string;
  readonly nullable?: boolean;
  readonly typeParams?: Record<string, unknown>;
  readonly many?: boolean;
  readonly enumName?: string;
};

function modelOf(
  tableName: string,
  fields: Record<string, FieldSpec>,
  polymorphism: Pick<ContractModel, 'discriminator' | 'variants' | 'base'> = {},
): ContractModel {
  return {
    storage: {
      table: tableName,
      namespaceId: ns,
      fields: Object.fromEntries(
        Object.entries(fields).map(([name, { column }]) => [name, { column }]),
      ),
    },
    fields: Object.fromEntries(
      Object.entries(fields).map(([name, { codecId, nullable, typeParams, many, enumName }]) => [
        name,
        {
          nullable: nullable ?? false,
          type: { kind: 'scalar', codecId, ...(typeParams === undefined ? {} : { typeParams }) },
          many: many === true ? { elementNullable: false } : false,
          ...(enumName === undefined
            ? {}
            : {
                valueSet: {
                  plane: 'domain',
                  entityKind: 'enum',
                  namespaceId: ns,
                  entityName: enumName,
                },
              }),
        },
      ]),
    ),
    relations: {},
    ...polymorphism,
  };
}

const taskFields = {
  id: { column: 'id', codecId: 'pg/int4@1' },
  title: { column: 'title', codecId: 'pg/text@1' },
  type: { column: 'type', codecId: 'pg/text@1' },
};

function task(variants: Record<string, string>, fields: Record<string, FieldSpec> = taskFields) {
  return modelOf('tasks', fields, {
    discriminator: { field: 'type' },
    variants: Object.fromEntries(
      Object.entries(variants).map(([value, model]) => [value, crossRef(model, ns)]),
    ),
  });
}

function variant(tableName: string, fields: Record<string, FieldSpec>) {
  return modelOf(tableName, fields, { base: crossRef('Task', ns) });
}

function contractOf(
  tables: Record<string, ReturnType<typeof table>>,
  models: Record<string, ContractModel>,
) {
  return createContract<SqlStorage>({
    storage: {
      namespaces: { [ns]: { id: ns, kind: 'test-sql-namespace', entries: { table: tables } } },
    },
    models,
  });
}

function tasksTable(extra: Record<string, StorageColumn> = {}, withKey = true) {
  return table(
    { id: int4(), title: text(), type: text(), ...extra },
    withKey ? { pk: pk('id') } : {},
  );
}

/** Structural validation, then the checks an application's own contract must pass. */
function validateSqlContract(contract: ReturnType<typeof contractOf>) {
  validateSqlFieldsAndVariantStorage(validateSqlContractFully(contract));
}

describe('a migration snapshot, which is history', () => {
  it('is read with a shape an application contract may not have', () => {
    const contract = contractOf(
      { tasks: tasksTable() },
      {
        Task: task({ bug: 'Bug' }),
        Bug: variant('tasks', { title: { column: 'title', codecId: 'pg/int4@1' } }),
      },
    );
    expect(() => validateSqlContractFully(contract)).not.toThrow();
    expect(() => validateSqlFieldsAndVariantStorage(contract)).toThrow(ContractValidationError);
  });
});

describe('a field and its column', () => {
  it('validates when the field has its column codec', () => {
    const contract = contractOf({ tasks: tasksTable() }, { Task: modelOf('tasks', taskFields) });
    expect(() => validateSqlContract(contract)).not.toThrow();
  });

  it('is refused when the field codec differs from its column codec', () => {
    const contract = contractOf(
      { tasks: tasksTable() },
      {
        Task: modelOf('tasks', { ...taskFields, title: { column: 'title', codecId: 'pg/int4@1' } }),
      },
    );
    expect(() => validateSqlContract(contract)).toThrow(
      new ContractValidationError(
        'Model "unbound:Task" field "title" has type "pg/int4@1", but its column "title" of table "unbound.tasks" has type "pg/text@1". A field has the type of its column.',
        'storage',
        { modelName: 'Task', fieldName: 'title', columnName: 'title' },
      ),
    );
  });

  const varcharTable = () =>
    table(
      {
        id: int4(),
        code: {
          codecId: 'pg/varchar@1',
          dataType: 'pg/varchar',
          nullable: false,
          many: false,
          typeParams: { length: 10 },
        },
      },
      { pk: pk('id') },
    );

  it('validates a field that states no type parameters, which takes its column type parameters', () => {
    const contract = contractOf(
      { tasks: varcharTable() },
      {
        Task: modelOf('tasks', {
          id: { column: 'id', codecId: 'pg/int4@1' },
          code: { column: 'code', codecId: 'pg/varchar@1' },
        }),
      },
    );
    expect(() => validateSqlContract(contract)).not.toThrow();
  });

  it('is refused when the field type parameters differ from its column type parameters', () => {
    const contract = contractOf(
      { tasks: varcharTable() },
      {
        Task: modelOf('tasks', {
          id: { column: 'id', codecId: 'pg/int4@1' },
          code: { column: 'code', codecId: 'pg/varchar@1', typeParams: { length: 20 } },
        }),
      },
    );
    expect(() => validateSqlContract(contract)).toThrow(
      new ContractValidationError(
        'Model "unbound:Task" field "code" has type "pg/varchar@1" {"length":20}, but its column "code" of table "unbound.tasks" has type "pg/varchar@1" {"length":10}. A field has the type of its column.',
        'storage',
        { modelName: 'Task', fieldName: 'code', columnName: 'code' },
      ),
    );
  });
});

describe('a variant field that restates a base field', () => {
  it('is refused when a variant field has the name of a base field', () => {
    const contract = contractOf(
      { tasks: tasksTable() },
      {
        Task: task({ bug: 'Bug' }),
        Bug: variant('tasks', { title: { column: 'title', codecId: 'pg/text@1' } }),
      },
    );
    expect(() => validateSqlContract(contract)).toThrow(
      new ContractValidationError(
        'Variant model "unbound:Bug" field "title" has the name of a field or relation of its base model "unbound:Task". A variant inherits every field and relation of its base; remove it from the variant, or give it another name.',
        'domain',
        { modelName: 'Bug', baseModelName: 'Task', fieldName: 'title' },
      ),
    );
  });

  it('is refused when a shared-table variant field maps a column a base field maps', () => {
    const contract = contractOf(
      { tasks: tasksTable() },
      {
        Task: task({ bug: 'Bug' }),
        Bug: variant('tasks', { heading: { column: 'title', codecId: 'pg/text@1' } }),
      },
    );
    expect(() => validateSqlContract(contract)).toThrow(
      new ContractValidationError(
        'Variant model "unbound:Bug" field "heading" maps column "title" of table "unbound.tasks", which field "title" of its base model "unbound:Task" maps. Give the variant field a column of its own.',
        'storage',
        { modelName: 'Bug', baseModelName: 'Task', fieldName: 'heading' },
      ),
    );
  });

  it('validates an own-table variant field whose column has the name of a base column', () => {
    const contract = contractOf(
      {
        tasks: tasksTable(),
        features: table(
          { id: int4(), title: int4() },
          { pk: pk('id'), fks: [fk('features', ['id'], 'tasks', ['id'])] },
        ),
      },
      {
        Task: task({ feature: 'Feature' }),
        Feature: variant('features', { heading: { column: 'title', codecId: 'pg/int4@1' } }),
      },
    );
    expect(() => validateSqlContract(contract)).not.toThrow();
  });
});

describe('a column two shared-table variants map', () => {
  it('validates when both give it one type', () => {
    const contract = contractOf(
      { tasks: tasksTable({ note: text(true) }) },
      {
        Task: task({ bug: 'Bug', chore: 'Chore' }),
        Bug: variant('tasks', { note: { column: 'note', codecId: 'pg/text@1' } }),
        Chore: variant('tasks', { note: { column: 'note', codecId: 'pg/text@1', nullable: true } }),
      },
    );
    expect(() => validateSqlContract(contract)).not.toThrow();
  });

  it('is refused when the variants give it different codecs, naming both', () => {
    const contract = contractOf(
      { tasks: tasksTable({ note: text(true) }) },
      {
        Task: task({ bug: 'Bug', chore: 'Chore' }),
        Bug: variant('tasks', { note: { column: 'note', codecId: 'pg/text@1' } }),
        Chore: variant('tasks', { remark: { column: 'note', codecId: 'pg/int4@1' } }),
      },
    );
    expect(() => validateSqlContract(contract)).toThrow(
      new ContractValidationError(
        'Variant models "unbound:Bug" and "unbound:Chore" share table "unbound.tasks" and give its column "note" different types: field "note" has type "pg/text@1", and field "remark" has type "pg/int4@1". A column has one type.',
        'storage',
        { modelName: 'Chore', otherModelName: 'Bug', columnName: 'note' },
      ),
    );
  });
});

describe('a variant with its own table', () => {
  it('is refused when a field maps the column of the base key, which it joins on', () => {
    const contract = contractOf(
      { tasks: tasksTable(), features: table({ id: int4() }, { pk: pk('id') }) },
      {
        Task: task({ feature: 'Feature' }),
        Feature: variant('features', { key: { column: 'id', codecId: 'pg/int4@1' } }),
      },
    );
    expect(() => validateSqlContract(contract)).toThrow(
      new ContractValidationError(
        'Variant model "unbound:Feature" field "key" maps column "id" of table "unbound.features", which holds the key of its base model "unbound:Task" that the table joins on. A variant inherits that key; remove the field from the variant, or give it a column of its own.',
        'storage',
        { modelName: 'Feature', baseModelName: 'Task', fieldName: 'key' },
      ),
    );
  });

  it.each([
    [
      'has no primary key',
      table({ id: int4(), priority: int4() }),
      'its primary key is not the key of table "unbound.tasks", "id"',
    ],
    [
      'has another primary key',
      table(
        { id: int4(), priority: int4() },
        { pk: pk('priority'), fks: [fk('features', ['id'], 'tasks', ['id'])] },
      ),
      'its primary key is not the key of table "unbound.tasks", "id"',
    ],
    [
      'has no foreign key to its base',
      table({ id: int4(), priority: int4() }, { pk: pk('id') }),
      'it has no foreign key on "id" to the key of table "unbound.tasks"',
    ],
    [
      'has a foreign key to its base on another column',
      table(
        { id: int4(), priority: int4() },
        { pk: pk('id'), fks: [fk('features', ['priority'], 'tasks', ['id'])] },
      ),
      'it has no foreign key on "id" to the key of table "unbound.tasks"',
    ],
  ])('is refused when its table %s', (_what, features, lacks) => {
    const contract = contractOf(
      { tasks: tasksTable(), features },
      {
        Task: task({ feature: 'Feature' }),
        Feature: variant('features', { priority: { column: 'priority', codecId: 'pg/int4@1' } }),
      },
    );
    expect(() => validateSqlContract(contract)).toThrow(
      new ContractValidationError(
        `Variant model "unbound:Feature" has table "unbound.features" of its own, but ${lacks}, so its rows are not joined to those of its base model "unbound:Task".`,
        'storage',
        { modelName: 'Feature', baseModelName: 'Task' },
      ),
    );
  });

  it('is refused when its base table has no primary key', () => {
    const contract = contractOf(
      {
        tasks: tasksTable({}, false),
        features: table({ priority: int4() }),
      },
      {
        Task: task({ feature: 'Feature' }),
        Feature: variant('features', { priority: { column: 'priority', codecId: 'pg/int4@1' } }),
      },
    );
    expect(() => validateSqlContract(contract)).toThrow(
      new ContractValidationError(
        'Variant model "unbound:Feature" has table "unbound.features" of its own, but table "unbound.tasks" of its base model "unbound:Task" has no primary key to join its rows on.',
        'storage',
        { modelName: 'Feature', baseModelName: 'Task' },
      ),
    );
  });
});

describe('autoincrement on a shared-table variant', () => {
  it('is refused on a column only the variant maps', () => {
    const contract = contractOf(
      {
        tasks: tasksTable({
          seq: {
            codecId: 'pg/int4@1',
            dataType: 'pg/int4',
            nullable: true,
            many: false,
            default: { kind: 'function', expression: 'autoincrement()' },
          },
        }),
      },
      {
        Task: task({ bug: 'Bug' }),
        Bug: variant('tasks', { seq: { column: 'seq', codecId: 'pg/int4@1' } }),
      },
    );
    expect(() => validateSqlContract(contract)).toThrow(
      new ContractValidationError(
        'Variant model "unbound:Bug" field "seq" maps column "seq" of table "unbound.tasks", which it shares with its base model "unbound:Task", and the column has an autoincrement() default. The column holds null for the rows of other variants, which a sequence-backed column cannot; declare the field on the base model, or give the variant a table of its own.',
        'storage',
        { modelName: 'Bug', baseModelName: 'Task', fieldName: 'seq' },
      ),
    );
  });
});

describe('the types a hand-written contract gives fields and columns', () => {
  it('refuses a list field on a column that holds one value', () => {
    const contract = contractOf(
      { tasks: tasksTable() },
      {
        Task: modelOf('tasks', {
          ...taskFields,
          title: { column: 'title', codecId: 'pg/text@1', many: true },
        }),
      },
    );
    expect(() => validateSqlFieldsAndVariantStorage(contract)).toThrow(
      'Model "unbound:Task" field "title" has type a list of "pg/text@1", but its column "title" of table "unbound.tasks" has type "pg/text@1". A field has the type of its column.',
    );
  });

  it('refuses two shared-table variants that map one column as a list and as one value', () => {
    const contract = contractOf(
      { tasks: tasksTable({ tags: text(true) }) },
      {
        Task: task({ bug: 'Bug', chore: 'Chore' }),
        Bug: variant('tasks', { tags: { column: 'tags', codecId: 'pg/text@1', many: true } }),
        Chore: variant('tasks', { tag: { column: 'tags', codecId: 'pg/text@1' } }),
      },
    );
    expect(() => validateSqlFieldsAndVariantStorage(contract)).toThrow(
      'field "tags" has type a list of "pg/text@1", and field "tag" has type "pg/text@1". A column has one type.',
    );
  });

  it('refuses two shared-table variants that type one column by different enums', () => {
    const contract = contractOf(
      { tasks: tasksTable({ level: text(true) }) },
      {
        Task: task({ bug: 'Bug', chore: 'Chore' }),
        Bug: variant('tasks', {
          level: { column: 'level', codecId: 'pg/text@1', enumName: 'Severity' },
        }),
        Chore: variant('tasks', {
          effort: { column: 'level', codecId: 'pg/text@1', enumName: 'Effort' },
        }),
      },
    );
    expect(() => validateSqlFieldsAndVariantStorage(contract)).toThrow(
      'field "level" has type "pg/text@1" of enum "Severity", and field "effort" has type "pg/text@1" of enum "Effort". A column has one type.',
    );
  });

  it('refuses a variant relation with the name of a base field', () => {
    const bug = variant('tasks', {});
    const contract = contractOf(
      { tasks: tasksTable() },
      {
        Task: task({ bug: 'Bug' }),
        Bug: {
          ...bug,
          relations: {
            title: {
              to: crossRef('Task', ns),
              cardinality: 'N:1',
              nullable: false,
              on: { localFields: ['id'], targetFields: ['id'] },
            },
          },
        },
      },
    );
    expect(() => validateSqlFieldsAndVariantStorage(contract)).toThrow(
      'Variant model "unbound:Bug" field "title" has the name of a field or relation of its base model "unbound:Task".',
    );
  });
});
