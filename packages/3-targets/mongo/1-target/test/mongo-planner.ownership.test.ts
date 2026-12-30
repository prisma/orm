import { describe, expect, it } from 'vitest';
import {
  contract,
  ownershipOf,
  plan,
  planned,
  refusal,
  renameModel,
  schemaCollection,
} from './mongo-statement-fixtures';

const FIELDS = ['_id', 'name'];
const declared = { unique: ['name'], required: ['name'] };

const usersOnly = contract(
  'users',
  { User: { collection: 'users', fields: FIELDS } },
  { users: declared },
);
const usersAndEvents = contract(
  'users-and-events',
  {
    User: { collection: 'users', fields: FIELDS },
    Event: { collection: 'events', fields: FIELDS },
  },
  { users: declared, events: declared },
);
const eventsMoved = contract(
  'events-moved',
  {
    User: { collection: 'users', fields: FIELDS },
    Event: { collection: 'app_events', fields: FIELDS },
  },
  { users: declared, app_events: declared },
);
const eventsRenamed = contract(
  'events-renamed',
  {
    User: { collection: 'users', fields: FIELDS },
    AppEvent: { collection: 'app_events', fields: FIELDS },
  },
  { users: declared, app_events: declared },
);

const usersAndEventsSchema = [
  schemaCollection('events', declared),
  schemaCollection('users', declared),
];
const NOTHING = { applied: [], classes: [], dataLoss: [], labels: [] };

