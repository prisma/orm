import { describe, expect, it } from 'vitest';
import {
  contract,
  type FieldTypeSpec,
  type ModelSpec,
  plan,
  planned,
  schemaCollection,
} from './mongo-statement-fixtures';

type Types = Readonly<Record<string, 'string' | 'int' | 'long'>>;

const CODEC = { string: 'mongo/string@1', int: 'mongo/int32@1', long: 'mongo/int64@1' };

function closedSchema(types: Types) {
  return {
    bsonType: 'object',
    required: ['_id', ...Object.keys(types)],
    properties: {
      _id: { bsonType: 'objectId' },
      ...Object.fromEntries(
        Object.entries(types).map(([field, bsonType]) => [field, { bsonType }]),
      ),
    },
    additionalProperties: false,
  };
}

function schemaOf(models: Readonly<Record<string, Types>>) {
  const schemas = Object.keys(models)
    .sort()
    .map((name) => closedSchema(models[name] ?? {}));
  return schemas.length === 1 ? closedSchema(Object.values(models)[0] ?? {}) : { anyOf: schemas };
}

/** What `db update` plans for collection `items` when the saved contract is missing. */
function resultWithoutOrigin(
  from: Readonly<Record<string, Types>>,
  to: Readonly<Record<string, Types>>,
) {
  const models = Object.fromEntries(
    Object.entries(to).map(([name, types]): [string, ModelSpec] => [
      name,
      {
        collection: 'items',
        fields: ['_id', ...Object.keys(types)],
        types: {
          _id: { codecId: 'mongo/objectId@1' },
          ...Object.fromEntries(
            Object.entries(types).map(([field, type]): [string, FieldTypeSpec] => [
              field,
              { codecId: CODEC[type] },
            ]),
          ),
        },
      },
    ]),
  );
  return plan({
    from: null,
    to: contract('to', models, { items: { jsonSchema: schemaOf(to) } }),
    schema: [schemaCollection('items', { jsonSchema: schemaOf(from) })],
    fromDatabase: true,
  });
}

function planWithoutOrigin(...change: Parameters<typeof resultWithoutOrigin>) {
  const { labels, dataLoss } = planned(resultWithoutOrigin(...change));
  return { labels, dataLoss };
}

function warningsWithoutOrigin(...change: Parameters<typeof resultWithoutOrigin>) {
  const result = resultWithoutOrigin(...change);
  if (result.kind !== 'success') throw new Error(JSON.stringify(result.conflicts, null, 2));
  return result.warnings ?? [];
}

/** The new required fields the plan warns that it does not fill. */
function notFilledWithoutOrigin(...change: Parameters<typeof planWithoutOrigin>) {
  return warningsWithoutOrigin(...change)
    .filter(({ kind }) => kind === 'MIGRATION.REQUIRED_FIELD_NOT_FILLED')
    .map(({ summary }) => summary.match(/"(.*)"/)?.[1]);
}

