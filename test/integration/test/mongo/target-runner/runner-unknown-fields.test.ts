import {
  type DatabasePolicies,
  DEFAULT_DATABASE_POLICIES,
} from '@internal/framework-components/control';
import { MongoCollection } from '@internal/mongo-contract';
import type { AnyMongoMigrationOperation } from '@internal/mongo-query-ast/control';
import { collMod, fillField, renameField, renameStoredKey } from '@internal/target-mongo/migration';
import { timeouts } from '@repo/test-utils';
import { describe, expect, it } from 'vitest';
import { contract } from './runner-statements-fixtures';
import { useUsersDatabase } from './runner-users-fixtures';

const live = useUsersDatabase('runner_unknown_fields_test');

type Schema = Record<string, unknown>;
type Models = Parameters<typeof contract>[1];
type Directory = {
  readonly dirName: string;
  readonly spaceId?: string;
  readonly unsigned?: boolean;
  readonly policies?: DatabasePolicies;
};

const STRING = { bsonType: 'string' };
const DIRECTORY: Directory = { dirName: '20261201T0000_plan' };
const FILE =
  'the migration.ts of migration 20261201T0000_plan (in migrations/app/, unless your config keeps migrations elsewhere)';
const MIGRATION_MODULE = '@prisma/orm-mongo/migration';
const PLACE = `to the operations in ${FILE}, directly before the collMod( of collection "items"`;
const EXAMPLE =
  'such as { <field>: { $exists: true } } with a field that only they have, or { <field>: { $exists: false } } with one that only the others have';
const CHANGE_IT = 'If no database has applied the migration, you can change it.';
const RUN_STEPS = [
  {
    kind: 'user-choice',
    label:
      'When you have changed that migration.ts, run it with node, which writes its ops.json; until then, the same error comes back',
  },
  { kind: 'user-choice', label: 'When it has run, run the command again' },
];
const APPLIED =
  'If a database has applied the migration, you can leave its files as they are and change the documents of this database.';
const RENAME_TITLE_BY_HAND = {
  kind: 'user-choice',
  label: `${APPLIED} If "title" was renamed, run db.runCommand({ update: "items", updates: [{ q: { "title": { $exists: true }, "<new name>": { $exists: false } }, u: { $rename: { "title": "<new name>" } }, multi: true }], bypassDocumentValidation: true }) in mongosh. That leaves out a document that already has a value under the new name. Then run the command again`,
};
const GO_AROUND = [
  {
    kind: 'user-choice',
    label:
      'If a database has applied the migration, leave its files as they are, and write a new migration that goes around it',
  },
  {
    kind: 'open-url',
    label: 'If a database has applied the migration, follow the steps for going around it',
    url: 'https://www.prisma.io/docs/orm/reference/error-reference/MIGRATION.INVALID_OPERATION_ENTRY',
  },
];

const KEEP = 'The next steps say how to keep the values, whether or not the field was renamed.';
const QUERY = 'Find them all with <query>.';
const canRemove = (call: string) =>
  `If no database has applied this migration, it can do that with ${call}, directly before its collMod(, and with unsetField in the import from "${MIGRATION_MODULE}".`;
const MAY_BE_REMOVED =
  'If that document is of a model that is no longer in the contract, delete it or move it to another collection instead of changing it.';
const END =
  'This operation did not change the validator. Once the documents are fixed, run the command again; operations that already ran are skipped. The database is recorded at contract origin, so the next run starts at migration "20261201T0000_plan" again. The failed apply changed nothing.';

/** The step that adds `line`, which calls `name`, to the migration that stopped. */
const added = (condition: string, line: string, name: string, after: string) => ({
  kind: 'edit-file',
  label: `${CHANGE_IT} ${condition}, add this line ${PLACE}:\n${line}\nand add ${name} to the import from "${MIGRATION_MODULE}". ${after}`,
});
const STORED_NAMES = 'All names are those stored in the database';
const unchecked = (field: string) => ({
  kind: 'edit-file',
  label: `${CHANGE_IT} If "${field}" was not renamed, and its values are needed, set checkDocuments to false in the collMod( of collection "items" in ${FILE}: it then changes the validator without looking at any document. Once this migration is applied, declare the field in the contract source, optional unless every document has it, run contract emit, and plan and apply the next migration. Until that one is applied, MongoDB refuses updates of the documents that have the field`,
});

