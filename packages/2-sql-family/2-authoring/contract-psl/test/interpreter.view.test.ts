/** A model with `@@view`: what it stores, what it may not state, and where each refusal is reported. */
import type { Contract } from '@internal/contract/types';
import type { AuthoringContributions } from '@internal/framework-components/authoring';
import type { PslBlockSpecDescriptor } from '@internal/psl-parser';
import {
  entityRef,
  fieldRef,
  list,
  modelAttribute,
  optional,
  structBlock,
} from '@internal/psl-parser';
import type { SqlStorage } from '@internal/sql-contract/types';
import { validateSqlContractFully } from '@internal/sql-contract/validators';
import { InvariantError } from '@internal/utils/invariant-error';
import { describe, expect, it } from 'vitest';
import { createTestSqlNamespace } from '../../../1-core/contract/test/test-support';
import { sqlAttributeSpecs } from '../src/sql-attribute-specs';
import { fixtureInterpreterTypes } from './fixture-codec-descriptors';
import { fixtureGeneratorFunctions } from './fixture-generator-functions';
import {
  createBuiltinLikeControlMutationDefaults,
  fixturePostgresTypeNamespace,
  interpretSqlContract,
  postgresNativeScalarTypeDescriptors,
  postgresTarget,
} from './fixtures';

const contributions: AuthoringContributions = {
  type: fixturePostgresTypeNamespace,
  valueObjectStorageType: 'Jsonb',
  entityTypes: {
    guard: {
      kind: 'entity',
      discriminator: 'guard',
      output: { factory: (block: { readonly name: string }) => ({ name: block.name }) },
    },
  },
  pslBlockDescriptors: {
    guard: {
      kind: 'pslBlock',
      keyword: 'guard',
      discriminator: 'guard',
      name: { required: true },
      spec: () =>
        structBlock({
          parameters: {
            target: { type: optional(entityRef({ kind: 'model' })), documentation: 'The model.' },
          },
        }),
      requiresModelAttribute: { parameter: 'target', attribute: 'guarded' },
    } satisfies PslBlockSpecDescriptor,
  },
  modelAttributes: {
    guarded: {
      kind: 'modelAttribute',
      attribute: 'guarded',
      spec: () => modelAttribute('guarded', { documentation: 'Guards the table.' }),
      lower: (_parsed: unknown, ctx) => ({ key: ctx.storageName, entity: { name: ctx.modelName } }),
    },
  },
};

function interpret(
  schema: string,
  authoringContributions = contributions,
  spaces: Readonly<Record<string, Contract>> = {},
) {
  return interpretSqlContract(schema, {
    target: postgresTarget,
    scalarColumnDescriptors: postgresNativeScalarTypeDescriptors,
    authoringContributions,
    composedExtensions: Object.keys(spaces),
    composedExtensionContracts: new Map(Object.entries(spaces)),
    createNamespace: createTestSqlNamespace,
    ...fixtureInterpreterTypes,
    requiredCapabilities: ['db.checkConstraint', 'db.scalarList'],
    controlMutationDefaults: createBuiltinLikeControlMutationDefaults(),
    generatorFunctions: fixtureGeneratorFunctions,
  });
}

function contractOf(schema: string): Contract<SqlStorage> {
  const result = interpret(schema);
  if (!result.ok) throw new InvariantError(JSON.stringify(result.failure.diagnostics, null, 2));
  return validateSqlContractFully<Contract<SqlStorage>>(JSON.parse(JSON.stringify(result.value)));
}

/** Each diagnostic with the text of the schema it points at. */
function refusalsOf(schema: string, authoringContributions = contributions) {
  const result = interpret(schema, authoringContributions);
  if (result.ok) return [];
  return result.failure.diagnostics.map(({ code, message, span }) => ({
    code,
    message,
    at: span === undefined ? undefined : schema.slice(span.start.offset, span.end.offset),
  }));
}

const CUSTOMER = `model Customer {
  id Int @id
  totals Totals?
}
`;

