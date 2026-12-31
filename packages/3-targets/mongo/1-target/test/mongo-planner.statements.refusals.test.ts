import { asNamespaceId } from '@internal/contract/types';
import type { ResolvedMigrationStatement } from '@internal/framework-components/control';
import type { FutureCase } from '@internal/utils/types';
import { describe, expect, it } from 'vitest';
import {
  contract,
  NS,
  plan,
  profiles,
  profilesSchema,
  refusal,
  renameField,
  renameModel,
  schemaCollection,
  users,
} from './mongo-statement-fixtures';

describe('MongoMigrationPlanner, statements it refuses', () => {
  it('refuses renaming a namespace', () => {
    expect(
      refusal(
        plan({
          from: profiles,
          to: profiles,
          schema: profilesSchema,
          statements: [
            {
              kind: 'rename',
              entity: 'namespace',
              from: asNamespaceId('billing'),
              to: asNamespaceId('finance'),
            },
          ],
        }),
      ),
    ).toEqual([
      {
        kind: 'MIGRATION.STATEMENT_REFUSED',
        summary:
          'Cannot rename namespace "billing" to "finance": MongoDB does not rename namespaces in this release',
        why: 'Leave out this statement.',
      },
    ]);
  });

  it('refuses renaming _id', () => {
    const to = contract(
      'to',
      { Profile: { collection: 'profiles', fields: ['key', 'name'] } },
      { profiles: { unique: ['name'], required: ['name'] } },
    );
    expect(
      refusal(
        plan({
          from: profiles,
          to,
          schema: profilesSchema,
          statements: [renameField('Profile', '_id', 'Profile', 'key')],
        }),
      ),
    ).toEqual([
      {
        kind: 'MIGRATION.STATEMENT_REFUSED',
        summary: 'Cannot rename field "Profile._id" to "Profile.key": it renames _id',
        why: 'MongoDB does not let a document change its _id. Leave out this statement.',
      },
    ]);
  });

  it('refuses renaming a stored field whose name MongoDB reads as a path, and says to rename it by hand', () => {
    const named = (field: string) =>
      contract(
        field,
        { Profile: { collection: 'profiles', fields: ['_id', field] } },
        { profiles: {} },
      );
    expect(
      refusal(
        plan({
          from: named('o.d'),
          to: named('od'),
          schema: [schemaCollection('profiles')],
          statements: [renameField('Profile', 'o.d', 'Profile', 'od')],
        }),
      ),
    ).toEqual([
      {
        kind: 'MIGRATION.STATEMENT_REFUSED',
        summary:
          'Cannot rename field "Profile.o.d" to "Profile.od": the stored name "o.d" cannot be rewritten',
        why: 'MongoDB reads a name containing "." as a path into embedded documents, so a statement cannot move its values. Rename it in the database yourself, or leave out this statement.',
      },
    ]);
  });

  it('refuses a stored name MongoDB reads as a path or an operator', () => {
    const to = (field: string) =>
      contract(
        field,
        { Profile: { collection: 'profiles', fields: ['_id', field] } },
        { profiles: {} },
      );
    expect(
      ['a.b', '$a'].flatMap((field) =>
        refusal(
          plan({
            from: to('name'),
            to: to(field),
            schema: [schemaCollection('profiles')],
            statements: [renameField('Profile', 'name', 'Profile', field)],
          }),
        ).map(({ summary }) => summary),
      ),
    ).toEqual([
      'Cannot rename field "Profile.name" to "Profile.a.b": the stored name "a.b" cannot be written',
      'Cannot rename field "Profile.name" to "Profile.$a": the stored name "$a" cannot be written',
    ]);
  });

  it('refuses renaming a time-series collection, a collection the schema does not have, and onto a name it already has', () => {
    const statements = [renameModel('Profile', 'User')];
    expect(
      [
        [schemaCollection('profiles', { unique: ['name'], required: ['name'], timeseries: true })],
        [],
        [...profilesSchema, schemaCollection('users')],
      ].flatMap((schema) =>
        refusal(plan({ from: profiles, to: users, schema, statements })).map(
          ({ summary }) => summary,
        ),
      ),
    ).toEqual([
      'Cannot rename model "Profile" to "User": collection "profiles" is a time-series collection',
      'Cannot rename model "Profile" to "User": the schema being planned from has no collection "profiles"',
      'Cannot rename model "Profile" to "User": the schema being planned from already has a collection "users"',
    ]);
  });

  it('gives both routes for a time-series collection, each saying to stop writes until the source is dropped, and names a copy that is safe to run again after the drop', () => {
    expect(
      refusal(
        plan({
          from: profiles,
          to: users,
          schema: [schemaCollection('profiles', { timeseries: true })],
          statements: [renameModel('Profile', 'User')],
        }),
      ).map(({ why }) => why),
    ).toEqual([
      'MongoDB can rename a time-series collection only from version 9.0 on, so Prisma plans no such rename. Leave out this statement. With db update, first create collection "users" yourself with the time-series options of collection "profiles", which db.getCollectionInfos({ name: "profiles" }) shows in mongosh; then stop writes to collections "profiles" and "users"; then copy the documents into it; then run db update with --delete naming the model, which drops "profiles". Allow writes again only once it has run, re-runs included: a document written to "profiles" after the copy is dropped with it, and an $out stage replaces collection "users" with what it read, so a document written there while the copy runs is lost. With migration plan, plan with --delete naming the model; the migration.ts it writes creates collection "users". In it, add a dataTransform right after that creation and before the drop of collection "profiles". Collection "users" is a time-series collection, which a $merge stage cannot write into, and an $out stage replaces everything it holds. So its run reads the documents collection "users" holds, adds those of collection "profiles" with a $unionWith stage, and writes them all back with an $out stage, which rewrites the whole collection:\n\n  rawAggregate("users", [\n    { $unionWith: "profiles" },\n    { $out: "users" },\n  ])\n\nThe copy has no check, so it runs again on every run of the migration; once collection "profiles" is dropped, it adds nothing. If the apply stops after the copy has started and before the drop has finished, follow the steps under MIGRATION.COPY_OUTCOME_UNKNOWN in the error reference before you run db migrate again. Otherwise it can copy the documents of collection "profiles" into collection "users" a second time. Until then, delete nothing by hand: the copy may not have finished, so collection "profiles" may hold the only copy.\n\nThen run that migration.ts to emit its ops.json; then stop writes to collections "profiles" and "users"; then apply it with db migrate. Allow writes again only once it has applied, re-runs included: a document written to "profiles" after the copy is dropped with it, and an $out stage replaces collection "users" with what it read, so a document written there while the copy runs is lost.',
    ]);
  });

  it('refuses a collection name MongoDB rejects', () => {
    const to = (collection: string) =>
      contract('to', { User: { collection, fields: ['_id', 'name'] } }, { [collection]: {} });
    expect(
      ['a$b', 'system.users', 'a\0b'].flatMap((collection) =>
        refusal(
          plan({
            from: profiles,
            to: to(collection),
            schema: profilesSchema,
            statements: [renameModel('Profile', 'User')],
          }),
        ).map(({ summary }) => summary),
      ),
    ).toEqual([
      'Cannot rename model "Profile" to "User": MongoDB does not accept the collection name "a$b": it contains "$"',
      'Cannot rename model "Profile" to "User": MongoDB does not accept the collection name "system.users": it starts with "system.", which MongoDB reserves',
      'Cannot rename model "Profile" to "User": MongoDB does not accept the collection name "a\0b": it contains a null character',
    ]);
  });

  it('refuses a field stored on one side of the statement only', () => {
    const to = contract(
      'to',
      { Profile: { collection: 'profiles', fields: ['_id', 'name'], relations: ['owner'] } },
      { profiles: { unique: ['name'], required: ['name'] } },
    );
    const from = contract(
      'from',
      { Profile: { collection: 'profiles', fields: ['_id', 'name', 'ownerName'] } },
      { profiles: { unique: ['name'], required: ['name'] } },
    );
    expect(
      refusal(
        plan({
          from,
          to,
          schema: profilesSchema,
          statements: [renameField('Profile', 'ownerName', 'Profile', 'owner')],
        }),
      ).map(({ summary }) => summary),
    ).toEqual([
      'Cannot rename field "Profile.ownerName" to "Profile.owner": the field is stored in documents on one side of the statement only',
    ]);
  });

  it('refuses a statement on a collection whose control policy is not managed', () => {
    const to = contract(
      'to',
      { User: { collection: 'users', fields: ['_id', 'name'] } },
      { users: { unique: ['name'], required: ['name'], control: 'external' } },
    );
    expect(
      refusal(
        plan({
          from: profiles,
          to,
          schema: profilesSchema,
          statements: [renameModel('Profile', 'User')],
        }),
      ).map(({ summary }) => summary),
    ).toEqual([
      'Cannot rename model "Profile" to "User": collection "users" has control policy "external"',
    ]);
  });

  it("refuses a field rename when the model's collection changes and the plan does not rename it", () => {
    const statement = renameField('Profile', 'name', 'Profile', 'fullName');
    const from = contract(
      'from',
      { Profile: { collection: 'profiles', fields: ['_id', 'name'] } },
      { profiles: { unique: ['name'], required: ['name'], control: 'tolerated' } },
    );
    const to = contract(
      'to',
      { Profile: { collection: 'users', fields: ['_id', 'fullName'] } },
      { users: {} },
    );
    expect(plan({ from, to, schema: profilesSchema, statements: [statement] })).toEqual({
      kind: 'failure',
      conflicts: [
        {
          kind: 'MIGRATION.STATEMENT_REFUSED',
          summary:
            'Cannot rename field "Profile.name" to "Profile.fullName": the model\'s collection changes from "profiles" to "users", and the plan does not rename it',
          why: 'The plan renames a collection only when every model stored in it moves to the same new collection, its control policy is "managed" in both contracts, and the schema being planned from has the old collection and not the new one, so the field would be renamed in a collection the destination does not store the model in. Leave out this statement.',
          refusedStatement: statement,
        },
      ],
    });
  });

  it('refuses a field rename of a model that changes its name and collection with no model statement, and says which to add', () => {
    expect(
      refusal(
        plan({
          from: profiles,
          to: contract(
            'to',
            { User: { collection: 'users', fields: ['_id', 'fullName'] } },
            { users: {} },
          ),
          schema: profilesSchema,
          statements: [renameField('Profile', 'name', 'User', 'fullName')],
        }),
      ),
    ).toEqual([
      {
        kind: 'MIGRATION.STATEMENT_REFUSED',
        summary:
          'Cannot rename field "User.name" to "User.fullName": the model\'s collection changes from "profiles" to "users", and the plan does not rename it',
        why: 'Add --rename Profile:User before this statement, so the collection is renamed with its documents.',
      },
    ]);
  });
});