describe('MongoMigrationPlanner, several root models in a collection and no origin contract', () => {
  const member: Types = { name: 'string', level: 'int' };
  const ticket: Types = { title: 'string', level: 'string' };

  it('plans nothing when a renamed model changes the order of the models', () => {
    expect(
      planWithoutOrigin({ Member: member, Ticket: ticket }, { Member: member, Issue: ticket }),
    ).toEqual({ labels: [], dataLoss: [] });
  });

  it('warns of a new required field of a model whose old shape is not certain, and gives no command', () => {
    const warnings = warningsWithoutOrigin(
      { Member: member, Ticket: ticket },
      { Member: member, Ticket: { ...ticket, state: 'string' } },
    );

    expect(warnings).toMatchObject([
      {
        kind: 'MIGRATION.REQUIRED_FIELD_NOT_FILLED',
        summary: 'New required field "Ticket.state" gets no value in the existing documents',
        why: 'Prisma has no saved copy of the contract the database is at, and the old validator does not say for certain which documents the field is new to. So the plan writes nothing into the documents already in the collection, and applying it stops while one that lacks the field fails the new validator.',
      },
    ]);
  });

  it('names the unique index that stops the apply, also when it is not certain whose field it is', () => {
    const models = (ticket: readonly string[]) => ({
      Member: { collection: 'items', fields: ['_id', 'name'] },
      Ticket: { collection: 'items', fields: ['_id', ...ticket] },
    });
    const result = plan({
      from: null,
      to: contract('to', models(['title', 'code']), { items: { unique: ['code'] } }),
      schema: [
        schemaCollection('items', {
          jsonSchema: schemaOf({ Member: { name: 'string' }, Ticket: { title: 'string' } }),
        }),
      ],
      fromDatabase: true,
    });

    if (result.kind !== 'success') throw new Error(JSON.stringify(result.conflicts, null, 2));
    expect(
      (result.warnings ?? [])
        .filter(({ summary }) => summary.includes('Ticket.code'))
        .map(({ why }) => why),
    ).toEqual([
      expect.stringContaining(
        'building the index stops the apply if more than one of them lacks it',
      ),
    ]);
  });

  it('says that nothing stops the apply when the new contract has no validator', () => {
    const models = (ticket: readonly string[]) => ({
      Member: { collection: 'items', fields: ['_id', 'name'] },
      Ticket: { collection: 'items', fields: ['_id', ...ticket] },
    });
    const result = plan({
      from: null,
      to: contract('to', models(['title', 'state']), { items: {} }),
      schema: [
        schemaCollection('items', {
          jsonSchema: schemaOf({ Member: { name: 'string' }, Ticket: { title: 'string' } }),
        }),
      ],
      fromDatabase: true,
    });

    expect(
      result.kind === 'success'
        ? (result.warnings ?? []).filter(({ summary }) => summary.includes('Ticket.state'))
        : result.conflicts,
    ).toMatchObject([
      {
        kind: 'MIGRATION.REQUIRED_FIELD_NOT_FILLED',
        why: expect.stringContaining(
          'which documents the field is new to. The new contract has no validator for the collection, so nothing checks the documents: the change applies, and they stay without the field.',
        ),
      },
    ]);
  });

  it('warns only of fields that a possible old shape of the model lacks', () => {
    const note: Types = { text: 'string' };

    expect({
      newModel: notFilledWithoutOrigin(
        { Member: member, Ticket: ticket },
        { Member: member, Ticket: ticket, Note: note },
      ),
      renamedModel: notFilledWithoutOrigin(
        { Member: member, Ticket: ticket },
        { Member: member, Issue: ticket },
      ),
      lostField: notFilledWithoutOrigin(
        { Member: member, Ticket: ticket },
        { Member: member, Ticket: { title: 'string' } },
      ),
      oneModelForAnother: notFilledWithoutOrigin(
        { Member: member, Ticket: ticket },
        { Member: member, Note: { ...note, title: 'string' } },
      ),
    }).toEqual({
      newModel: [],
      renamedModel: [],
      lostField: [],
      oneModelForAnother: ['Note.text'],
    });
  });

  it('warns of no field that a model had, when two models each gain an optional field', () => {
    const schemaWith = (...optional: readonly string[]) => ({
      anyOf: ['name', 'title'].map((required, index) => {
        const { properties, ...schema } = closedSchema({ [required]: 'string' });
        const added = optional[index];
        return {
          ...schema,
          properties: {
            ...properties,
            ...(added === undefined ? {} : { [added]: { bsonType: ['null', 'string'] } }),
          },
        };
      }),
    });
    const model = (required: string, optional: string): ModelSpec => ({
      collection: 'items',
      fields: ['_id', required, optional],
      types: {
        _id: { codecId: 'mongo/objectId@1' },
        [optional]: { codecId: 'mongo/string@1', nullable: true },
      },
    });

    const result = plan({
      from: null,
      to: contract(
        'to',
        { Member: model('name', 'nick'), Ticket: model('title', 'note') },
        { items: { jsonSchema: schemaWith('nick', 'note') } },
      ),
      schema: [schemaCollection('items', { jsonSchema: schemaWith() })],
      fromDatabase: true,
    });

    expect(result.kind === 'success' ? (result.warnings ?? []) : result.conflicts).toEqual([]);
  });

  it('plans only the validator change when one model is removed and another added, and calls no field changed', () => {
    expect(
      planWithoutOrigin(
        { Member: member, Ticket: ticket },
        { Member: member, Audit: { level: 'long', at: 'string' } },
      ),
    ).toEqual({
      labels: ['Update validator on items (added: at; removed: title)'],
      dataLoss: [],
    });
  });

  it('plans only the validator change when a model is removed beside an unchanged one', () => {
    expect(planWithoutOrigin({ Member: member, Ticket: ticket }, { Member: member })).toEqual({
      labels: ['Update validator on items (removed: title)'],
      dataLoss: [],
    });
  });

  it('fills no field of a model it cannot find in the origin', () => {
    expect(planWithoutOrigin({ Member: member }, { Member: member, Ticket: ticket })).toEqual({
      labels: ['Update validator on items (added: title)'],
      dataLoss: [],
    });
  });

  it("does not read a change of a model as one of another that has the first one's fields", () => {
    const small: Types = { name: 'string' };
    const large: Types = { name: 'string', level: 'int' };

    expect([
      planWithoutOrigin(
        { Small: small, Large: large },
        { Small: { name: 'string', level: 'string' }, Large: large },
      ),
      planWithoutOrigin(
        { Small: small, Large: large },
        { Small: small, Large: { ...large, note: 'string' } },
      ),
    ]).toEqual([
      { labels: ['Update validator on items'], dataLoss: [] },
      { labels: ['Update validator on items (added: note)'], dataLoss: [] },
    ]);
  });

  it('casts a field of the only model the documents can belong to when another model is added', () => {
    expect(
      planWithoutOrigin(
        { Member: member },
        { Member: { ...member, level: 'long' }, Audit: { at: 'string' } },
      ).labels,
    ).toEqual([
      'Cast field level in collection items from int to long',
      'Update validator on items (changed: level; added: at)',
    ]);
  });

  it.each([
    ['beside an added model', { Audit: { at: 'string' } }, '; added: at'],
    ['beside a removed one', {}, '; removed: title'],
    ['when only it changes', { Ticket: ticket }, ''],
  ] as const)('leaves a type change to the document check %s', (_case, others, rest) => {
    const from: Readonly<Record<string, Types>> = { Member: member, Ticket: ticket };
    const kept = 'Audit' in others ? { Ticket: ticket, ...others } : others;

    expect([
      planWithoutOrigin(from, { ...kept, Member: { ...member, level: 'long' } }),
      planWithoutOrigin(from, { ...kept, Member: { ...member, name: 'int' } }),
    ]).toEqual([
      { labels: [`Update validator on items (changed: level${rest})`], dataLoss: [] },
      { labels: [`Update validator on items (changed: name${rest})`], dataLoss: [] },
    ]);
  });

  it('removes no field when a collection with one model gains another in the same change', () => {
    expect(
      planWithoutOrigin(
        { Member: member },
        { Member: { name: 'string' }, Audit: { at: 'string' } },
      ),
    ).toEqual({
      labels: ['Update validator on items (added: at; removed: level)'],
      dataLoss: [],
    });
  });
});