const TOTALS = `model Totals {
  customerId Int       @unique @map("customer_id")
  orders     BigInt
  spent      Decimal?
  customer   Customer? @relation(fields: [customerId], references: [id])

  @@map("customer_totals")
  @@view
}
`;

const entriesOf = (contract: Contract<SqlStorage>, namespace = 'public') =>
  JSON.parse(JSON.stringify(contract.storage.namespaces[namespace]?.entries));

describe('a model with @@view', () => {
  it('is read from a view, with its columns, unique keys and policy', () => {
    const contract = contractOf(CUSTOMER + TOTALS);
    expect(entriesOf(contract).view).toEqual({
      customer_totals: {
        columns: {
          customer_id: expect.objectContaining({ codecId: 'pg/int4@1', nullable: false }),
          orders: expect.objectContaining({ codecId: 'pg/int8@1', nullable: false }),
          spent: expect.objectContaining({ nullable: true }),
        },
        uniqueKeys: [{ columns: ['customer_id'] }],
        control: 'external',
      },
    });
    expect(Object.keys(entriesOf(contract).table)).toEqual(['Customer']);
    expect(contract.domain.namespaces['public']?.models['Totals']?.storage).toEqual({
      view: 'customer_totals',
      namespaceId: 'public',
      fields: {
        customerId: { column: 'customer_id' },
        orders: { column: 'orders' },
        spent: { column: 'spent' },
      },
    });
    expect(contract.roots).toEqual({
      Customer: { namespace: 'public', model: 'Customer' },
      customer_totals: { namespace: 'public', model: 'Totals' },
    });
  });

  it('relates to a table without a foreign key, optional over a required field', () => {
    const { models } = contractOf(CUSTOMER + TOTALS).domain.namespaces['public'] ?? {};
    expect(models?.['Totals']?.relations).toEqual({
      customer: {
        to: { namespace: 'public', model: 'Customer' },
        cardinality: 'N:1',
        nullable: true,
        on: { localFields: ['customerId'], targetFields: ['id'] },
      },
    });
    expect(models?.['Customer']?.relations).toEqual({
      totals: {
        to: { namespace: 'public', model: 'Totals' },
        cardinality: '1:1',
        nullable: true,
        on: { localFields: ['id'], targetFields: ['customerId'] },
      },
    });
  });

  it('gives a table no foreign key and no index for its relation to a view, and keeps those to a table', () => {
    const contract = contractOf(`model Movement {
  id      Int   @id
  stockId Int
  stock   Stock @relation(fields: [stockId], references: [id])
  total   Total @relation(fields: [stockId], references: [stockId])
}

model Stock {
  id        Int        @id
  movements Movement[]
}

model Total {
  stockId   Int        @unique
  movements Movement[]

  @@view
}
`);
    const { foreignKeys, indexes } = entriesOf(contract).table.Movement;
    expect(foreignKeys).toHaveLength(1);
    expect(foreignKeys[0].target.tableName).toBe('Stock');
    expect(indexes).toHaveLength(1);
    expect(
      contract.domain.namespaces['public']?.models['Movement']?.relations['total'],
    ).toMatchObject({ nullable: false });
  });

  it('takes the policy observed and a schema, and the model name without @@map', () => {
    const contract = contractOf(
      'namespace reports {\n  model Yearly {\n    year Int\n    @@view\n    @@control(observed)\n  }\n}\n',
    );
    expect(entriesOf(contract, 'reports').view).toEqual({
      Yearly: { columns: { year: expect.anything() }, control: 'observed' },
    });
  });

  it('keeps list and value object fields, without a check', () => {
    const contract = contractOf(`type Address {
  city String
}

model Totals {
  products String?[]
  address  Address?

  @@view
}
`);
    const { columns } = entriesOf(contract).view.Totals;
    expect(columns.products.many).toEqual({ elementNullable: true });
    expect(columns.address.nullable).toBe(true);
  });

  it('takes @@view from a mixin', () => {
    const contract = contractOf(
      'model mixin Computed {\n  total Int\n  @@view\n}\n\nmodel Totals {\n  +Computed\n}\n',
    );
    expect(Object.keys(entriesOf(contract).view)).toEqual(['Totals']);
  });
});

