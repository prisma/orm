import type { Contract } from '@internal/contract/types';
import type { SqlStorage } from '@internal/sql-contract/types';
import {
  ColumnRef,
  DeleteAst,
  InsertOnConflict,
  ProjectionItem,
  SelectAst,
  TableSource,
} from '@internal/sql-relational-core/ast';
import { describe, expect, it } from 'vitest';
import { Delete } from '../../src/statement-graph/delete';
import { FilterData } from '../../src/statement-graph/filter-data';
import { Find } from '../../src/statement-graph/find';
import { FindByKeys } from '../../src/statement-graph/find-by-keys';
import { Graph } from '../../src/statement-graph/graph';
import { Insert } from '../../src/statement-graph/insert';
import { writeReporting } from '../../src/statement-graph/read-back-rule';
import { Requires } from '../../src/statement-graph/requires';
import { Rows } from '../../src/statement-graph/rows';
import { createCollectionFor } from '../collection-fixtures';
import { getTestContract } from '../helpers';
import { cascadeContract } from './cascade-contract';
import { printGraph } from './print-graph';
import {
  addWithState,
  columnMappings,
  deleteUsers,
  findUsers,
  findUsersWith,
  insertInto,
  insertOwner,
  nameIsAda,
  newGraph,
  newGraphWithoutReturning,
  returnedAt,
  updateUsers,
} from './statements';

const sameId = columnMappings('users', 'users', [['id', 'id']]);
const sameName = columnMappings('users', 'users', [['name', 'name']]);
const create = { operation: 'create', modelName: 'User' };

function readBackByKeys(columns: readonly string[]): FindByKeys {
  return new FindByKeys(findUsers([], [...columns]).ast, sameId, create);
}

const cascadeWithReturning: Contract<SqlStorage> = {
  ...cascadeContract,
  requiredCapabilities: ['db.returning'],
};
const memberId = ProjectionItem.of('id', ColumnRef.of('Member', 'id'));

function deleteFrom(name: string): Delete {
  return new Delete(DeleteAst.from(TableSource.named(name, undefined, 'public')));
}

function findMembers(): Find {
  return new Find(
    SelectAst.from(TableSource.named('Member', undefined, 'public')).withProjection([memberId]),
  );
}

function usersWithPosts() {
  const { includes, tables } = createCollectionFor('User').collection.include('posts').state;
  return { includes, tables, selectedFields: ['id', 'name'] };
}

