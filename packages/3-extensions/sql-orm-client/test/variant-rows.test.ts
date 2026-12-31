import { AsyncIterableResult } from '@internal/framework-components/runtime';
import { PostgresContractSerializer } from '@internal/target-postgres/runtime';
import { describe, expect, it } from 'vitest';
import { consumeCollectionRows, describeCollectionRows } from '../src/collection-dispatch';
import { createCollectionTables } from '../src/collection-tables';
import type { Contract } from './fixtures/polymorphism/generated/contract';
import contractJson from './fixtures/polymorphism/generated/contract.json' with { type: 'json' };
import {
  buildTestContextFromContract,
  relationInclude,
  specState,
  withCapabilities,
} from './helpers';

const poly = new PostgresContractSerializer().deserializeContract<Contract>(contractJson);
const contract = withCapabilities(poly, [
  ...poly.requiredCapabilities,
  'db.jsonAgg',
  'db.outerReferencesInDerivedTables',
  'db.jsonAggWithoutTruncation',
  'db.lateral',
]);
const context = buildTestContextFromContract(contract);

type Row = Record<string, unknown>;

const resultOf = (rows: readonly Row[]) =>
  new AsyncIterableResult<Row>(
    (async function* () {
      yield* rows;
    })(),
  );

const noVariant = { severity: null, features__priority: null, epics__scope: null };
const bug = { ...noVariant, id: 1, title: 'Crash', type: 'bug', severity: 'high' };
const feature = { ...noVariant, id: 2, title: 'Dark', type: 'feature', features__priority: 7 };
const other = { ...noVariant, id: 3, title: 'Tidy', type: 'chore' };
const epic = { ...noVariant, id: 5, title: 'Move', type: 'epic', epics__scope: 'all' };
const tasks = [bug, feature, other, { ...bug, id: 4 }, epic];
const tasksAsRead = [
  { id: 1, title: 'Crash', type: 'bug', severity: 'high' },
  { id: 2, title: 'Dark', type: 'feature', priority: 7 },
  { id: 3, title: 'Tidy', type: 'chore' },
  { id: 4, title: 'Crash', type: 'bug', severity: 'high' },
  { id: 5, title: 'Move', type: 'epic', scope: 'all' },
];

const project = createCollectionTables(contract, 'public', 'Project');
const cases = {
  'of the model': {
    options: {
      context,
      modelName: 'Task',
      namespaceId: 'public',
      state: specState(createCollectionTables(contract, 'public', 'Task')),
    },
    rows: tasks,
    read: tasksAsRead,
  },
  'in a relation of several parents': {
    options: {
      context,
      modelName: 'Project',
      namespaceId: 'public',
      state: specState(project, { includes: [relationInclude(contract, 'Project', 'tasks')] }),
    },
    rows: [
      { id: 1, name: 'A', tasks: JSON.stringify([feature, bug]) },
      { id: 2, name: 'B', tasks: JSON.stringify([bug, other]) },
    ],
    read: [
      { id: 1, name: 'A', tasks: [tasksAsRead[1], tasksAsRead[0]] },
      { id: 2, name: 'B', tasks: [tasksAsRead[0], tasksAsRead[2]] },
    ],
  },
};

describe.each(Object.entries(cases))(
  'rows of several variants %s',
  (_name, { options, rows, read }) => {
    it('are read by an ordinary call', async () => {
      expect(await consumeCollectionRows(options, resultOf(rows))).toEqual(read);
    });

    it('are read the same by a prepared one, each time it runs', async () => {
      const prepared = describeCollectionRows(options);

      expect(await prepared.consume(resultOf(rows))).toEqual(read);
      expect(await prepared.consume(resultOf(rows))).toEqual(read);
    });
  },
);
