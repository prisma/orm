import { dataTransform, deleteDocuments, rawAggregate } from '@internal/target-mongo/migration';
import { timeouts } from '@repo/test-utils';
import { ObjectId } from 'mongodb';
import { describe, expect, it } from 'vitest';
import {
  GUEST_ONLY,
  GUEST_OR_MEMBER,
  move,
  policy,
  USERS,
  useDocumentMovesDatabase,
} from './runner-document-moves-fixtures';
import { closedSchema } from './runner-statements-fixtures';
import { contract } from './runner-stored-name-fixtures';

describe('a plan that moves documents into a collection whose validator it then replaces', {
  timeout: timeouts.spinUpMongoMemoryServer,
}, () => {
  const { db, initSignature, runOperations, plannedOperations, runStoppingAt, bothCollections } =
    useDocumentMovesDatabase('document_moves');

  describe('a target that exists', () => {
    const from = contract(
      'from',
      {
        Admin: { collection: 'users', fields: { admin: 'admin' } },
        User: { collection: 'users', fields: { user: 'user' } },
        Guest: { collection: 'members', fields: { guest: 'guest' } },
      },
      {},
      'mongo/string@1',
      { members: GUEST_ONLY },
    );
    const to = contract(
      'to',
      {
        Admin: { collection: 'users', fields: { admin: 'role' } },
        Member: { collection: 'members', fields: { user: 'user' } },
        Guest: { collection: 'members', fields: { guest: 'guest' } },
      },
      {},
      'mongo/string@1',
      { members: GUEST_OR_MEMBER },
    );
    const MOVED = {
      users: [{ role: 'Ada' }],
      members: [{ user: 'Linus' }, { guest: 'Grace' }],
    };

    async function seed() {
      await db()
        .collection('users')
        .insertMany([{ admin: 'Ada' }, { user: 'Linus' }]);
      await db().createCollection('members', {
        validator: { $jsonSchema: GUEST_ONLY },
        validationLevel: 'strict',
        validationAction: 'error',
      });
      await db().collection('members').insertOne({ guest: 'Grace' });
      await initSignature(from);
      return [...move, ...(await plannedOperations(from, to))];
    }

    it('runs with the move at the start, before the rename of the field that stays', async () => {
      const operations = await seed();
      const result = await runOperations(operations, from, to, { policy });
      expect({
        labels: operations.map(({ label }) => label),
        ok: result.ok,
        ...(await bothCollections()),
      }).toEqual({
        labels: [
          'Data transform: move User to members',
          'Delete the documents of collection users matching {"user":{"$exists":true}}',
          'Rename field admin to role in collection users',
          'Update validator on members (added: user)',
        ],
        ok: true,
        ...MOVED,
      });
    });

    it.each([
      'Delete the documents of collection users matching {"user":{"$exists":true}}',
      'Update validator on members (added: user)',
    ])('finishes when run again after it stopped at "%s"', async (stopAt) => {
      const operations = await seed();
      const stopped = await runStoppingAt(operations, from, to, stopAt);
      const afterStop = await bothCollections();
      const again = await runOperations(operations, from, to, { policy });
      expect({ stopped, afterStop, ok: again.ok, ...(await bothCollections()) }).toEqual({
        stopped: 'stopped',
        afterStop: stopAt.startsWith('Delete')
          ? { users: [{ admin: 'Ada' }, { user: 'Linus' }], members: MOVED.members }
          : { users: [{ role: 'Ada' }], members: MOVED.members },
        ok: true,
        ...MOVED,
      });
    });
  });

  it('runs with the move right after the rename of another collection to the target', async () => {
    const from = contract(
      'from',
      {
        Admin: { collection: 'users', fields: { admin: 'admin' } },
        User: { collection: 'users', fields: { user: 'user' } },
        Guest: { collection: 'guests', fields: { guest: 'guest' } },
      },
      {},
      'mongo/string@1',
      { guests: GUEST_ONLY },
    );
    const to = contract(
      'to',
      {
        Admin: { collection: 'users', fields: { admin: 'admin' } },
        Member: { collection: 'members', fields: { user: 'user' } },
        Guest: { collection: 'members', fields: { guest: 'guest' } },
      },
      {},
      'mongo/string@1',
      { members: GUEST_OR_MEMBER },
    );
    await db()
      .collection('users')
      .insertMany([{ admin: 'Ada' }, { user: 'Linus' }]);
    await db().createCollection('guests', {
      validator: { $jsonSchema: GUEST_ONLY },
      validationLevel: 'strict',
      validationAction: 'error',
    });
    await db().collection('guests').insertOne({ guest: 'Grace' });
    await initSignature(from);
    const [rename, ...rest] = await plannedOperations(from, to);
    if (rename === undefined) throw new Error('Expected a plan');
    const operations = [rename, ...move, ...rest];
    const result = await runOperations(operations, from, to, { policy });
    expect({
      labels: operations.map(({ label }) => label),
      ok: result.ok,
      ...(await bothCollections()),
    }).toEqual({
      labels: [
        'Rename collection guests to members',
        'Data transform: move User to members',
        'Delete the documents of collection users matching {"user":{"$exists":true}}',
        'Update validator on members (added: user)',
      ],
      ok: true,
      users: [{ admin: 'Ada' }],
      members: [{ user: 'Linus' }, { guest: 'Grace' }],
    });
  });

  it("writes the moving model's new stored names in the copy into a target with a closed validator", async () => {
    const from = contract(
      'from',
      {
        Admin: { collection: 'users', fields: { admin: 'admin' } },
        User: { collection: 'users', fields: { user: 'user', name: 'name' } },
        Guest: { collection: 'members', fields: { guest: 'guest' } },
      },
      {},
      'mongo/string@1',
      { members: GUEST_ONLY },
    );
    const to = contract(
      'to',
      {
        Admin: { collection: 'users', fields: { admin: 'admin' } },
        Member: { collection: 'members', fields: { user: 'user', name: 'fullName' } },
        Guest: { collection: 'members', fields: { guest: 'guest' } },
      },
      {},
      'mongo/string@1',
      { members: { bsonType: 'object', anyOf: [GUEST_ONLY, closedSchema(['user', 'fullName'])] } },
    );
    await db()
      .collection('users')
      .insertMany([{ admin: 'Ada' }, { user: 'linus', name: 'Linus' }]);
    await db().createCollection('members', {
      validator: { $jsonSchema: GUEST_ONLY },
      validationLevel: 'strict',
      validationAction: 'error',
    });
    await db().collection('members').insertOne({ guest: 'Grace' });
    await initSignature(from);
    const copy = await dataTransform('move User to members', {
      run: () =>
        rawAggregate(
          'users',
          [
            USERS,
            { $set: { fullName: '$name' } },
            { $unset: ['name'] },
            { $merge: { into: 'members' } },
          ],
          { bypassDocumentValidation: true },
        ),
    });
    const operations = [
      copy,
      deleteDocuments({ collection: 'users', filter: { user: { $exists: true } } }),
      ...(await plannedOperations(from, to)),
    ];
    const result = await runOperations(operations, from, to, { policy });
    expect({
      labels: operations.map(({ label }) => label),
      ok: result.ok,
      ...(await bothCollections()),
    }).toEqual({
      labels: [
        'Data transform: move User to members',
        'Delete the documents of collection users matching {"user":{"$exists":true}}',
        'Update validator on members (added: user, fullName)',
      ],
      ok: true,
      users: [{ admin: 'Ada' }],
      members: [{ user: 'linus', fullName: 'Linus' }, { guest: 'Grace' }],
    });
  });

  it('drops in the copy the field the moving model no longer stores, so the closed validator of the target accepts the moved documents', async () => {
    const from = contract(
      'from',
      {
        Admin: { collection: 'users', fields: { admin: 'admin' } },
        User: { collection: 'users', fields: { user: 'user', extra: 'extra' } },
        Guest: { collection: 'members', fields: { guest: 'guest' } },
      },
      {},
      'mongo/string@1',
      { members: GUEST_ONLY },
    );
    const to = contract(
      'to',
      {
        Admin: { collection: 'users', fields: { admin: 'admin' } },
        Member: { collection: 'members', fields: { user: 'user' } },
        Guest: { collection: 'members', fields: { guest: 'guest' } },
      },
      {},
      'mongo/string@1',
      { members: GUEST_OR_MEMBER },
    );
    await db()
      .collection('users')
      .insertMany([{ admin: 'Ada' }, { user: 'Linus', extra: 'x' }]);
    await db().createCollection('members', {
      validator: { $jsonSchema: GUEST_ONLY },
      validationLevel: 'strict',
      validationAction: 'error',
    });
    await db().collection('members').insertOne({ guest: 'Grace' });
    await initSignature(from);
    const copy = await dataTransform('move User to members', {
      run: () =>
        rawAggregate('users', [USERS, { $unset: ['extra'] }, { $merge: { into: 'members' } }], {
          bypassDocumentValidation: true,
        }),
    });
    const operations = [
      copy,
      deleteDocuments({ collection: 'users', filter: { user: { $exists: true } } }),
      ...(await plannedOperations(from, to)),
    ];
    const result = await runOperations(operations, from, to, { policy });
    expect({ ok: result.ok, ...(await bothCollections()) }).toEqual({
      ok: true,
      users: [{ admin: 'Ada' }],
      members: [{ user: 'Linus' }, { guest: 'Grace' }],
    });
  });

  it('stops at the validator check and says that the copy, which has no check, runs again', async () => {
    const from = contract(
      'from',
      {
        Admin: { collection: 'users', fields: { admin: 'admin' } },
        User: { collection: 'users', fields: { user: 'user' } },
        Guest: { collection: 'members', fields: { guest: 'guest' } },
      },
      {},
      'mongo/string@1',
      { members: GUEST_ONLY },
    );
    const to = contract(
      'to',
      {
        Admin: { collection: 'users', fields: { admin: 'role' } },
        Member: { collection: 'members', fields: { user: 'user' } },
        Guest: { collection: 'members', fields: { guest: 'guest' } },
      },
      {},
      'mongo/string@1',
      { members: GUEST_OR_MEMBER },
    );
    await db()
      .collection('users')
      .insertMany([{ admin: 'Ada' }, { user: 7 }]);
    await db().createCollection('members', {
      validator: { $jsonSchema: GUEST_ONLY },
      validationLevel: 'strict',
      validationAction: 'error',
    });
    await db().collection('members').insertOne({ guest: 'Grace' });
    await initSignature(from);
    const operations = [...move, ...(await plannedOperations(from, to))];
    const result = await runOperations(operations, from, to, { policy });
    if (result.ok) throw new Error('Expected the validator check to stop the apply');
    expect({
      code: result.failure.code,
      why: result.failure.why,
    }).toEqual({
      code: 'MIGRATION.PRECHECK_FAILED',
      why: expect.stringContaining(
        'This operation did not change the validator. Once the documents are fixed, run the command again. An operation whose check shows it already ran is skipped; an operation with no check, such as a copy in a dataTransform, runs again.',
      ),
    });
  });

  it('names the document a copy into a new collection writes and the validator rejects', async () => {
    const from = contract(
      'from',
      {
        Admin: { collection: 'users', fields: { admin: 'admin' } },
        User: { collection: 'users', fields: { user: 'user' } },
      },
      {},
    );
    const to = contract(
      'to',
      {
        Admin: { collection: 'users', fields: { admin: 'admin' } },
        Member: { collection: 'members', fields: { user: 'user' } },
      },
      {},
      'mongo/string@1',
      { members: closedSchema(['user']) },
    );
    const inserted = await db()
      .collection('users')
      .insertMany([{ admin: 'Ada' }, { user: 7 }]);
    await initSignature(from);
    const [create, ...rest] = await plannedOperations(from, to);
    if (create === undefined) throw new Error('Expected a plan');
    const copy = await dataTransform('move User to members', {
      run: () => rawAggregate('users', [USERS, { $merge: { into: 'members' } }]),
    });
    const result = await runOperations([create, copy, ...rest], from, to, { policy });
    if (result.ok) throw new Error('Expected the copy to be rejected');
    expect(result.failure.why).toContain(
      `The rejected document has _id ObjectId("${String(inserted.insertedIds[1])}"): find it with db.getCollection("users").find({ _id: ObjectId("${String(inserted.insertedIds[1])}") }) in mongosh.`,
    );
  });

  describe('a copy whose rejected document MongoDB names by an _id', () => {
    const from = contract(
      'from',
      {
        User: { collection: 'users', fields: { user: 'user' } },
        Member: { collection: 'members', fields: { user: 'user' } },
      },
      {},
      'mongo/string@1',
      { members: closedSchema(['user']) },
    );

    async function rejectedCopy(
      stages: ReadonlyArray<Record<string, unknown>>,
      targetUser = 'Linus',
    ) {
      const source = await db().collection('users').insertOne({ user: 'Linus', note: 'extra' });
      await db().createCollection('members', {
        validator: { $jsonSchema: closedSchema(['user']) },
        validationLevel: 'strict',
        validationAction: 'error',
      });
      await db().collection('members').createIndex({ user: 1 }, { unique: true });
      const target = await db().collection('members').insertOne({ user: targetUser });
      await initSignature(from);
      const copy = await dataTransform('copy User into members', {
        run: () => rawAggregate('users', [USERS, ...stages]),
      });
      const result = await runOperations([copy], from, from, { policy });
      if (result.ok) throw new Error('Expected the copy to be rejected');
      return {
        why: result.failure.why,
        sourceId: `ObjectId("${String(source.insertedId)}")`,
        targetId: `ObjectId("${String(target.insertedId)}")`,
      };
    }

    it('gives the lookup in the source for an $out that keeps _id', async () => {
      const { why, sourceId } = await rejectedCopy([{ $out: 'members' }]);
      expect(why).toContain(
        `The rejected document has _id ${sourceId}: find it with db.getCollection("users").find({ _id: ${sourceId} }) in mongosh.`,
      );
    });

    it('names the target document that the pipeline of a $merge updated', async () => {
      const { why, targetId } = await rejectedCopy([
        { $merge: { into: 'members', on: 'user', whenMatched: [{ $set: { note: 'extra' } }] } },
      ]);
      expect(why).toContain(
        `MongoDB names the rejected document by the _id ${targetId} of the document in collection members that the $merge matched or would insert, which need not be the _id of a document in collection users.`,
      );
    });

    it('names the document that a $merge with a pipeline would have inserted', async () => {
      const { why, sourceId } = await rejectedCopy(
        [{ $merge: { into: 'members', on: 'user', whenMatched: [{ $set: { note: 'extra' } }] } }],
        'Ada',
      );
      expect(why).toContain(
        `MongoDB names the rejected document by the _id ${sourceId} of the document in collection members that the $merge matched or would insert,`,
      );
    });

    it('finds only the documents that do not fit with the stages it prints', async () => {
      const setId = { $set: { _id: '$legacyId' } };
      const { why } = await rejectedCopy([setId, { $out: 'members' }]);
      expect(why).toContain(
        'without its last stage, followed by { $set: { _id: { $cond: [{ $eq: [{ $type: "$_id" }, "missing"] }, new ObjectId(), "$_id"] } } } and { $match: { $nor: [db.getCollectionInfos({ name: "members" })[0].options.validator] } }.',
      );
      await db()
        .collection('users')
        .insertMany([
          { user: 'null _id', legacyId: null },
          { user: 'missing _id' },
          { user: 'given _id', legacyId: new ObjectId() },
        ]);
      const [members] = await db().listCollections({ name: 'members' }).toArray();
      const found = await db()
        .collection('users')
        .aggregate([
          USERS,
          setId,
          { $unset: 'legacyId' },
          {
            $set: {
              _id: { $cond: [{ $eq: [{ $type: '$_id' }, 'missing'] }, new ObjectId(), '$_id'] },
            },
          },
          { $match: { $nor: [Reflect.get(Object(members), 'options').validator] } },
          { $sort: { user: 1 } },
        ])
        .toArray();
      expect(found.map(({ user }) => user)).toEqual(['Linus', 'null _id']);
    });

    it('names the rule that a document merged on another field breaks', async () => {
      const { why } = await rejectedCopy([
        { $project: { _id: 0 } },
        { $merge: { into: 'members', on: 'user' } },
      ]);
      expect(why).toContain(
        'MongoDB rejected a document that the copy writes: it has "note", which the validator does not allow.',
      );
    });

    it.each([
      ['$merge', { $merge: { into: 'members' } }],
      ['$out', { $out: 'members' }],
    ])('names the _id the stages before a %s give the document', async (_name, write) => {
      const { why } = await rejectedCopy([
        { $group: { _id: '$user', note: { $first: '$note' } } },
        write,
      ]);
      expect(why).toContain('The copy wrote the rejected document with _id "Linus".');
    });

    it.each([
      [
        'merges on another field',
        [{ $project: { _id: 0 } }, { $merge: { into: 'members', on: 'user' } }],
      ],
      ['drops _id before a $merge', [{ $project: { _id: 0 } }, { $merge: { into: 'members' } }]],
      ['drops _id before an $out', [{ $project: { _id: 0 } }, { $out: 'members' }]],
      [
        'replaces the document with an embedded one that has no _id',
        [{ $replaceRoot: { newRoot: { user: '$user', note: '$note' } } }, { $out: 'members' }],
      ],
    ])('leaves out the _id when the copy %s', async (_name, stages) => {
      const { why } = await rejectedCopy(stages);
      expect(why).not.toMatch(/ObjectId\("/);
      expect(why).toMatch(
        /Document failed validation\. (To find the documents that do not fit|MongoDB rejected a document that the copy writes: it )/,
      );
    });
  });
});