describe('the read-back rule, on a contract with returning', () => {
  it('collapses a FindByKeys of the rows an Insert of several statements wrote into it', () => {
    const graph = newGraph();
    const inserted = addWithState(
      graph,
      new Insert(
        [
          insertInto('users', [{ name: 'Ada' }]),
          insertInto('users', [{ name: 'Bob', email: 'bob@example.com' }]),
        ],
        insertOwner,
      ),
    );

    const read = addWithState(graph, readBackByKeys(['id', 'email']), {
      keys: new Rows(inserted, sameId),
    });

    expect(read).toBe(inserted);
    expect(printGraph(graph)).toBe(['n1 Insert users (2 statements)', 'result: none'].join('\n'));
    expect(returnedAt(graph, 0)).toEqual(['id', 'email']);
  });

  it('collapses a Find of the rows an Update changed by their key into the Update', () => {
    const graph = newGraph();
    const update = addWithState(graph, updateUsers({ name: 'Ada' }, nameIsAda));

    const read = addWithState(graph, findUsers([], ['id', 'email']), {
      filter: [new FilterData(update, sameId)],
    });

    expect(read).toBe(update);
    expect(printGraph(graph)).toBe(
      ["n1 Update users set name = 'Ada' where name = 'Ada'", 'result: none'].join('\n'),
    );
    expect(returnedAt(graph, 0)).toEqual(['id', 'email']);
  });

  it('adds a read-back with includes as it is', () => {
    const graph = newGraph();
    const update = addWithState(graph, updateUsers({ name: 'Ada' }, nameIsAda));

    const read = addWithState(graph, findUsersWith(usersWithPosts()), {
      filter: [new FilterData(update, sameId)],
    });

    expect(read).not.toBe(update);
    expect(printGraph(graph)).toBe(
      [
        "n1 Update users set name = 'Ada' where name = 'Ada'",
        'n2 Find users <- FilterData n1 (id->id)',
        'result: none',
      ].join('\n'),
    );
  });

  it('adds a Find that reads by columns that are not a key as it is', () => {
    const graph = newGraph();
    const update = addWithState(graph, updateUsers({ name: 'Ada' }, nameIsAda));

    addWithState(graph, findUsers([], ['id']), { filter: [new FilterData(update, sameName)] });

    expect(printGraph(graph)).toBe(
      [
        "n1 Update users set name = 'Ada' where name = 'Ada'",
        'n2 Find users <- FilterData n1 (name->name)',
        'result: none',
      ].join('\n'),
    );
  });

  it('adds a Find with a condition of its own as it is', () => {
    const graph = newGraph();
    const update = addWithState(graph, updateUsers({ name: 'Ada' }, nameIsAda));

    addWithState(graph, findUsers([nameIsAda], ['id']), {
      filter: [new FilterData(update, sameId)],
    });

    expect(printGraph(graph)).toBe(
      [
        "n1 Update users set name = 'Ada' where name = 'Ada'",
        "n2 Find users where name = 'Ada' <- FilterData n1 (id->id)",
        'result: none',
      ].join('\n'),
    );
  });

  it('adds a Find that reads a node that does not write as it is', () => {
    const graph = newGraph();
    const find = addWithState(graph, findUsers([nameIsAda], ['id']));

    addWithState(graph, findUsers([], ['id', 'name']), { filter: [new FilterData(find, sameId)] });

    expect(printGraph(graph)).toBe(
      [
        "n1 Find users where name = 'Ada'",
        'n2 Find users <- FilterData n1 (id->id)',
        'result: none',
      ].join('\n'),
    );
  });

  it('adds a read-back with an input besides the write as it is', () => {
    const graph = newGraph();
    const find = addWithState(graph, findUsers([nameIsAda], ['id']));
    const update = addWithState(graph, updateUsers({ name: 'Ada' }, nameIsAda));

    addWithState(graph, findUsers([], ['id', 'name']), {
      filter: [new FilterData(update, sameId)],
      requires: [new Requires(find)],
    });

    expect(printGraph(graph)).toBe(
      [
        "n1 Find users where name = 'Ada'",
        "n2 Update users set name = 'Ada' where name = 'Ada'",
        'n3 Find users <- FilterData n2 (id->id), Requires n1',
        'result: none',
      ].join('\n'),
    );
  });

  it('adds a read-back as it is when another write to the table follows the write it reads', () => {
    const graph = newGraph();
    const insert = addWithState(
      graph,
      new Insert([insertInto('users', [{ name: 'Ada' }])], insertOwner),
    );
    addWithState(graph, updateUsers({ name: 'Bob' }));

    addWithState(graph, readBackByKeys(['id', 'name']), { keys: new Rows(insert, sameId) });

    expect(printGraph(graph)).toBe(
      [
        'n1 Insert users',
        "n2 Update users set name = 'Bob'",
        'n3 FindByKeys users by (id) for create <- Rows n1',
        'result: none',
      ].join('\n'),
    );
  });

  it('collapses a read-back of a Delete on a table other tables cascade into', () => {
    const graph = new Graph(cascadeWithReturning);
    const del = addWithState(graph, deleteFrom('Member'));

    const read = addWithState(graph, findMembers(), {
      filter: [new FilterData(del, [[memberId, memberId]])],
    });

    expect(read).toBe(del);
    expect(printGraph(graph)).toBe(['n1 Delete Member', 'result: none'].join('\n'));
    expect(returnedAt(graph, 0)).toEqual(['id']);
  });

  it('adds a read-back as it is when a cascade from a write to another table follows the write it reads', () => {
    const graph = new Graph(cascadeWithReturning);
    const del = addWithState(graph, deleteFrom('Member'));
    addWithState(graph, deleteFrom('Org'));

    addWithState(graph, findMembers(), { filter: [new FilterData(del, [[memberId, memberId]])] });

    expect(printGraph(graph)).toBe(
      [
        'n1 Delete Member',
        'n2 Delete Org',
        'n3 Find Member <- FilterData n1 (id->id)',
        'result: none',
      ].join('\n'),
    );
  });

  it('adds a read-back as it is when the caller passes it no state edge', () => {
    const graph = newGraph();
    const insert = addWithState(
      graph,
      new Insert([insertInto('users', [{ name: 'Ada' }])], insertOwner),
    );

    graph.add(readBackByKeys(['id', 'name']), { keys: new Rows(insert, sameId) });

    expect(printGraph(graph)).toBe(
      ['n1 Insert users', 'n2 FindByKeys users by (id) for create <- Rows n1', 'result: none'].join(
        '\n',
      ),
    );
  });

  it('collapses a read-back of an Insert that skips conflicting rows, which returns only the rows it inserted', () => {
    const graph = newGraph();
    const ast = insertInto('users', [{ name: 'Ada' }]).withOnConflict(InsertOnConflict.doNothing());
    const insert = addWithState(graph, new Insert([ast], insertOwner));

    addWithState(graph, readBackByKeys(['id', 'name']), { keys: new Rows(insert, sameId) });

    expect(printGraph(graph)).toBe(
      ['n1 Insert users on conflict do nothing', 'result: none'].join('\n'),
    );
    expect(returnedAt(graph, 0)).toEqual(['id', 'name']);
  });
});