describe('MongoMigrationPlanner, collections of other contract spaces', () => {
  it.each([
    { origin: 'no origin contract', from: null },
    { origin: 'an origin contract that never had the collection', from: usersOnly },
    { origin: 'an origin contract the collection moved out of', from: usersAndEvents },
  ])('plans nothing for a collection another space declares, with $origin', ({ from }) => {
    expect(
      planned(
        plan({
          from,
          to: usersOnly,
          schema: usersAndEventsSchema,
          ownership: ownershipOf('users', 'events'),
        }),
      ),
    ).toEqual(NOTHING);
  });

  it('gives no warning about it under a default control policy that is not managed', () => {
    const result = plan({
      from: null,
      to: { ...usersOnly, defaultControlPolicy: 'external' },
      schema: usersAndEventsSchema,
      ownership: ownershipOf('users', 'events'),
    });

    expect(result).toMatchObject({ kind: 'success' });
    expect(result).not.toHaveProperty('warnings');
  });

  it('plans under a policy that allows no drop, as db init does', () => {
    expect(
      planned(
        plan({
          from: null,
          to: usersOnly,
          schema: usersAndEventsSchema,
          policy: { allowedOperationClasses: ['additive'] },
          ownership: ownershipOf('users', 'events'),
        }),
      ),
    ).toEqual(NOTHING);
  });

  it('drops a collection no space declares, and its index', () => {
    expect(
      planned(
        plan({
          from: null,
          to: usersOnly,
          schema: [...usersAndEventsSchema, schemaCollection('orphans', declared)],
          ownership: ownershipOf('users', 'events'),
        }),
      ),
    ).toEqual({
      applied: [],
      classes: ['widening', 'destructive'],
      dataLoss: [
        {
          operationIndex: 1,
          loss: 'drop',
          label: 'Drop collection orphans',
          subject: { kind: 'storage', name: 'orphans' },
        },
      ],
      labels: ['Drop index name_1 on orphans (name:1)', 'Drop collection orphans'],
    });
  });

  it('still changes a collection the planned space declares itself', () => {
    expect(
      planned(
        plan({
          from: null,
          to: usersOnly,
          schema: [schemaCollection('users', { unique: ['name', 'email'], required: ['name'] })],
          ownership: ownershipOf('users', 'events'),
        }),
      ).labels,
    ).toEqual(['Drop index email_1 on users (email:1)']);
  });

  it('refuses a rename statement out of a collection another space declares', () => {
    expect(
      refusal(
        plan({
          from: usersAndEvents,
          to: eventsRenamed,
          schema: usersAndEventsSchema,
          statements: [renameModel('Event', 'AppEvent')],
          ownership: ownershipOf('users', 'app_events', 'events'),
        }),
      ),
    ).toEqual([
      {
        kind: 'MIGRATION.STATEMENT_REFUSED',
        summary:
          'Cannot rename model "Event" to "AppEvent": another contract space declares collection "events"',
        why: 'The statement renames collection "events" to "app_events", which would take that contract space\'s collection away. If collection "events" holds the documents of model "Event", make this change first, without the extension that declares the collection, or with the version you used before if the project already has it. Run `prisma contract emit` after each change of the extension, and apply this change to every database before you add or upgrade it, because a command applies an extension\'s migrations before the application\'s. If the documents belong to the extension, leave out this statement: collection "events" then stays as it is, and collection "app_events" starts without documents. If a database has not run the extension\'s migration that creates collection "events", and the collection has other options or another validator there than that migration gives it, the command that applies the extension then stops: don\'t drop the collection, although its message offers that, but follow the steps in the section named next, which say how to keep the documents. Before you do either, read "Moving a model off a collection an extension declares" in the error reference for MIGRATION.PLANNING_FAILED, which has the steps and says how to build a new database afterwards.',
      },
    ]);
  });

  describe('when two models leave the collection together', () => {
    const twoModels = (seed: string, login: string, audit: string, collection: string) =>
      contract(
        seed,
        {
          [login]: { collection, fields: FIELDS },
          [audit]: { collection, fields: FIELDS },
        },
        { [collection]: {} },
      );
    const from = twoModels('from', 'Login', 'Logout', 'events');
    const startEmptyAdvice = (
      to: ReturnType<typeof twoModels>,
      statements: readonly ReturnType<typeof renameModel>[],
    ) =>
      refusal(
        plan({
          from,
          to,
          schema: [schemaCollection('events')],
          statements,
          ownership: ownershipOf('app_events', 'events'),
        }),
      ).map(({ why }) => why?.slice(why.indexOf('If the documents belong')));

    it('says to leave out both statements when both are renamed', () => {
      const advice =
        'If the documents belong to the extension, leave out each statement that renames models "Login" and "Logout": collection "events" then stays as it is, and collection "app_events" starts without documents. If a database has not run the extension\'s migration that creates collection "events", and the collection has other options or another validator there than that migration gives it, the command that applies the extension then stops: don\'t drop the collection, although its message offers that, but follow the steps in the section named next, which say how to keep the documents. Before you do either, read "Moving a model off a collection an extension declares" in the error reference for MIGRATION.PLANNING_FAILED, which has the steps and says how to build a new database afterwards.';
      expect(
        startEmptyAdvice(twoModels('to', 'SignIn', 'SignOut', 'app_events'), [
          renameModel('Login', 'SignIn'),
          renameModel('Logout', 'SignOut'),
        ]),
      ).toEqual([advice, advice]);
    });

    it('says to remove both models when only one is renamed, since the other still moves the collection', () => {
      expect(
        startEmptyAdvice(twoModels('to', 'SignIn', 'Logout', 'app_events'), [
          renameModel('Login', 'SignIn'),
        ]),
      ).toEqual([
        'If the documents belong to the extension, remove models "SignIn" and "Logout" from the contract source in one change and add them back in a second, which starts collection "app_events" without documents. If a database has not run the extension\'s migration that creates collection "events", and the collection has other options or another validator there than that migration gives it, the command that applies the extension then stops: don\'t drop the collection, although its message offers that, but follow the steps in the section named next, which say how to keep the documents. Before you do either, read "Moving a model off a collection an extension declares" in the error reference for MIGRATION.PLANNING_FAILED, which has the steps and says how to build a new database afterwards.',
      ]);
    });
  });

  it('leaves the collection as it is when that statement is left out', () => {
    expect(
      planned(
        plan({
          from: usersAndEvents,
          to: eventsRenamed,
          schema: usersAndEventsSchema,
          ownership: ownershipOf('users', 'app_events', 'events'),
        }),
      ),
    ).toMatchObject({
      dataLoss: [],
      labels: ['Create collection app_events', 'Create index name_1 on app_events (name:1)'],
    });
  });

  it('refuses the rename when a model of that collection changes its collection', () => {
    expect(
      refusal(
        plan({
          from: usersAndEvents,
          to: eventsMoved,
          schema: usersAndEventsSchema,
          ownership: ownershipOf('users', 'app_events', 'events'),
        }),
      ),
    ).toEqual([
      {
        kind: 'MIGRATION.CHANGE_CANNOT_BE_PLANNED',
        summary:
          'Cannot rename collection "events" to "app_events": another contract space declares collection "events"',
        why: 'The collection of model "Event" changes from "events" to "app_events", and another contract space declares collection "events", so a rename would take that contract space\'s collection away. If collection "events" holds the documents of model "Event", make this change first, without the extension that declares the collection, or with the version you used before if the project already has it. Run `prisma contract emit` after each change of the extension, and apply this change to every database before you add or upgrade it, because a command applies an extension\'s migrations before the application\'s. If the documents belong to the extension, remove model "Event" from the contract source in one change and add it back in a second, which starts collection "app_events" without documents. If a database has not run the extension\'s migration that creates collection "events", and the collection has other options or another validator there than that migration gives it, the command that applies the extension then stops: don\'t drop the collection, although its message offers that, but follow the steps in the section named next, which say how to keep the documents. Before you do either, read "Moving a model off a collection an extension declares" in the error reference for MIGRATION.PLANNING_FAILED, which has the steps and says how to build a new database afterwards.',
      },
    ]);
  });
});
