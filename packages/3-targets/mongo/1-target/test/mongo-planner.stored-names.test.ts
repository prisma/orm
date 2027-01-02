import type { ControlPolicy } from '@internal/contract/types';
import { workspaceMigrationModule } from '@repo/test-utils';
import { describe, expect, it } from 'vitest';
import type { PlannerProducedMongoMigration } from '../src/core/migrations/planner-produced-migration';
import {
  contract,
  type FieldTypeSpec,
  NS,
  plan,
  planned,
  renameField,
  renameModel,
  schemaCollection,
} from './mongo-statement-fixtures';

interface UserSpec {
  readonly model?: string;
  readonly collection?: string;
  /** The stored name of `email`; its own name by default. */
  readonly email?: string;
  readonly fields?: readonly string[];
  readonly types?: Readonly<Record<string, FieldTypeSpec>>;
  readonly storedAs?: Readonly<Record<string, string>>;
  readonly control?: ControlPolicy;
}

/** One model, `User` in `users` by default, with an `email` field, whose validator requires every stored field. */
function users(seed: string, spec: UserSpec = {}) {
  const collection = spec.collection ?? 'users';
  const fields = spec.fields ?? ['email'];
  const storedAs: Readonly<Record<string, string>> = {
    ...(spec.email === undefined ? {} : { email: spec.email }),
    ...spec.storedAs,
  };
  return contract(
    seed,
    {
      [spec.model ?? 'User']: {
        collection,
        fields: ['_id', ...fields],
        storedAs,
        ...(spec.types === undefined ? {} : { types: spec.types }),
      },
    },
    {
      [collection]: {
        required: fields.map((field) => storedAs[field] ?? field),
        ...(spec.control === undefined ? {} : { control: spec.control }),
      },
    },
  );
}

const live = [schemaCollection('users', { required: ['email'] })];

/** The calls of the plan's migration.ts, without white space. */
function rendered(result: ReturnType<typeof plan>): readonly string[] {
  if (result.kind !== 'success') throw new Error(JSON.stringify(result.conflicts, null, 2));
  const source = (result.plan as PlannerProducedMongoMigration)
    .renderTypeScript(workspaceMigrationModule.mongo)
    .replace(/\s+/g, '');
  return source.match(/(?:renameCollection|renameField)\((?:[^()]|\([^()]*\))*\)/g) ?? [];
}

