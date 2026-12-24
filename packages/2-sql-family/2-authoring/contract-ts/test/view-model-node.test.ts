import type { Contract } from '@internal/contract/types';
import type { SqlStorage } from '@internal/sql-contract/types';
import { describe, expect, it } from 'vitest';
import type {
  ContractDefinition,
  ModelNode,
  RelationNode,
  ViewModelNode,
} from '../src/contract-definition';
import { enumType, member } from '../src/enum-type';
import { build, definitionOf, field } from './table-node-helpers';

const text = { codecId: 'pg/text@1' } as const;
const Status = enumType('Status', text, member('Ready', 'ready'), member('Late', 'late'));

const stock: ModelNode = {
  modelName: 'Stock',
  tableName: 'stock',
  fields: [field('id')],
  id: { columns: ['id'] },
  relations: [
    {
      fieldName: 'metadata',
      toModel: 'Metadata',
      toTable: 'stock_metadata',
      cardinality: '1:1',
      nullable: true,
      on: {
        parentTable: 'stock',
        parentColumns: ['id'],
        childTable: 'stock_metadata',
        childColumns: ['stock_id'],
      },
    },
  ],
};

const toStock = (nullable: boolean): RelationNode => ({
  fieldName: 'stock',
  toModel: 'Stock',
  toTable: 'stock',
  cardinality: 'N:1',
  nullable,
  on: {
    parentTable: 'stock_metadata',
    parentColumns: ['stock_id'],
    childTable: 'stock',
    childColumns: ['id'],
  },
});

const metadata: ViewModelNode = {
  modelName: 'Metadata',
  viewName: 'stock_metadata',
  fields: [
    { ...field('stockId'), columnName: 'stock_id' },
    field('total', 'pg/numeric@1', { nullable: true }),
    field('price', 'pg/numeric@1', {
      descriptor: { codecId: 'pg/numeric@1', typeParams: { precision: 10, scale: 2 } },
    }),
    field('status', 'pg/text@1', { enumTypeHandle: Status }),
    field('tags', 'pg/text@1', { many: true, elementNullable: false }),
  ],
  uniqueKeys: [{ columns: ['stock_id'] }],
  relations: [toStock(false)],
};

const withView = (
  overrides: Partial<ViewModelNode> = {},
  rest: Partial<Omit<ContractDefinition, 'models'>> = {},
  models: readonly ModelNode[] = [stock],
): Contract<SqlStorage> =>
  build(
    definitionOf(models, {
      enums: { Status },
      viewModels: [{ ...metadata, ...overrides }],
      ...rest,
    }),
  );

const viewOf = (contract: Contract<SqlStorage>) =>
  JSON.parse(JSON.stringify(contract.storage.namespaces['public']?.entries.view ?? {}))
    .stock_metadata;

const invalid = (code: string, message: string) =>
  expect.objectContaining({ code, message: expect.stringContaining(message) });