function closed(properties: Record<string, object>, required = Object.keys(properties)) {
  return {
    bsonType: 'object',
    required: ['_id', ...required],
    properties: { _id: { bsonType: 'objectId' }, ...properties },
    additionalProperties: false,
  };
}

const stringFields = (fields: readonly string[]) =>
  Object.fromEntries(fields.map((field) => [field, STRING]));
const strings = (...fields: readonly string[]) => closed(stringFields(fields));
const place = (...fields: readonly string[]) => ({
  bsonType: 'object',
  properties: stringFields(fields),
  additionalProperties: false,
});
const anyOf = (...models: readonly object[]) => ({ bsonType: 'object', anyOf: models });

const changeItems = (jsonSchema: Schema) =>
  collMod(
    'items',
    { validator: { $jsonSchema: jsonSchema } },
    { id: 'validator.items.update', checkDocuments: true },
  );

const itemsContract = (storageHash: string, jsonSchema: Schema, models: Models = {}) =>
  contract(storageHash, models, {
    items: new MongoCollection({
      validator: { jsonSchema, validationLevel: 'strict', validationAction: 'error' },
    }),
  });

/** Runs `rewrites` and then the change of the validator to `after`. */
const run = (
  rewrites: readonly AnyMongoMigrationOperation[],
  after: Schema,
  models: Models = {},
  directory?: Directory,
) => {
  return live.run(
    [...rewrites, changeItems(after)],
    itemsContract('dest', after, models),
    directory,
  );
};

async function store(before: Schema, documents: readonly Record<string, unknown>[]) {
  await live.db().createCollection('items', { validator: { $jsonSchema: before } });
  await live
    .db()
    .collection('items')
    .insertMany(
      documents.map((document) => ({ ...document })),
      { bypassDocumentValidation: true },
    );
}

const stored = () =>
  live
    .db()
    .collection('items')
    .find({}, { projection: { _id: 0 } })
    .toArray();

/** What the error says, with the document's `_id` and the query, which repeats the validator, left out, and its steps. */
async function errorOf(
  before: Schema,
  after: Schema,
  document: Record<string, unknown>,
  models: Models = {},
  directory?: Directory,
) {
  await store(before, [document]);
  const result = await run([], after, models, directory);
  if (result.ok) throw new Error('Expected the validator change to stop at its document check');
  const { why = '', nextActions } = result.failure;
  return {
    why: why
      .replace(/ObjectId\("[0-9a-f]{24}"\)/, '<id>')
      .replace(/Find them all with .*?\) in mongosh\./, 'Find them all with <query>.'),
    nextActions,
  };
}

/** The same, for a test that looks at several errors. */
async function errorOnce(...input: Parameters<typeof errorOf>) {
  const error = await errorOf(...input);
  await live.db().dropCollection('items');
  return error;
}

/** The line a step adds, between the words before and after it. */
const lineIn = (label = '') => label.split('\n')[1];

const SPIN_UP = timeouts.spinUpMongoMemoryServer;
const renamed = closed({ headline: STRING, text: STRING }, ['text']);