describe("a relation into an extension's contract", () => {
  const spaces = { acme: contractOf(CUSTOMER + TOTALS) };
  const relationTo = (target: string, attributes: string, argument = '') => `model Local {
  id     Int @id
  ref    Int
  target acme:public.${target}? @relation(fields: [ref], references: [${target === 'Totals' ? 'customerId' : 'id'}]${argument})
${attributes}
}
`;

  it.each([
    ['to a view', relationTo('Totals', ''), 'table'],
    ['from a view', relationTo('Customer', '  @@view').replace(' @id', ''), 'view'],
  ])('has no foreign key %s, and may be optional over a required field', (_, schema, kind) => {
    const result = interpret(schema, contributions, spaces);
    expect(result.ok ? [] : result.failure.diagnostics).toEqual([]);
    if (!result.ok) return;
    const { entries } = JSON.parse(JSON.stringify(result.value.storage.namespaces['public']));
    expect(entries[kind].Local.foreignKeys ?? []).toEqual([]);
    expect(
      result.value.domain.namespaces['public']?.models['Local']?.relations['target'],
    ).toMatchObject({ nullable: true, to: { space: 'acme' } });
  });

  it('refuses the arguments of a foreign key on one to a view', () => {
    const result = interpret(
      relationTo('Totals', '', ', onDelete: Cascade'),
      contributions,
      spaces,
    );
    expect(result).toMatchObject({
      ok: false,
      failure: { diagnostics: [{ code: 'PSL_NOT_ALLOWED_ON_VIEW' }] },
    });
  });
});

describe('a many-to-many relation to a view', () => {
  const reading = (attribute = '@@id([customerId, year, region])') => `model Reading {
  customerId Int
  year       Int
  region     String
  customer   Customer @relation(fields: [customerId], references: [id])
  report     Yearly   @relation(fields: [year, region], references: [year, region])

  ${attribute}
}
`;
  const schema = `model Customer {
  id      Int      @id
  reports Yearly[]
}

model Yearly {
  year      Int
  region    String
  customers Customer[]

  @@unique([region, year])
  @@view
}
`;

  it("joins the view's columns that the junction's relation names, in both directions", () => {
    const { models } = contractOf(schema + reading()).domain.namespaces['public'] ?? {};
    expect(models?.['Customer']?.relations['reports']).toEqual({
      to: { namespace: 'public', model: 'Yearly' },
      cardinality: 'N:M',
      on: { localFields: ['id'], targetFields: ['customerId'] },
      through: {
        table: 'Reading',
        namespaceId: 'public',
        parentColumns: ['customerId'],
        childColumns: ['year', 'region'],
        targetColumns: ['year', 'region'],
      },
    });
    expect(models?.['Yearly']?.relations['customers']).toEqual({
      to: { namespace: 'public', model: 'Customer' },
      cardinality: 'N:M',
      on: { localFields: ['year', 'region'], targetFields: ['year', 'region'] },
      through: {
        table: 'Reading',
        namespaceId: 'public',
        parentColumns: ['year', 'region'],
        childColumns: ['customerId'],
        targetColumns: ['id'],
      },
    });
  });

  it('may share a field between the two relations of the junction, as nothing is written through it', () => {
    const { models } =
      contractOf(`model Author {
  id         Int      @id
  favourites Totals[]
}

model Totals {
  authorId Int
  country  String
  @@unique([authorId, country])
  @@view
}

model Favourite {
  authorId Int
  country  String
  author   Author @relation(fields: [authorId], references: [id])
  totals   Totals @relation(fields: [authorId, country], references: [authorId, country])

  @@id([authorId, country])
}
`).domain.namespaces['public'] ?? {};
    expect(models?.['Author']?.relations['favourites']).toMatchObject({
      cardinality: 'N:M',
      through: {
        parentColumns: ['authorId'],
        childColumns: ['authorId', 'country'],
        targetColumns: ['authorId', 'country'],
      },
    });
  });

  it('is refused when its list would become a copy of another list, and accepted with a name', () => {
    const named = (list: string, junction: string) => `model Author {
  id         Int      @id
  totals     Totals[]
  favourites Totals[] ${list}
}

model Totals {
  authorId Int
  country  String
  author   Author @relation(fields: [authorId], references: [id])
  @@view
}

model Favourite {
  authorId Int
  ofAuthor Int
  country  String
  author   Author @relation(${junction}fields: [authorId], references: [id])
  totals   Totals @relation(fields: [ofAuthor, country], references: [authorId, country])

  @@id([authorId, ofAuthor, country])
}
`;
    expect(refusalsOf(named('', ''))).toEqual([
      {
        code: 'PSL_AMBIGUOUS_BACKRELATION',
        message:
          'Relation fields "Author.totals" and "Author.favourites" are both the other side of "Totals.author", so they would hold the same rows. If one of them is a many-to-many relation, give that field and the relation from its junction model "Favourite" to "Author" the same name, with @relation("..."). Otherwise remove one of the two.',
        at: 'favourites Totals[]',
      },
    ]);
    const listFirst = named('', '').replace(
      '  totals     Totals[]\n  favourites Totals[] \n',
      '  favourites Totals[]\n  totals     Totals[]\n',
    );
    expect(refusalsOf(listFirst)).toMatchObject([
      {
        message: expect.stringContaining(
          'If one of them is a many-to-many relation, give that field',
        ),
        at: 'totals     Totals[]',
      },
    ]);
    const { models } =
      contractOf(named('@relation("Favourites")', '"Favourites", ')).domain.namespaces['public'] ??
      {};
    expect(models?.['Author']?.relations).toMatchObject({
      totals: { cardinality: '1:N' },
      favourites: { cardinality: 'N:M' },
    });
  });

  it('is refused when the junction is a view', () => {
    const refusals = refusalsOf(schema + reading('@@view'));
    expect(refusals).toHaveLength(2);
    expect(refusals[0]).toEqual({
      code: 'PSL_JUNCTION_IS_VIEW',
      message:
        'Relation field "Customer.reports" goes through model "Reading", which is read from a view. The junction of a many-to-many relation is a table, because connecting two rows writes to it.',
      at: 'reports Yearly[]',
    });
  });
});