describe('MongoMigrationPlanner, a model and field whose names both contracts keep', () => {
  it('renames the collection of a model whose @@map changes, and reports no statement', () => {
    expect(
      planned(
        plan({ from: users('from'), to: users('to', { collection: 'app_users' }), schema: live }),
      ),
    ).toEqual({
      labels: ['Rename collection users to app_users'],
      classes: ['widening'],
      applied: [],
      dataLoss: [],
    });
  });

  it('renames the stored field of a field whose @map changes', () => {
    expect(
      planned(
        plan({ from: users('from'), to: users('to', { email: 'email_address' }), schema: live }),
      ),
    ).toEqual({
      labels: [
        'Rename field email to email_address in collection users',
        'Update validator on users (added: email_address; removed: email)',
      ],
      classes: ['widening', 'widening'],
      applied: [],
      dataLoss: [],
    });
  });

  it('renames the collection first, then the field in the renamed collection', () => {
    const result = plan({
      from: users('from'),
      to: users('to', { collection: 'app_users', email: 'email_address' }),
      schema: live,
    });
    expect({ ...planned(result), rendered: rendered(result) }).toEqual({
      labels: [
        'Rename collection users to app_users',
        'Rename field email to email_address in collection app_users',
        'Update validator on app_users (added: email_address; removed: email)',
      ],
      classes: ['widening', 'widening', 'widening'],
      applied: [],
      dataLoss: [],
      rendered: [
        'renameCollection("users","app_users")',
        'renameField("app_users","email","email_address")',
      ],
    });
  });

  it('renders the same calls a statement renders for the same stored names', () => {
    const stated = plan({
      from: users('from', { model: 'Account' }),
      to: users('to', { collection: 'app_users', email: 'email_address' }),
      schema: live,
      statements: [renameModel('Account', 'User')],
    });
    const kept = plan({
      from: users('from'),
      to: users('to', { collection: 'app_users', email: 'email_address' }),
      schema: live,
    });
    expect(rendered(kept)).toEqual(rendered(stated));
  });

  it('renames the collection before a field statement, which renames the field in the renamed collection', () => {
    expect(
      planned(
        plan({
          from: users('from'),
          to: users('to', { collection: 'app_users', fields: ['mail'] }),
          schema: live,
          statements: [renameField('User', 'email', 'User', 'mail')],
        }),
      ),
    ).toEqual({
      labels: [
        'Rename collection users to app_users',
        'Rename field email to mail in collection app_users',
        'Update validator on app_users (added: mail; removed: email)',
      ],
      classes: ['widening', 'widening', 'widening'],
      applied: [[1]],
      dataLoss: [],
    });
  });

  it('renames the field before the cast of its changed type, which casts the new stored name', () => {
    expect(
      planned(
        plan({
          from: users('from', { fields: ['age'], types: { age: { codecId: 'mongo/int32@1' } } }),
          to: users('to', {
            fields: ['age'],
            types: { age: { codecId: 'mongo/int64@1' } },
            storedAs: { age: 'years' },
          }),
          schema: [schemaCollection('users', { required: ['age'] })],
        }),
      ),
    ).toEqual({
      labels: [
        'Rename field age to years in collection users',
        'Cast field years in collection users from int to long',
        'Update validator on users (added: years; removed: age)',
      ],
      classes: ['widening', 'widening', 'widening'],
      applied: [],
      dataLoss: [],
    });
  });

  it('removes a field the destination drops from the renamed collection, asked about by its origin model and field', () => {
    expect(
      planned(
        plan({
          from: users('from', { fields: ['email', 'name'] }),
          to: users('to', { collection: 'app_users' }),
          schema: [schemaCollection('users', { required: ['email', 'name'] })],
        }),
      ),
    ).toEqual({
      labels: [
        'Rename collection users to app_users',
        'Remove field name from collection app_users',
        'Update validator on app_users (removed: name)',
      ],
      classes: ['widening', 'destructive', 'widening'],
      applied: [],
      dataLoss: [
        {
          operationIndex: 1,
          subject: { kind: 'field', namespaceId: NS, model: 'User', field: 'name' },
          loss: 'drop',
          label: 'Remove field name from collection app_users',
        },
      ],
    });
  });

  it('fills a new required field in the renamed collection', () => {
    const result = plan({
      from: users('from'),
      to: users('to', { collection: 'app_users', fields: ['email', 'name'] }),
      schema: live,
    });
    expect({
      ...planned(result),
      temporaryValues: result.kind === 'success' ? result.temporaryValues : result,
    }).toEqual({
      labels: [
        'Rename collection users to app_users',
        'Fill field name in collection app_users where it is missing or null',
        'Update validator on app_users (added: name)',
      ],
      classes: ['widening', 'widening', 'widening'],
      applied: [],
      dataLoss: [],
      temporaryValues: [
        {
          operationIndex: 1,
          subject: { kind: 'field', namespaceId: NS, model: 'User', field: 'name' },
          value: '""',
        },
      ],
    });
  });

  it('renames the stored field of a field that keeps its name on a model a statement renames', () => {
    expect(
      planned(
        plan({
          from: users('from', { model: 'Account' }),
          to: users('to', { collection: 'app_users', email: 'email_address' }),
          schema: live,
          statements: [renameModel('Account', 'User')],
        }),
      ),
    ).toEqual({
      labels: [
        'Rename collection users to app_users',
        'Rename field email to email_address in collection app_users',
        'Update validator on app_users (added: email_address; removed: email)',
      ],
      classes: ['widening', 'widening', 'widening'],
      applied: [[0]],
      dataLoss: [],
    });
  });

  it('refuses a new model in the collection a rename frees, since a stopped migration could not be run again', () => {
    const to = contract(
      'to',
      {
        User: { collection: 'app_users', fields: ['_id', 'email'] },
        Legacy: { collection: 'users', fields: ['_id', 'note'] },
      },
      { app_users: { required: ['email'] }, users: { required: ['note'] } },
    );
    expect(plan({ from: users('from'), to, schema: live })).toEqual({
      kind: 'failure',
      conflicts: [
        {
          kind: 'MIGRATION.CHANGE_CANNOT_BE_PLANNED',
          summary:
            'Cannot rename collection "users" to "app_users": the destination stores model "Legacy" in collection "users", the name the rename frees',
          why: 'The collection of model "User" changes from "users" to "app_users", and the destination stores model "Legacy" in collection "users". MongoDB applies a migration\'s operations one at a time, without a transaction, and knows that an operation already ran only from the documents. A collection rename runs again only while its old collection exists and its new one does not. Once collection "users" exists again, a migration that stopped after the rename cannot be run again to finish it. Make the change in two plans. First, in the contract source, rename collection "users" to "app_users" and leave collection "users" out; then run `prisma contract emit`; then plan and apply that. Second, add what the destination stores in collection "users"; then run `prisma contract emit`; then plan again.',
        },
      ],
    });
  });

  it('refuses a model rename statement whose old collection a new model takes, naming the statement', () => {
    const statement = renameModel('User', 'Member');
    const to = contract(
      'to',
      {
        Member: { collection: 'members', fields: ['_id', 'email'] },
        Legacy: { collection: 'users', fields: ['_id', 'note'] },
      },
      { members: { required: ['email'] }, users: { required: ['note'] } },
    );
    expect(plan({ from: users('from'), to, schema: live, statements: [statement] })).toEqual({
      kind: 'failure',
      conflicts: [
        {
          kind: 'MIGRATION.STATEMENT_REFUSED',
          summary:
            'Cannot rename model "User" to "Member": the destination stores model "Legacy" in collection "users", the name the rename frees',
          why: 'Model "User" is renamed to "Member", which renames collection "users" to "members", and the destination stores model "Legacy" in collection "users". MongoDB applies a migration\'s operations one at a time, without a transaction, and knows that an operation already ran only from the documents. A collection rename runs again only while its old collection exists and its new one does not. Once collection "users" exists again, a migration that stopped after the rename cannot be run again to finish it. Make the change in two plans. First, in the contract source, rename collection "users" to "members" and leave collection "users" out; then run `prisma contract emit`; then plan and apply that with the same statement. Second, add what the destination stores in collection "users"; then run `prisma contract emit`; then plan again without it.',
          refusedStatement: statement,
        },
      ],
    });
  });

  it('plans as without the rename when the old collection is not managed in the origin contract', () => {
    expect(
      planned(
        plan({
          from: users('from', { control: 'external' }),
          to: users('to', { collection: 'app_users' }),
          schema: live,
        }),
      ),
    ).toEqual({
      labels: ['Create collection app_users'],
      classes: ['additive'],
      applied: [],
      dataLoss: [],
    });
  });

  it('plans as without the rename, and advises renaming by hand, when the new collection is not managed in the destination contract', () => {
    expect(
      planned(
        plan({
          from: users('from'),
          to: users('to', { collection: 'app_users', control: 'external' }),
          schema: live,
        }),
      ),
    ).toEqual({
      labels: ['Drop collection users'],
      classes: ['destructive'],
      applied: [],
      dataLoss: [
        {
          operationIndex: 0,
          subject: { kind: 'model', namespaceId: NS, model: 'User' },
          loss: 'drop',
          label: 'Drop collection users',
          keepDataAdvice:
            'To keep its documents, rename collection "users" to "app_users" instead. The plan does not rename it: a plan renames the collection of a model that keeps its name only when the control policy of the collection is "managed" in both contracts. With db update, rename the collection in the database yourself, for example db.getCollection("users").renameCollection("app_users") in mongosh, then run db update. With migration plan, plan it, passing --delete User to answer its question; in its migration.ts put renameCollection("users", "app_users") right after the drops of indexes on "users", if there are any, and before every other operation, imported with the other operations, delete the drop of "users", and delete the create of "app_users" if there is one; run node on that migration.ts so it writes ops.json again; then apply it with prisma db migrate.',
        },
      ],
    });
  });

  it('plans as without the rename when the plan has no origin contract', () => {
    expect(
      planned(plan({ from: null, to: users('to', { collection: 'app_users' }), schema: live })),
    ).toEqual({
      labels: ['Create collection app_users', 'Drop collection users'],
      classes: ['additive', 'destructive'],
      applied: [],
      dataLoss: [
        {
          operationIndex: 1,
          subject: { kind: 'storage', name: 'users' },
          loss: 'drop',
          label: 'Drop collection users',
        },
      ],
    });
  });
});