describe('MongoMigrationRunner, a document with a field the new validator does not know', () => {
  it(
    'says how to put the rename into a migration on disk, how to keep a field that was not renamed, and prints nothing that deletes',
    async () => {
      const error = await errorOf(
        strings('title', 'text'),
        renamed,
        { title: 'a', text: 'b' },
        { Post: { collection: 'items', fields: ['_id', 'headline', 'text'] } },
        DIRECTORY,
      );

      expect(error).toEqual({
        why: [
          'It has _id <id>. That document has "title", a field the new validator does not name.',
          KEEP,
          'If nobody needs the values of "title", remove them from the documents of collection "items".',
          canRemove('unsetField("items", "title")'),
          QUERY,
          END,
        ].join(' '),
        nextActions: [
          added(
            'If "title" was renamed',
            'renameField("items", "title", "<new name>"),',
            'renameField',
            STORED_NAMES,
          ),
          unchecked('title'),
          ...RUN_STEPS,
          RENAME_TITLE_BY_HAND,
          ...GO_AROUND,
        ],
      });

      const result = await run([renameField('items', 'title', 'headline')], renamed, {}, DIRECTORY);
      expect({ ok: result.ok, documents: await stored() }).toEqual({
        ok: true,
        documents: [{ headline: 'a', text: 'b' }],
      });
    },
    SPIN_UP,
  );

  it(
    'offers the rename beside a value when the document also lacks a required field, and both lines work',
    async () => {
      const after = strings('headline', 'text');
      const { why, nextActions } = await errorOf(
        strings('title', 'text'),
        after,
        { title: 'a', text: 'b' },
        {},
        DIRECTORY,
      );

      expect({ why: why.split(' Find them all')[0], nextActions }).toEqual({
        why: `This validator change makes "headline" required. It has _id <id>. That document has no "headline" and has "title", a field the new validator does not name. ${KEEP} If nobody needs the values of "title", remove them from the documents of collection "items". ${canRemove('unsetField("items", "title")')}`,
        nextActions: [
          added(
            'If "title" was renamed',
            'renameField("items", "title", "<new name>"),',
            'renameField',
            `${STORED_NAMES}. For "headline", add either this rename or a value, never both`,
          ),
          added(
            'If "headline" is not the new name of another field, but needs a value',
            'fillField({ collection: "items", field: "headline", value: <value> }),',
            'fillField',
            '<value> is an aggregation expression, such as "none" or { $toLong: 0 }. For "headline", add either this value or the rename, never both',
          ),
          unchecked('title'),
          ...RUN_STEPS,
          RENAME_TITLE_BY_HAND,
          {
            kind: 'user-choice',
            label: `${APPLIED} If "headline" is not the new name of another field, give it a value in every document that lacks it, with an update in mongosh that sets bypassDocumentValidation: true, such as db.runCommand({ update: "items", updates: [{ q: { "headline": null }, u: { $set: { "headline": <value> } }, multi: true }], bypassDocumentValidation: true }); then run the command again`,
          },
          ...GO_AROUND,
        ],
      });

      const result = await run([renameField('items', 'title', 'headline')], after, {}, DIRECTORY);
      expect({ ok: result.ok, documents: await stored() }).toEqual({
        ok: true,
        documents: [{ headline: 'a', text: 'b' }],
      });
    },
    SPIN_UP,
  );

  it(
    'gives the lines for a required field of a value object, also inside a list',
    async () => {
      const place = (street: string) => ({
        bsonType: 'object',
        required: [street],
        properties: stringFields(['city', street]),
        additionalProperties: false,
      });
      const schema = (street: string) =>
        closed({ home: place(street), stops: { bsonType: 'array', items: place(street) } });

      const { nextActions } = await errorOf(
        schema('street'),
        schema('road'),
        { home: { street: 'a' }, stops: [{ street: 'b' }] },
        {},
        DIRECTORY,
      );

      expect(nextActions?.slice(0, 2).map(({ label }) => label.split('\n').slice(1, 3))).toEqual([
        [
          'renameStoredKey({ collection: "items", field: "home", path: "$.street", to: "<new name>" }),',
          'renameStoredKey({ collection: "items", field: "stops", path: "$[*].street", to: "<new name>" }),',
        ],
        [
          'fillStoredKey({ collection: "items", field: "home", path: "$.road", value: <value> }),',
          'fillStoredKey({ collection: "items", field: "stops", path: "$[*].road", value: <value> }),',
        ],
      ]);
      const result = await run(
        [
          renameStoredKey({ collection: 'items', field: 'home', path: '$.street', to: 'road' }),
          renameStoredKey({ collection: 'items', field: 'stops', path: '$[*].street', to: 'road' }),
        ],
        schema('road'),
        {},
        DIRECTORY,
      );
      expect({ ok: result.ok, documents: await stored() }).toEqual({
        ok: true,
        documents: [{ home: { road: 'a' }, stops: [{ road: 'b' }] }],
      });
    },
    SPIN_UP,
  );

  it(
    'asks for a filter, and prints no line without one, when another model has a field of that name',
    async () => {
      const page = strings('path', 'title');
      const after = anyOf(page, renamed);
      const { why, nextActions } = await errorOf(
        anyOf(page, strings('text', 'title')),
        after,
        { title: 'a', text: 'b' },
        {
          Page: { collection: 'items', fields: ['_id', 'path', 'title'] },
          Post: { collection: 'items', fields: ['_id', 'headline', 'text'] },
        },
        DIRECTORY,
      );

      expect({ why, rename: nextActions?.[0] }).toEqual({
        why: [
          'It has _id <id>. Read as "Post", it has "title", a field the new validator does not name.',
          KEEP,
          'If nobody needs the values of "title", remove them only from the documents of model "Post", because other documents of the collection may need theirs.',
          canRemove('unsetField("items", "title", { filter: <filter> })'),
          QUERY,
          MAY_BE_REMOVED,
          END,
        ].join(' '),
        rename: added(
          'If "title" was renamed',
          'renameField("items", "title", "<new name>", { filter: <filter> }),',
          'renameField',
          `${STORED_NAMES}. For <filter>, write one that selects only the documents of model "Post", ${EXAMPLE}: other documents of the collection may need their "title", and a rename without a filter changes those too`,
        ),
      });

      await live.db().collection('items').insertOne({ path: '/', title: 'p' });
      const filter = { path: { $exists: false } };
      const result = await run(
        [renameField('items', 'title', 'headline', { filter })],
        after,
        {},
        DIRECTORY,
      );
      expect({ ok: result.ok, documents: await stored() }).toEqual({
        ok: true,
        documents: [
          { headline: 'a', text: 'b' },
          { path: '/', title: 'p' },
        ],
      });
    },
    SPIN_UP,
  );

  it(
    'asks for a filter whenever another old kind of document had the field, except for a field the variants have from their model',
    async () => {
      const tasks = (
        variants: Readonly<Record<string, readonly string[]>>,
        ...fields: readonly string[]
      ) => {
        const { properties } = strings('type', ...fields);
        return {
          bsonType: 'object',
          required: ['_id', 'type'],
          properties,
          oneOf: Object.entries(variants).map(([variant, own]) => ({
            required: ['type'],
            properties: { ...properties, type: { enum: [variant] }, ...stringFields(own) },
            additionalProperties: false,
          })),
        };
      };
      const home = (own: string, ...fields: readonly string[]) =>
        closed({ [own]: STRING, home: place(...fields) }, ['home']);
      const lineOf = async (before: Schema, after: Schema, document: Record<string, unknown>) =>
        lineIn((await errorOnce(before, after, document, {}, DIRECTORY)).nextActions?.[0]?.label);
      const bug = { type: 'bug', sev: 'low' };
      const ofSev = (options = '') => `renameField("items", "sev", "<new name>"${options}),`;
      const filtered = ', { filter: <filter> }';
      const ofStreet = (filter: string) =>
        `renameStoredKey({ collection: "items", field: "home", path: "$.street", to: "<new name>"${filter} }),`;
      /** Variants whose `home` has the field `ofModel`, or each a field of its own. */
      const variantsWithHome = (own: Readonly<Record<string, string>>, ofModel?: string) => {
        const { properties } = strings('type');
        const base = {
          ...properties,
          ...(ofModel === undefined ? {} : { home: place(ofModel) }),
        };
        return {
          bsonType: 'object',
          required: ['_id', 'type'],
          properties: base,
          oneOf: ['bug', 'story'].map((variant) => ({
            required: ['type'],
            properties: {
              ...base,
              type: { enum: [variant] },
              ...(own[variant] === undefined ? {} : { home: place(own[variant]) }),
            },
            additionalProperties: false,
          })),
        };
      };

      expect({
        ofTwoVariants: await lineOf(
          tasks({ bug: ['sev'], story: ['sev'] }),
          tasks({ bug: ['severity'], story: ['priority'] }),
          bug,
        ),
        ofOneVariant: await lineOf(
          tasks({ bug: ['sev'], story: [] }),
          tasks({ bug: ['severity'], story: [] }),
          bug,
        ),
        ofTheModel: await lineOf(
          tasks({ bug: [], story: [] }, 'sev'),
          tasks({ bug: [], story: [] }, 'severity'),
          bug,
        ),
        movedIntoTheVariants: await lineOf(
          tasks({ bug: [], story: [] }, 'sev'),
          tasks({ bug: ['severity'], story: ['priority'] }),
          bug,
        ),
        insideAFieldMovedIntoTheVariants: await lineOf(
          variantsWithHome({}, 'street'),
          variantsWithHome({ bug: 'road', story: 'lane' }),
          { type: 'bug', home: { street: 'a' } },
        ),
        insideAFieldOfTheModel: await lineOf(
          variantsWithHome({}, 'street'),
          variantsWithHome({}, 'road'),
          { type: 'bug', home: { street: 'a' } },
        ),
        ofARemovedVariant: await lineOf(
          tasks({ bug: [], story: [] }, 'sev'),
          tasks({ bug: [] }, 'severity'),
          bug,
        ),
        ofARemovedModel: await lineOf(
          anyOf(strings('at', 'sev'), strings('type', 'sev')),
          anyOf(strings('type')),
          bug,
        ),
        insideTwoModels: await lineOf(
          anyOf(home('name', 'street'), home('title', 'street')),
          anyOf(home('name', 'road'), home('title', 'lane')),
          { name: 'n', home: { street: 'a' } },
        ),
      }).toEqual({
        ofTwoVariants: ofSev(filtered),
        ofOneVariant: ofSev(),
        ofTheModel: ofSev(),
        movedIntoTheVariants: ofSev(filtered),
        insideAFieldMovedIntoTheVariants: ofStreet(', filter: <filter>'),
        insideAFieldOfTheModel: ofStreet(''),
        ofARemovedVariant: ofSev(filtered),
        ofARemovedModel: ofSev(filtered),
        insideTwoModels: ofStreet(', filter: <filter>'),
      });
    },
    SPIN_UP,
  );

  it(
    'names --rename under db update, how to rename by hand, and how to declare the field',
    async () => {
      const ticket = { title: 'a', note: 'n' };
      const { nextActions } = await errorOf(strings('title', 'note'), strings('title'), ticket, {
        Post: { collection: 'items', fields: ['_id', 'title'] },
      });

      expect(nextActions).toEqual([
        {
          kind: 'user-choice',
          label:
            'If "note" was renamed, run the command again with --rename Post.<old field>:Post.<new field>. These are the names of the fields in the contract; "note" is the name stored in the database. When Prisma has no saved copy of the contract the database is at, the command says how to save it',
        },
        {
          kind: 'user-choice',
          label:
            'If Prisma refuses that --rename because it has already happened, change the documents yourself: run db.runCommand({ update: "items", updates: [{ q: { "note": { $exists: true }, "<new name>": { $exists: false } }, u: { $rename: { "note": "<new name>" } }, multi: true }], bypassDocumentValidation: true }) in mongosh. That leaves out a document that already has a value under the new name: decide which of the two values stays, and remove the other field from that document. Then run the command again without --rename',
        },
        {
          kind: 'edit-file',
          label:
            'If "note" was not renamed, and its values are needed, declare the field in the contract source, optional unless every document has it; then run contract emit, and run the command again',
        },
      ]);

      await live.db().command({
        update: 'items',
        updates: [
          {
            q: { note: { $exists: true }, remark: { $exists: false } },
            u: { $rename: { note: 'remark' } },
            multi: true,
          },
        ],
        bypassDocumentValidation: true,
      });
      expect(await stored()).toEqual([{ title: 'a', remark: 'n' }]);
    },
    SPIN_UP,
  );

  it(
    'gives the rename by hand under db update a filter, and none for a list, which $rename does not reach into',
    async () => {
      const byHand = async (...input: Parameters<typeof errorOnce>) =>
        (await errorOnce(...input)).nextActions?.[1]?.label.match(
          /change the documents yourself: (.*?)(\. For <filter>|\. That leaves out)/,
        )?.[1];
      const page = strings('path', 'title');
      const stops = (street: string) =>
        closed({ stops: { bsonType: 'array', items: place(street) } });

      expect([
        await byHand(anyOf(page, strings('text', 'title')), anyOf(page, renamed), {
          title: 'a',
          text: 'b',
        }),
        await byHand(closed({ home: place('street') }), closed({ home: place('road') }), {
          home: { street: 'a' },
        }),
        await byHand(stops('street'), stops('road'), { stops: [{ street: 'a' }] }),
      ]).toEqual([
        'run db.runCommand({ update: "items", updates: [{ q: { $and: [<filter>, { "title": { $exists: true }, "<new name>": { $exists: false } }] }, u: { $rename: { "title": "<new name>" } }, multi: true }], bypassDocumentValidation: true }) in mongosh',
        'run db.runCommand({ update: "items", updates: [{ q: { "home.street": { $exists: true }, "home.<new name>": { $exists: false } }, u: { $rename: { "home.street": "home.<new name>" } }, multi: true }], bypassDocumentValidation: true }) in mongosh',
        'rename "stops.street" with an update of your own, because $rename does not reach into a list',
      ]);
    },
    SPIN_UP,
  );

  it(
    "gives no steps for an extension's migration, for a document with another problem, or for one of two kinds",
    async () => {
      const typed = closed({ title: STRING, level: { bsonType: 'int' } });
      const errors = [
        await errorOnce(
          strings('title', 'note'),
          strings('title'),
          { title: 'a', note: 'n' },
          {},
          { ...DIRECTORY, spaceId: 'audit' },
        ),
        await errorOnce(
          strings('title', 'level', 'note'),
          typed,
          { title: 'a', level: '1', note: 'n' },
          {},
          DIRECTORY,
        ),
        await errorOnce(
          closed({ text: STRING, title: STRING }, []),
          anyOf(strings('text'), strings('title')),
          { text: 'x', title: 'y' },
          {},
          DIRECTORY,
        ),
      ];

      expect(
        errors.map(({ why, nextActions }) => [nextActions, why.includes('If nobody needs')]),
      ).toEqual([
        [undefined, true],
        [undefined, false],
        [undefined, false],
      ]);
    },
    SPIN_UP,
  );
});