describe('MongoMigrationPlanner, a new required field and no origin contract', () => {
  const id = { codecId: 'mongo/objectId@1' };
  const member = (validator: boolean) =>
    contract(
      'to',
      { Member: { collection: 'items', fields: ['_id', 'name', 'plan'], types: { _id: id } } },
      { items: validator ? { required: ['name', 'plan'] } : {} },
    );
  const schema = [schemaCollection('items', { required: ['name'] })];

  it.each([
    ['with', true],
    ['without', false],
  ])('fills it when the only model pairs, %s a validator in the contract', (_case, validator) => {
    expect(planned(plan({ from: null, to: member(validator), schema })).labels[0]).toContain(
      'field plan ',
    );
  });
});

describe('MongoMigrationPlanner, variants and no origin contract', () => {
  type Properties = Record<string, unknown>;
  const text = { bsonType: 'string' };
  const home = (...keys: readonly string[]) => ({
    bsonType: 'object',
    properties: Object.fromEntries(keys.map((key) => [key, text])),
    additionalProperties: false,
  });
  const tasks = (variants: Readonly<Record<string, Properties>>, base: Properties = {}) => {
    const properties = { _id: { bsonType: 'objectId' }, type: text, ...base };
    return {
      bsonType: 'object',
      required: ['_id', 'type'],
      properties,
      oneOf: Object.entries(variants).map(([value, own]) => ({
        required: ['type', ...Object.keys(own)],
        properties: { ...properties, type: { enum: [value] }, ...own },
        additionalProperties: false,
      })),
    };
  };
  const resultOf = (from: Properties, to: Properties, models: Record<string, ModelSpec> = {}) =>
    plan({
      from: null,
      to: contract(
        'to',
        {
          Task: {
            collection: 'items',
            fields: ['_id', 'type'],
            types: { _id: { codecId: 'mongo/objectId@1' } },
          },
          ...models,
        },
        { items: { jsonSchema: to } },
      ),
      schema: [schemaCollection('items', { jsonSchema: from })],
    });
  const planTasks = (...input: Parameters<typeof resultOf>) => planned(resultOf(...input)).labels;

  it('removes a key a variant loses, and none that only a removed variant had', () => {
    const before = tasks({ bug: { home: home('zip', 'city') }, story: { home: home('zip') } });

    expect([
      planTasks(before, tasks({ story: { home: home('zip') } })),
      planTasks(before, tasks({ bug: { home: home('zip') }, story: { home: home('zip') } })),
    ]).toEqual([
      ['Update validator on items'],
      [expect.stringContaining('city'), 'Update validator on items (changed: home)'],
    ]);
  });

  it('casts a field only in the documents of the variants that stay', () => {
    const level = (bsonType: string) => ({ level: { bsonType } });
    const labels = planTasks(
      tasks({ bug: {}, story: {} }, level('int')),
      tasks({ story: {} }, level('long')),
    );

    expect(labels[0]).toBe(
      'Cast field level in collection items from int to long in documents whose type is "story"',
    );
  });

  it('fills a new field in no document of a removed variant, and warns that it is not filled', () => {
    const id = { types: { _id: { codecId: 'mongo/objectId@1' } } };
    const models = (task: readonly string[], story: readonly string[]) => ({
      Task: {
        collection: 'items',
        fields: ['_id', 'type', ...task],
        ...id,
        discriminator: 'type',
        variants: { Story: 'story' },
      },
      Story: { collection: 'items', fields: story, base: 'Task' },
    });
    const note = { note: text };
    const both = tasks({ bug: {}, story: {} });
    const planOf = (...input: Parameters<typeof resultOf>) => {
      const result = resultOf(...input);
      return {
        fills: planned(result).labels.filter((label) => !label.startsWith('Update validator')),
        warnings:
          result.kind === 'success'
            ? (result.warnings ?? []).map(({ kind, summary, why }) => ({ kind, summary, why }))
            : [],
      };
    };
    const filled = { fills: [expect.stringContaining('field note ')], warnings: [] };

    expect({
      ofTheRoot: planOf(both, tasks({ story: {} }, note), models(['note'], [])),
      ofTheRootThatKeepsItsVariants: planOf(
        tasks({ story: {} }),
        tasks({ story: {} }, note),
        models(['note'], []),
      ),
      ofAVariantThatStays: planOf(both, tasks({ story: note }), models([], ['note'])),
    }).toEqual({
      ofTheRoot: {
        fills: [],
        warnings: [
          {
            kind: 'MIGRATION.REQUIRED_FIELD_NOT_FILLED',
            summary: 'New required field "Task.note" gets no value in the existing documents',
            why: 'The database may still have documents of a model or variant that is no longer in the contract, and a temporary value would be written into them too. So the plan writes nothing into the documents already in the collection, and applying it stops while one that lacks the field fails the new validator.',
          },
        ],
      },
      ofTheRootThatKeepsItsVariants: filled,
      ofAVariantThatStays: filled,
    });
  });

  it('fills no new field that a removed variant had, whose documents may hold null in it', () => {
    const result = resultOf(
      tasks({ bug: {}, note: { payload: {} } }),
      tasks({ bug: {} }, { payload: text }),
      {
        Task: {
          collection: 'items',
          fields: ['_id', 'type', 'payload'],
          types: { _id: { codecId: 'mongo/objectId@1' } },
          discriminator: 'type',
          variants: { Bug: 'bug' },
        },
        Bug: { collection: 'items', fields: [], base: 'Task' },
      },
    );

    expect({
      fills: planned(result).labels.filter((label) => label.startsWith('Fill')),
      warned:
        result.kind === 'success' ? (result.warnings ?? []).map(({ summary }) => summary) : [],
    }).toEqual({
      fills: [],
      warned: ['New required field "Task.payload" gets no value in the existing documents'],
    });
  });

  it("fills a variant's new field although another root model has one of that name", () => {
    const note = {
      bsonType: 'object',
      required: ['_id', 'severity'],
      properties: { _id: { bsonType: 'objectId' }, severity: text },
      additionalProperties: false,
    };
    const models: Record<string, ModelSpec> = {
      Task: {
        collection: 'items',
        fields: ['_id', 'type'],
        types: { _id: { codecId: 'mongo/objectId@1' } },
        discriminator: 'type',
        variants: { Bug: 'bug' },
      },
      Bug: { collection: 'items', fields: ['severity'], base: 'Task' },
      Note: {
        collection: 'items',
        fields: ['_id', 'severity'],
        types: { _id: { codecId: 'mongo/objectId@1' } },
      },
    };

    expect(
      planTasks(
        { anyOf: [note, tasks({ bug: {} })] },
        { anyOf: [note, tasks({ bug: { severity: text } })] },
        models,
      )[0],
    ).toContain('field severity ');
  });
});