describe('a view node', () => {
  it('is stored under the kind view, with no default, check or filled-in type parameter', () => {
    const contract = withView();
    expect(viewOf(contract)).toEqual({
      columns: {
        stock_id: { dataType: 'pg/int4', codecId: 'pg/int4@1', nullable: false, many: false },
        total: { dataType: 'pg/numeric', codecId: 'pg/numeric@1', nullable: true, many: false },
        price: {
          dataType: 'pg/numeric',
          codecId: 'pg/numeric@1',
          nullable: false,
          many: false,
          typeParams: { precision: 10, scale: 2 },
        },
        status: {
          dataType: 'pg/text',
          codecId: 'pg/text@1',
          nullable: false,
          many: false,
          valueSet: {
            plane: 'storage',
            entityKind: 'valueSet',
            namespaceId: 'public',
            entityName: 'Status',
          },
        },
        tags: {
          dataType: 'pg/text',
          codecId: 'pg/text@1',
          nullable: false,
          many: { elementNullable: false },
        },
      },
      uniqueKeys: [{ columns: ['stock_id'] }],
      control: 'external',
    });
    expect(Object.keys(contract.storage.namespaces['public']?.entries.table ?? {})).toEqual([
      'stock',
    ]);
  });

  it('gives its model the storage of a view, its relations and a root', () => {
    const contract = withView();
    expect(contract.domain.namespaces['public']?.models['Metadata']).toMatchObject({
      storage: {
        view: 'stock_metadata',
        namespaceId: 'public',
        fields: { stockId: { column: 'stock_id' }, total: { column: 'total' } },
      },
      fields: { status: { valueSet: { entityKind: 'enum', entityName: 'Status' } } },
      relations: {
        stock: {
          to: { namespace: 'public', model: 'Stock' },
          cardinality: 'N:1',
          nullable: false,
          on: { localFields: ['stockId'], targetFields: ['id'] },
        },
      },
    });
    expect(contract.domain.namespaces['public']?.models['Stock']?.relations).toEqual({
      metadata: {
        to: { namespace: 'public', model: 'Metadata' },
        cardinality: '1:1',
        nullable: true,
        on: { localFields: ['id'], targetFields: ['stockId'] },
      },
    });
    expect(contract.roots).toEqual({
      stock: { namespace: 'public', model: 'Stock' },
      stock_metadata: { namespace: 'public', model: 'Metadata' },
    });
  });

  it('stores the policy its author writes, and never the default of the contract', () => {
    expect(viewOf(withView({ control: 'observed' })).control).toBe('observed');
    const observed = withView({}, { defaultControlPolicy: 'observed' });
    expect(viewOf(observed).control).toBe('external');
    expect(observed.storage.storageHash).toBe(withView().storage.storageHash);
  });

  it('lies in the namespace it names', () => {
    const contract = withView({ namespaceId: 'reporting' });
    expect(Object.keys(contract.storage.namespaces['reporting']?.entries.view ?? {})).toEqual([
      'stock_metadata',
    ]);
    expect(contract.domain.namespaces['reporting']?.models['Metadata']?.storage).toMatchObject({
      view: 'stock_metadata',
      namespaceId: 'reporting',
    });
  });

  it('may have an optional relation over required fields', () => {
    const contract = withView({ relations: [toStock(true)] });
    expect(contract.domain.namespaces['public']?.models['Metadata']?.relations).toMatchObject({
      stock: { nullable: true },
    });
  });

  it('leaves the storage hash of a contract without views as it was', () => {
    const { relations: _, ...stockAlone } = stock;
    expect(build(definitionOf([stockAlone], { viewModels: [] })).storage.storageHash).toBe(
      build(definitionOf([stockAlone])).storage.storageHash,
    );
  });
});