describe('MongoMigrationRunner, a document that lacks a required field, in a migration on disk', () => {
  const fillStepOf = async (
    before: Schema,
    after: Schema,
    document: Record<string, unknown>,
    models?: Models,
  ) => {
    const { why, nextActions } = await errorOnce(before, after, document, models, DIRECTORY);
    return {
      deletes: /delete|--backfill/.test(`${why} ${JSON.stringify(nextActions)}`),
      steps: nextActions?.length,
      step: nextActions?.[0],
    };
  };
  const VALUE = '<value> is an aggregation expression, such as "none" or { $toLong: 0 }';

  it(
    'gives the line that fills it, never says to delete the migration, and the line works',
    async () => {
      const after = strings('title', 'plan');

      expect(await fillStepOf(strings('title'), after, { title: 'a' })).toEqual({
        deletes: false,
        steps: 6,
        step: added(
          'To give "plan" a value',
          'fillField({ collection: "items", field: "plan", value: <value> }),',
          'fillField',
          VALUE,
        ),
      });

      await store(strings('title'), [{ title: 'a' }]);
      const result = await run(
        [fillField({ collection: 'items', field: 'plan', value: 'none' })],
        after,
        {},
        DIRECTORY,
      );
      expect({ ok: result.ok, documents: await stored() }).toEqual({
        ok: true,
        documents: [{ title: 'a', plan: 'none' }],
      });
    },
    SPIN_UP,
  );

  it(
    'asks for a filter when another model holds any object in the field',
    async () => {
      const page = closed({ path: STRING, home: { bsonType: 'object' } });
      const post = (...fields: readonly string[]) =>
        closed({
          title: STRING,
          home: {
            ...place('city', 'seen'),
            ...(fields.length === 0 ? {} : { required: fields }),
          },
        });

      const { step } = await fillStepOf(anyOf(page, post()), anyOf(page, post('seen')), {
        title: 'a',
        home: { city: 'Oslo' },
      });
      expect(lineIn(step?.label)).toBe(
        'fillStoredKey({ collection: "items", field: "home", path: "$.seen", value: <value>, filter: <filter> }),',
      );

      const geo = (...fields: readonly string[]) =>
        closed({
          title: STRING,
          home: {
            bsonType: 'object',
            properties: {
              geo: {
                ...place('lat', 'seen'),
                ...(fields.length === 0 ? {} : { required: fields }),
              },
            },
            additionalProperties: false,
          },
        });
      const deeper = await fillStepOf(anyOf(page, geo()), anyOf(page, geo('seen')), {
        title: 'a',
        home: { geo: { lat: '1' } },
      });
      expect(lineIn(deeper.step?.label)).toBe(
        'fillStoredKey({ collection: "items", field: "home", path: "$.geo.seen", value: <value>, filter: <filter> }),',
      );
    },
    SPIN_UP,
  );

  it(
    'asks for a filter when another model does without the field, and for a line for each variant when it is the discriminator',
    async () => {
      const { properties } = strings('title', 'type');
      const tasks = {
        bsonType: 'object',
        required: ['_id', 'title', 'type'],
        properties,
        oneOf: ['bug', 'story'].map((variant) => ({
          required: ['type'],
          properties: { ...properties, type: { enum: [variant] } },
          additionalProperties: false,
        })),
      };
      const page = strings('path');

      expect([
        await fillStepOf(
          anyOf(page, strings('title')),
          anyOf(page, strings('title', 'plan')),
          { title: 'a' },
          {
            Page: { collection: 'items', fields: ['_id', 'path'] },
            Post: { collection: 'items', fields: ['_id', 'title', 'plan'] },
          },
        ),
        await fillStepOf(strings('title'), tasks, { title: 'a' }),
      ]).toEqual([
        {
          deletes: false,
          steps: 6,
          step: added(
            'To give "plan" a value',
            'fillField({ collection: "items", field: "plan", value: <value>, filter: <filter> }),',
            'fillField',
            `${VALUE}. For <filter>, write one that selects only the documents of model "Post", ${EXAMPLE}: other documents of the collection may do without "plan"`,
          ),
        },
        {
          deletes: false,
          steps: 6,
          step: added(
            'To give "type" a value',
            'fillField({ collection: "items", field: "type", value: <value>, filter: <filter> }),',
            'fillField',
            `${VALUE}. Write the line for "type" once for each variant, with its value and a filter that selects its documents`,
          ),
        },
      ]);
    },
    SPIN_UP,
  );

  it(
    'gives the same steps on a database without a signature, after those for the documents themselves',
    async () => {
      const { why, nextActions = [] } = await errorOf(
        anyOf(strings('title'), strings('path')),
        strings('headline'),
        { title: 'a' },
        {},
        { ...DIRECTORY, unsigned: true },
      );

      const condition = 'If no db migrate ever stopped part way on this database: ';
      expect(nextActions.slice(2, -2).map(({ label }) => label.replace(condition, ''))).toEqual([
        expect.stringMatching(/^find the documents with .* Then run the command again$/),
        'if a document that does not fit is of a model that is no longer in the contract, delete it or move it to another collection instead of changing it',
        expect.stringMatching(
          /^if no database has applied the migration, you can change it\. If "title" was renamed, add this line /,
        ),
        expect.stringMatching(
          /^if no database has applied the migration, you can change it\. If "headline" is not the new name of another field, but needs a value, add this line /,
        ),
        expect.stringMatching(
          /^if no database has applied the migration, you can change it\. If "title" was not renamed, and its values are needed, set checkDocuments to false /,
        ),
        expect.stringMatching(/^when you have changed that migration\.ts, run it with node/),
        'when it has run, run the command again',
      ]);
      expect(why).toContain('That document has no "headline" and has "title"');
      expect(why).toContain('This operation did not change the validator.');
      expect(why).not.toMatch(/no longer in the contract|run the command again/);
    },
    SPIN_UP,
  );

  it(
    'offers no removal on a database that forbids the loss of data, and still the ways that keep the values',
    async () => {
      const { why, nextActions = [] } = await errorOf(
        anyOf(strings('title'), strings('path')),
        strings('headline'),
        { title: 'a' },
        {},
        {
          ...DIRECTORY,
          policies: {
            ...DEFAULT_DATABASE_POLICIES,
            dataProtection: { ...DEFAULT_DATABASE_POLICIES.dataProtection, dataLoss: 'forbidden' },
          },
        },
      );

      expect(`${why} ${JSON.stringify(nextActions)}`).not.toMatch(
        /unsetField|removeStoredKey|remove them|delete|polic/,
      );
      expect(why).toContain(
        'If that document is of a model that is no longer in the contract, move it to another collection instead of changing it.',
      );
      expect(nextActions.map(({ kind }) => kind)).toEqual([
        'edit-file',
        'edit-file',
        'edit-file',
        'user-choice',
        'user-choice',
        'user-choice',
        'user-choice',
        'user-choice',
        'open-url',
      ]);
    },
    SPIN_UP,
  );
});