describe('MongoMigrationPlanner, a name both contracts keep whose storage MongoDB cannot rename', () => {
  const readings = (seed: string, collection: string, at: string) =>
    contract(
      seed,
      {
        Reading: {
          collection,
          fields: ['_id', 'at', 'value'],
          storedAs: { value: at },
        },
      },
      { [collection]: { timeField: 'at' } },
    );
  const liveReadings = [schemaCollection('readings', { timeseries: true })];

  it('refuses the rename of a time-series collection, naming the contract change and no statement', () => {
    expect(
      plan({
        from: readings('from', 'readings', 'value'),
        to: readings('to', 'measurements', 'value'),
        schema: liveReadings,
      }),
    ).toEqual({
      kind: 'failure',
      conflicts: [
        {
          kind: 'MIGRATION.CHANGE_CANNOT_BE_PLANNED',
          summary:
            'Cannot rename collection "readings" to "measurements": collection "readings" is a time-series collection',
          why: 'The collection of model "Reading" changes from "readings" to "measurements", and MongoDB can rename a time-series collection only from version 9.0 on, so Prisma plans no such rename. Store the models in "readings" again (with collection: "readings" on the model in TypeScript, or @@map("readings") in PSL); then run `prisma contract emit`; then run the command again. To start the collection under its new name without its documents, remove the model in one change and add it back in a second.',
        },
      ],
    });
  });

  it('refuses the rename of a field of a time-series collection, naming the contract change and no statement', () => {
    expect(
      plan({
        from: readings('from', 'readings', 'value'),
        to: readings('to', 'readings', 'reading'),
        schema: liveReadings,
      }),
    ).toEqual({
      kind: 'failure',
      conflicts: [
        {
          kind: 'MIGRATION.CHANGE_CANNOT_BE_PLANNED',
          summary:
            'Cannot rename field "value" to "reading" in collection "readings": collection "readings" is a time-series collection',
          why: 'The stored name of field "Reading.value" changes from "value" to "reading", and MongoDB updates the documents of a time-series collection only through its metaField, so the plan cannot move the values of a field in them. Give the field its stored name "value" again (with .mongo({ field: "value" }) in TypeScript, or @map("value") in PSL); then run `prisma contract emit`; then run the command again.',
        },
      ],
    });
  });

  it('refuses the rename of a stored name MongoDB reads as a path, naming the contract change and no statement', () => {
    expect(
      plan({
        from: users('from', { email: 'contact.email' }),
        to: users('to', { email: 'email' }),
        schema: [schemaCollection('users', { required: ['contact.email'] })],
      }),
    ).toEqual({
      kind: 'failure',
      conflicts: [
        {
          kind: 'MIGRATION.CHANGE_CANNOT_BE_PLANNED',
          summary:
            'Cannot rename field "contact.email" to "email" in collection "users": the stored name "contact.email" cannot be rewritten',
          why: 'The stored name of field "User.email" changes from "contact.email" to "email". MongoDB reads a name containing "." as a path into embedded documents, so the plan cannot move its values. Give the field its stored name "contact.email" again (with @map("contact.email") in PSL); then run `prisma contract emit`; then run the command again.',
        },
      ],
    });
  });
});