const view = (body: string) =>
  `model Totals {\n  key Int\n${body}\n  @@map("totals")\n  @@view\n}\n`;
const NOT_ALLOWED = 'PSL_NOT_ALLOWED_ON_VIEW';

describe('what a view may not state', () => {
  const model = 'Model "Totals" is read from the view "totals", so';
  const field = 'Field "Totals.at" belongs to a model read from the view "totals", so';

  it.each([
    [
      '@@id([key])',
      `${model} it can't have @@id. A view has no primary key. If the fields identify a row, write @@unique([...]) instead.`,
    ],
    [
      '@@index([key])',
      `${model} it can't have @@index. Prisma creates nothing for a view. Remove it. To index a materialized view, write CREATE INDEX beside the SQL of the view in a migration. To say that rows are unique, write @unique on a field, or @@unique([...]).`,
    ],
    [
      '@@check(expression: sql`key > 0`, name: "positive")',
      `${model} it can't have @@check. Prisma creates nothing for a view. Remove it.`,
    ],
    [
      '@@discriminator(key)',
      `${model} it can't have @@discriminator. A view takes no part in inheritance. Remove it.`,
    ],
    ['@@guarded', `${model} it can't have @@guarded. Only a table can. Remove it.`],
    [
      '@@control(managed)',
      `${model} it can't have the control policy "managed". Prisma never creates or changes a view. Write @@control(observed), or leave @@control out for "external".`,
    ],
    [
      '@@control(tolerated)',
      `${model} it can't have the control policy "tolerated". Prisma never creates or changes a view. Write @@control(observed), or leave @@control out for "external".`,
    ],
  ])('refuses %s', (attribute, message) => {
    expect(refusalsOf(view(`  ${attribute}`))).toEqual([
      { code: NOT_ALLOWED, message, at: attribute },
    ]);
  });

  it.each([
    [
      'at Int @id',
      '@id',
      `${field} it can't have @id. A view has no primary key. If the field identifies a row, write @unique instead.`,
    ],
    [
      'at Int? @id',
      '@id',
      `${field} it can't have @id. A view has no primary key. If the field identifies a row, write @unique instead.`,
    ],
    [
      'at Int @default(1)',
      '@default(1)',
      `${field} it can't have @default. A view is never written. Remove it.`,
    ],
    [
      'at DateTime @onCreate(now())',
      '@onCreate(now())',
      `${field} it can't have @onCreate. A view is never written. Remove it.`,
    ],
    [
      'at DateTime @onUpdate(now())',
      '@onUpdate(now())',
      `${field} it can't have @onUpdate. A view is never written. Remove it.`,
    ],
    [
      'at Int @unique(map: "at_key")',
      'map: "at_key"',
      `${field} its @unique can't have \`map\`. A view has no constraint that could have a name. Remove it.`,
    ],
  ])('refuses %s', (line, at, message) => {
    expect(refusalsOf(view(`  ${line}`))).toEqual([{ code: NOT_ALLOWED, message, at }]);
  });

  it('refuses a name for @@unique', () => {
    expect(refusalsOf(view('  @@unique([key], map: "k")'))).toEqual([
      {
        code: NOT_ALLOWED,
        message: `${model} its @@unique can't have \`map\`. A view has no constraint that could have a name. Remove it.`,
        at: 'map: "k"',
      },
    ]);
  });

  it('says of @updatedAt that a view is not written, instead of what replaced it', () => {
    expect(refusalsOf(view('  at DateTime @updatedAt'))).toEqual([
      {
        code: 'PSL_UNSUPPORTED_FIELD_ATTRIBUTE',
        message:
          'Field "Totals.at" uses unsupported attribute "@updatedAt". Remove it if @@view declares a database view, which is never written. Otherwise: Use @onCreate(now()) @onUpdate(now()), or type the field temporal.UpdatedAt.',
        at: '@updatedAt',
      },
    ]);
  });

  it('refuses a type that brings a default or a generated value', () => {
    const types = 'types {\n  One = Int @default(1)\n  Stamp = DateTime @onUpdate(now())\n}\n';
    expect(refusalsOf(types + view('  one One\n  at Stamp'))).toEqual([
      {
        code: NOT_ALLOWED,
        message:
          'Field "Totals.one" belongs to a model read from the view "totals", so it can\'t have the type "One", which sets a default. A view is never written. Give the field a type without one.',
        at: 'one One',
      },
      {
        code: NOT_ALLOWED,
        message: `${field} it can't have the type "Stamp", which generates a value. A view is never written. Give the field a type without one.`,
        at: 'at Stamp',
      },
    ]);
  });

  it('refuses a second key on the same fields, and a second field on one column', () => {
    expect(
      refusalsOf(
        view('  other Int @map("key")\n  a Int\n  b Int\n  @@unique([a, b])\n  @@unique([b, a])'),
      ),
    ).toEqual([
      {
        code: 'PSL_DUPLICATE_STORED_NAME',
        message:
          'Fields "Totals.key" and "Totals.other" both read the column "key" of the view "totals". Give each field its own column with @map, or remove one of them.',
        at: '@map("key")',
      },
      {
        code: NOT_ALLOWED,
        message: `${model} it can't state a unique key twice. The order of the fields means nothing. Remove @@unique([b, a]).`,
        at: '@@unique([b, a])',
      },
    ]);
  });

  it('refuses arguments of @@view, and a second @@view', () => {
    expect(refusalsOf('model Totals {\n  key Int\n  @@view("totals")\n}\n')).toEqual([
      {
        code: NOT_ALLOWED,
        message:
          '@@view on model "Totals" takes no arguments. Name the view in @@map, as in @@map("customer_totals").',
        at: '@@view("totals")',
      },
    ]);
    expect(refusalsOf('model Totals {\n  key Int\n  @@view\n  @@view\n}\n')).toMatchObject([
      { code: 'PSL_DUPLICATE_ATTRIBUTE' },
    ]);
  });

  it('refuses @@base on a view, and a base that is a view', () => {
    expect(
      refusalsOf(
        `model Task {\n  id Int @id\n  kind String\n  @@discriminator(kind)\n}\nmodel Bug {\n  id Int @id\n  @@base(Task, "bug")\n  @@map("bug")\n}\n${view('  @@base(Task, "totals")')}`,
      ),
    ).toEqual([
      {
        code: NOT_ALLOWED,
        message: `${model} it can't have @@base. A view takes no part in inheritance. Remove it.`,
        at: '@@base(Task, "totals")',
      },
    ]);
    expect(
      refusalsOf(
        `${view('')}model Bug {\n  id Int @id\n  @@base(Totals, "bug")\n  @@map("bug")\n}\n`,
      ),
    ).toEqual([
      {
        code: NOT_ALLOWED,
        message:
          'Model "Bug" can\'t have the base "Totals", which is read from the view "totals". A view takes no part in inheritance. Remove @@base.',
        at: '@@base(Totals, "bug")',
      },
    ]);
  });

  it('refuses a block of a target or an extension that names the model', () => {
    expect(refusalsOf(`${view('')}guard all {\n  target = Totals\n}\n`)).toEqual([
      {
        code: NOT_ALLOWED,
        message:
          '`guard` block "all" names model "Totals", which is read from the view "totals". Only a table can have a `guard`. Remove the block.',
        at: 'target = Totals',
      },
    ]);
  });

  it.each([['onDelete: Cascade'], ['onUpdate: Cascade'], ['map: "fk"'], ['index: false']])(
    'refuses %s on a relation with a view on either side',
    (argument) => {
      const refusal = (name: string) => ({
        code: NOT_ALLOWED,
        message: `Relation field "${name}" can't have \`${argument.split(':')[0]}\`: model "Totals" is read from the view "customer_totals", so the relation has no foreign key. Remove it.`,
        at: argument,
      });
      expect(
        refusalsOf(CUSTOMER + TOTALS.replace('references: [id]', `references: [id], ${argument}`)),
      ).toEqual([refusal('Totals.customer')]);
      expect(
        refusalsOf(`model Customer {
  id     Int    @id
  totals Totals? @relation(fields: [id], references: [customerId], ${argument})
}

model Totals {
  customerId Int
  customers  Customer[]
  @@map("customer_totals")
  @@view
}
`),
      ).toEqual([refusal('Customer.totals')]);
    },
  );

  it('says of a single field to a view that nothing checks the key it needs', () => {
    expect(refusalsOf(CUSTOMER + TOTALS.replace('@unique ', ''))).toEqual([
      {
        code: 'PSL_NON_UNIQUE_BACKRELATION',
        message:
          'Backrelation field "Customer.totals" is singular, but the relation on "Totals" (fields "customer_id") is not unique. A singular back-relation implies at most one related row; if the SQL of the view guarantees that no two rows share the values of these fields, state it with @unique (or @@unique([...])), which nothing checks. Otherwise make "totals" a list.',
        at: 'totals Totals?',
      },
    ]);
  });

  it('refuses a required relation over an optional field, as between tables', () => {
    expect(
      refusalsOf(
        `model Customer {\n  id Int @id\n}\n${view('  customerId Int?\n  customer Customer @relation(fields: [customerId], references: [id])')}`,
      ),
    ).toMatchObject([{ code: 'PSL_RELATION_NULLABILITY_MISMATCH' }]);
  });

  it.each([
    [
      'a table',
      'model Order {\n  id Int @id\n  @@map("totals")\n}\n',
      'model "Order" is stored in a table',
    ],
    [
      'another view',
      'model Order {\n  id Int\n  @@map("totals")\n  @@view\n}\n',
      'model "Order" is read from a view',
    ],
  ])('refuses a view with the name of %s', (_, other, taken) => {
    expect(refusalsOf(other + view(''))).toEqual([
      {
        code: 'PSL_VIEW_NAME_TAKEN',
        message: `Model "Totals" is read from the view "totals", but ${taken} of that name in the same namespace. Give one of them another name with @@map.`,
        at: '@@map("totals")',
      },
    ]);
  });
});