describe('what a view node may not state', () => {
  it.each([
    ['id', { columns: ['stock_id'] }, 'name the columns that identify a row in uniqueKeys'],
    ['uniques', [{ columns: ['stock_id'] }], 'Prisma would create, enforce or write'],
    ['indexes', [], 'Prisma would create, enforce or write'],
    ['checks', [], 'Prisma would create, enforce or write'],
    ['foreignKeys', [], 'Prisma would create, enforce or write'],
    ['discriminator', { field: 'status' }, 'Prisma would create, enforce or write'],
    ['base', { namespace: 'public', model: 'Stock' }, 'Prisma would create, enforce or write'],
  ])('refuses "%s"', (property, value, why) => {
    const overrides: Record<string, unknown> = { [property]: value };
    expect(() => withView(overrides)).toThrow(
      invalid('CONTRACT.ARGUMENT_INVALID', `Model "Metadata" states "${property}"`),
    );
    expect(() => withView(overrides)).toThrow(why);
  });

  it.each([
    ['default', { kind: 'literal', value: 1 }],
    ['executionDefaults', { onCreate: { kind: 'generator', id: 'uuidv4' } }],
  ])('refuses "%s" on a field', (property, value) => {
    const id: Record<string, unknown> = { ...field('stock_id'), [property]: value };
    const definition: Record<string, unknown> = { fields: [id], relations: [], uniqueKeys: [] };
    expect(() => withView(definition, {}, [])).toThrow(
      invalid('CONTRACT.ARGUMENT_INVALID', `Field "Metadata.stock_id" states "${property}"`),
    );
  });

  it.each(['managed', 'tolerated'])('refuses the control policy %s', (control) => {
    expect(() => withView({ control })).toThrow(
      invalid('CONTRACT.ARGUMENT_INVALID', `the control policy "${control}"`),
    );
  });

  it.each([
    [
      'a property other than its columns',
      { columns: ['stock_id'], name: 'metadata_key' },
      'A unique key of model "Metadata" states "name"',
    ],
    ['no columns', { columns: [] }, 'A unique key of model "Metadata" has no columns'],
    [
      'a column no field maps',
      { columns: ['stock_id', 'stockId'] },
      'names column "stockId" of view "stock_metadata", which no field of the model maps',
    ],
  ])('refuses a unique key with %s', (_, key, message) => {
    const { relations: _relations, ...stockAlone } = stock;
    expect(() => withView({ uniqueKeys: [key], relations: [] }, {}, [stockAlone])).toThrow(
      invalid('CONTRACT.ARGUMENT_INVALID', message),
    );
  });

  it('refuses a row policy that a pack attaches to the view', () => {
    const attachedEntities = {
      public: { policy: { read_own: { kind: 'policy', tableName: 'stock_metadata' } } },
    };
    expect(() => withView({}, { attachedEntities })).toThrow(
      invalid(
        'CONTRACT.VALIDATION_FAILED',
        'policy "read_own" is declared on "stock_metadata", which is a view; only a table can have it',
      ),
    );
  });

  it('refuses the name of a table of its namespace, and of another view', () => {
    const { relations: _, ...stockAlone } = stock;
    expect(() => withView({ viewName: 'stock', relations: [] }, {}, [stockAlone])).toThrow(
      invalid('CONTRACT.NAME_DUPLICATE', 'but a table already has that name'),
    );
    const twice = { viewModels: [metadata, { ...metadata, modelName: 'Copy' }], enums: { Status } };
    expect(() => build(definitionOf([stock], twice))).toThrow(
      invalid('CONTRACT.NAME_DUPLICATE', 'but another view already has that name'),
    );
  });
});

describe('names that collide with a view node', () => {
  it('refuses the name of another model of its namespace', () => {
    const { relations: _, ...stockAlone } = stock;
    expect(() => withView({ modelName: 'Stock', relations: [] }, {}, [stockAlone])).toThrow(
      invalid('CONTRACT.NAME_DUPLICATE', 'another model of the contract has the same name'),
    );
  });

  it('refuses two fields on one column', () => {
    const fields = [field('id'), { ...field('copy'), columnName: 'id' }];
    expect(() => withView({ fields, relations: [], uniqueKeys: [] }, {}, [])).toThrow(
      invalid('CONTRACT.NAME_DUPLICATE', 'maps column "id" of view "stock_metadata"'),
    );
  });
});