describe('MongoMigrationPlanner, a variant rename that keeps its discriminator value', () => {
  const tasks = (seed: string, variant: string, value: string) =>
    contract(
      seed,
      {
        Task: {
          collection: 'tasks',
          fields: ['_id', 'type'],
          discriminator: 'type',
          variants: { [variant]: value, Feature: 'feature' },
        },
        [variant]: { collection: 'tasks', fields: ['score'], base: 'Task' },
        Feature: { collection: 'tasks', fields: ['priority'], base: 'Task' },
      },
      { tasks: {} },
    );

  it('plans nothing when the value is kept', () => {
    const keep = tasks('to', 'Defect', 'bug');
    const result = plan({
      from: tasks('from', 'Bug', 'bug'),
      to: keep,
      schema: [schemaCollection('tasks')],
      statements: [renameModel('Bug', 'Defect')],
    });
    expect(
      result.kind === 'success' ? result.appliedStatements[0]?.operationIndexes : result,
    ).toEqual([]);
  });
});

describe('MongoMigrationPlanner, a field of a time-series collection', () => {
  const readings = (seed: string, fields: readonly string[]) =>
    contract(
      seed,
      { Reading: { collection: 'readings', fields: ['_id', 'at', ...fields] } },
      { readings: { timeField: 'at' } },
    );
  const schema = [schemaCollection('readings', { timeseries: true })];

  it('cannot be renamed, and the refusal says to keep its stored name', () => {
    expect(
      refusal(
        plan({
          from: readings('from', ['value']),
          to: readings('to', ['reading']),
          schema,
          statements: [renameField('Reading', 'value', 'Reading', 'reading')],
        }),
      ),
    ).toEqual([
      {
        kind: 'MIGRATION.STATEMENT_REFUSED',
        summary:
          'Cannot rename field "Reading.value" to "Reading.reading": collection "readings" is a time-series collection',
        why: 'MongoDB updates the documents of a time-series collection only through its metaField, so a statement cannot move the values of a field in them. Give the field its stored name "value" again (with .mongo({ field: "value" }) in TypeScript, or @map("value") in PSL); then run `prisma contract emit`; then run the command again without this statement.',
      },
    ]);
  });

  it('cannot be backfilled, and the refusal carries the --backfill statement', () => {
    const backfill: ResolvedMigrationStatement = {
      kind: 'backfill',
      entity: 'field',
      field: { namespaceId: NS, model: 'Reading', field: 'value' },
    };
    const result = plan({
      from: readings('from', []),
      to: readings('to', ['value']),
      schema,
      statements: [backfill],
    });
    expect(result.kind === 'failure' ? result.conflicts : result).toEqual([
      {
        kind: 'MIGRATION.CHANGE_CANNOT_BE_PLANNED',
        summary:
          'Cannot backfill field "value" in collection "readings": it is a time-series collection',
        why: expect.any(String),
        refusedStatement: backfill,
      },
    ]);
  });

  it('plans nothing once the stored name is kept, as the refusal says', () => {
    expect(
      plan({ from: readings('from', ['value']), to: readings('to', ['value']), schema }).kind,
    ).toBe('success');
  });

  it('cannot be removed, and the refusal says to keep it', () => {
    expect(
      refusal(plan({ from: readings('from', ['value']), to: readings('to', []), schema })),
    ).toEqual([
      {
        kind: 'MIGRATION.CHANGE_CANNOT_BE_PLANNED',
        summary:
          'Cannot remove field "value" from collection "readings": it is a time-series collection',
        why: 'MongoDB updates the documents of a time-series collection only through its metaField, so the field cannot be removed from the documents that hold it. Put the field back in the contract source, as an optional field if new documents leave it out; then run `prisma contract emit`; then run the command again.',
      },
    ]);
  });
});

describe('MongoMigrationPlanner, a model with no collection', () => {
  it('refuses a rename of a model whose documents no collection holds, naming the model', () => {
    const orphan = (seed: string, model: string) =>
      contract(seed, { [model]: { fields: ['_id', 'name'] } }, {});

    expect(
      refusal(
        plan({
          from: orphan('from', 'Orphan'),
          to: orphan('to', 'Lonely'),
          schema: [],
          statements: [renameModel('Orphan', 'Lonely')],
        }),
      ).map(({ summary }) => summary),
    ).toEqual([
      'Cannot rename model "Orphan" to "Lonely": model "Orphan" names no collection, and neither does a base or an owner',
    ]);
  });

  it('treats a rename of an entity its own release cannot produce as a bug', () => {
    expect(() =>
      plan({
        from: profiles,
        to: profiles,
        schema: profilesSchema,
        statements: [{ kind: 'rename', entity: 'later' as unknown as FutureCase }],
      }),
    ).toThrow('A rename statement has the entity "later".');
  });
});