describe('a target without views', () => {
  it('refuses the schema at @@view', () => {
    const schema = view('');
    const result = interpretSqlContract(schema, {
      target: postgresTarget,
      scalarColumnDescriptors: postgresNativeScalarTypeDescriptors,
      composedExtensionContracts: new Map(),
      createNamespace: (input) => {
        const [name] = Object.keys(input.entries['view'] ?? {});
        if (name === undefined) return createTestSqlNamespace(input);
        throw Object.assign(new Error(`The target does not support views yet: "${name}".`), {
          name: 'StructuredError',
          code: 'CONTRACT.ARGUMENT_INVALID',
          domain: 'CONTRACT',
          meta: { view: name },
        });
      },
      ...fixtureInterpreterTypes,
      requiredCapabilities: [],
    });
    expect(result).toMatchObject({
      ok: false,
      failure: {
        diagnostics: [
          {
            code: 'PSL_VIEW_UNSUPPORTED_TARGET',
            message: 'The target does not support views yet: "totals".',
            span: { start: { offset: schema.indexOf('@@view') } },
          },
        ],
      },
    });
  });
});

describe("an extension's own @@view", () => {
  const { view: _ours, ...withoutOurs } = sqlAttributeSpecs.model;
  const extension = {
    ...contributions,
    modelAttributes: {
      acmeView: {
        kind: 'modelAttribute',
        attribute: 'view',
        spec: () =>
          modelAttribute('view', {
            documentation: 'Indexes the fields of a view.',
            positional: [
              {
                key: 'fields',
                type: list(fieldRef(), { allowEmpty: false }),
                documentation: 'Fields.',
              },
            ],
          }),
        lower: (parsed: { readonly fields: readonly string[] }) => ({
          index: {
            columns: parsed.fields,
            where: undefined,
            unique: undefined,
            name: undefined,
            map: 'acme',
            type: undefined,
            options: undefined,
          },
        }),
      },
    },
    attributeSpecs: { ...sqlAttributeSpecs, model: withoutOurs },
  } satisfies AuthoringContributions;

  it('wins over ours', () => {
    const result = interpret('model Post {\n  id Int @id\n  @@view([id])\n}\n', extension);
    expect(result.ok ? [] : result.failure.diagnostics).toEqual([]);
    if (!result.ok) return;
    const { table } = JSON.parse(JSON.stringify(result.value)).storage.namespaces.public.entries;
    expect(table.Post.indexes).toMatchObject([{ name: 'acme' }]);
  });

  it('makes a schema that tries to declare a database view say so', () => {
    const [refusal] = refusalsOf('model Totals {\n  key Int\n  @@view\n}\n', extension);
    expect(refusal?.message).toContain(
      '"@@view" is an attribute of an extension here, so this schema can\'t declare a database view. Declare it in a TypeScript contract.',
    );
    expect(refusal?.at).toBe('@@view');
  });

  it('has no effect when it is only registered as a spec, as in 8.0.1', () => {
    const { modelAttributes: _attributes, ...specOnly } = extension;
    const result = interpret('model Post {\n  id Int @id\n  @@view\n}\n', {
      ...specOnly,
      attributeSpecs: {
        ...sqlAttributeSpecs,
        model: {
          ...withoutOurs,
          view: () => modelAttribute('view', { documentation: 'An attribute of acme.' }),
        },
      },
    });
    expect(result.ok ? [] : result.failure.diagnostics).toEqual([]);
    if (!result.ok) return;
    const { entries } = JSON.parse(JSON.stringify(result.value)).storage.namespaces.public;
    expect(Object.keys(entries.table)).toEqual(['Post']);
    expect(entries.view).toBeUndefined();
  });
});