describe('what a table may not do with a view', () => {
  const movement = (rest: Partial<ModelNode>): ModelNode => ({
    modelName: 'Movement',
    tableName: 'movement',
    fields: [field('stock_id')],
    ...rest,
  });
  const toMetadata = (constraint?: boolean) =>
    movement({
      foreignKeys: [
        {
          columns: ['stock_id'],
          references: { model: 'Metadata', table: 'stock_metadata', columns: ['stock_id'] },
          ...(constraint === undefined ? {} : { constraint }),
        },
      ],
    });

  it('refuses a foreign key to the view, and accepts one that is only a backing index', () => {
    expect(() => withView({}, {}, [stock, toMetadata()])).toThrow(
      invalid('CONTRACT.FOREIGN_KEY_INVALID', 'which is read from view "stock_metadata"'),
    );
    const contract = withView({}, {}, [stock, toMetadata(false)]);
    const table = contract.storage.namespaces['public']?.entries.table?.['movement'];
    expect(table?.foreignKeys).toEqual([]);
    expect(table?.indexes.map((index) => index.columns)).toEqual([['stock_id']]);
  });

  it('treats a foreign key that names the view by its table name, without a model, the same', () => {
    const byTable = (constraint: boolean) =>
      movement({
        foreignKeys: [
          {
            columns: ['stock_id'],
            references: { table: 'stock_metadata', columns: ['stock_id'] },
            constraint,
          },
        ],
      });
    const contract = withView({}, {}, [stock, byTable(false)]);
    const table = contract.storage.namespaces['public']?.entries.table?.['movement'];
    expect(table?.foreignKeys).toEqual([]);
    expect(table?.indexes.map((index) => index.columns)).toEqual([['stock_id']]);
    expect(() => withView({}, {}, [stock, byTable(true)])).toThrow(
      invalid('CONTRACT.FOREIGN_KEY_INVALID', 'which is read from view "stock_metadata"'),
    );
  });

  it('refuses a many-to-many relation through the view', () => {
    const through = movement({
      relations: [
        {
          fieldName: 'stocks',
          toModel: 'Stock',
          toTable: 'stock',
          cardinality: 'N:M',
          on: {
            parentTable: 'movement',
            parentColumns: ['stock_id'],
            childTable: 'stock_metadata',
            childColumns: ['stock_id'],
          },
          through: {
            table: 'stock_metadata',
            parentColumns: ['stock_id'],
            childColumns: ['total'],
          },
        },
      ],
    });
    expect(() => withView({}, {}, [stock, through])).toThrow(
      invalid('CONTRACT.RELATION_INVALID', 'The junction of a many-to-many relation is a table'),
    );
  });

  describe('a many-to-many relation to the view', () => {
    const link: ModelNode = {
      modelName: 'Link',
      tableName: 'link',
      fields: [field('from_id'), field('to_id')],
      id: { columns: ['from_id', 'to_id'] },
    };
    const linked = movement({
      id: { columns: ['stock_id'] },
      relations: [
        {
          fieldName: 'metadata',
          toModel: 'Metadata',
          toTable: 'stock_metadata',
          cardinality: 'N:M',
          on: {
            parentTable: 'movement',
            parentColumns: ['stock_id'],
            childTable: 'link',
            childColumns: ['from_id'],
          },
          through: { table: 'link', parentColumns: ['from_id'], childColumns: ['to_id'] },
        },
      ],
    });
    const linkedToView = (...uniqueKeys: { readonly columns: readonly string[] }[]) =>
      withView({ uniqueKeys, relations: [] }, {}, [{ ...stock, relations: [] }, link, linked]);

    it('joins the one column of its only unique key', () => {
      const contract = linkedToView({ columns: ['stock_id'] });
      expect(contract.domain.namespaces['public']?.models['Movement']?.relations).toMatchObject({
        metadata: { through: { childColumns: ['to_id'], targetColumns: ['stock_id'] } },
      });
    });

    it.each([
      ['a key on several columns', [{ columns: ['stock_id', 'total'] }]],
      ['several keys', [{ columns: ['stock_id'] }, { columns: ['total'] }]],
    ])('is refused for a view with %s, whose order means nothing', (_, keys) => {
      expect(() => linkedToView(...keys)).toThrow(
        invalid(
          'CONTRACT.RELATION_INVALID',
          'Many-to-many relation "Movement.metadata" goes to model "Metadata", which is read from view "stock_metadata"',
        ),
      );
    });
  });

  it('refuses a one-to-one relation to view columns that no unique key names', () => {
    expect(() => withView({ uniqueKeys: [] })).toThrow(
      invalid('CONTRACT.RELATION_INVALID', 'Relation "Stock.metadata" is one-to-one'),
    );
  });
});