describe('the rules, on a contract without returning', () => {
  it('do not run: the graph keeps every node as it is added', () => {
    const graph = newGraphWithoutReturning();
    const found = findUsers([nameIsAda]);
    const find = addWithState(graph, found);
    addWithState(graph, updateUsers({ name: 'Grace' }, found.ast.where), {
      filter: [new FilterData(find, sameId)],
    });
    const insert = addWithState(
      graph,
      new Insert([insertInto('users', [{ name: 'Ada' }])], insertOwner),
    );
    addWithState(graph, readBackByKeys(['id', 'name']), { keys: new Rows(insert, sameId) });
    const first = addWithState(
      graph,
      findUsersWith({ filters: [nameIsAda], limit: 1, selectedFields: ['id', 'name'] }),
    );
    addWithState(graph, deleteUsers(), { filter: [new FilterData(first, sameId)] });
    graph.setResult(first);

    expect(printGraph(graph)).toBe(
      [
        "n1 Find users where name = 'Ada'",
        "n2 Update users set name = 'Grace' where name = 'Ada' <- FilterData n1 (id->id)",
        'n3 Insert users',
        'n4 FindByKeys users by (id) for create <- Rows n3',
        "n5 Find users where name = 'Ada' limit 1",
        'n6 Delete users <- FilterData n5 (id->id)',
        'result: n5',
      ].join('\n'),
    );
  });
});

describe('writeReporting() for the only write of a graph', () => {
  const posts = TableSource.named('posts', undefined, 'public');
  const users = TableSource.named('users', undefined, 'public');
  const loneInsert = () => {
    const graph = newGraph();
    const write = graph.addLone(
      new Insert([insertInto('users', [{ email: 'a' }])], insertOwner),
      {},
    );
    if (write === undefined) throw new Error('the graph was empty');
    return { graph, write };
  };

  it.each([
    ['the rows it wrote, by their key', users, sameId, true],
    ['rows of another table', posts, sameId, false],
    ['rows by a column that is no key', users, sameName, false],
  ])('answers for %s', (_name, table, columns, reports) => {
    const { graph, write } = loneInsert();
    const read = { table, columns, write };

    expect(writeReporting(graph, getTestContract(), read) !== undefined).toBe(reports);
  });
});
