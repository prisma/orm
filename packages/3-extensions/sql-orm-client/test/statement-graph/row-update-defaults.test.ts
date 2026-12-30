import { describe, expect, it } from 'vitest';
import { parseMutationInput } from '../../src/relation-mutations';
import { updateAllGraph, updateFirstGraph } from '../../src/statement-graph/collection-graphs';
import type { Graph } from '../../src/statement-graph/graph';
import { updateValuesOf } from '../../src/statement-graph/storage-rows';
import type { CollectionState, RelationMutator } from '../../src/types';
import { relatedCollectionOf } from '../collection-fixtures';
import { updateDefaultsPoly } from '../update-defaults-poly';
import { printGraph } from './print-graph';

type Mutator = RelationMutator<never, never>;

const { contract, context, tasks } = updateDefaultsPoly();
const features = tasks.variant('feature').where({ id: 4 });

function targetOf({ state }: { readonly state: CollectionState }) {
  return { context, state, modelName: 'Task', namespaceId: 'public' };
}

function print(graph: Graph): string {
  graph.removeUnreadFinds();
  return printGraph(graph).replace(/\d{4}-\d{2}-\d{2}T[\d:.]+Z/g, 'now');
}

function relationsOf(modelName: 'Task' | 'Feature', data: Record<string, unknown>) {
  return parseMutationInput(
    contract,
    'public',
    modelName,
    data as never,
    relatedCollectionOf(context as never),
  ).relationMutations;
}

const connectComment = relationsOf('Task', {
  comments: (comments: Mutator) => comments.connect({ id: 9 } as never),
});
const connectOwner = relationsOf('Task', {
  owner: (owner: Mutator) => owner.connect({ id: 1 } as never),
});
const connectAssignee = relationsOf('Feature', {
  assignee: (assignee: Mutator) => assignee.connect({ id: 1 } as never),
});

describe('update defaults of a row stored in two tables', () => {
  it('an update that sets a field of either table applies the defaults of both', () => {
    const target = targetOf(features);
    const updateAll = (data: Record<string, unknown>) =>
      print(updateAllGraph(target, updateValuesOf(target, data), 'count'));
    expect({
      base: updateAll({ title: 'X' }),
      variant: updateAll({ priority: 2 }),
      first: print(updateFirstGraph(target, { title: 'X' })),
    }).toMatchInlineSnapshot(`
      {
        "base": "n1 Find tasks where exists (select id from tasks tasks_2 inner join features on tasks_2.id = features.id where (id = tasks.id and tasks.type = 'feature' and tasks.id = 4)) for update
      n2 Update tasks set title = 'X', updated_at = now where exists (select id from tasks tasks_2 inner join features on tasks_2.id = features.id where (id = tasks.id and tasks.type = 'feature' and tasks.id = 4)) <- FilterData n1 (id->id)
      n3 Update features set updated_at = now <- FilterData n2 (id->id)
      result: n2",
        "first": "n1 Find tasks where type = 'feature' and id = 4 limit 1 for update
      n2 Update tasks set title = 'X', updated_at = now <- FilterData n1 (id->id)
      n3 Update features set updated_at = now <- FilterData n2 (id->id)
      n4 Find tasks <- FilterData n2 (id->id)
      result: n4",
        "variant": "n1 Find tasks where exists (select id from tasks tasks_2 inner join features on tasks_2.id = features.id where (id = tasks.id and tasks.type = 'feature' and tasks.id = 4)) for update
      n2 Update tasks set updated_at = now where exists (select id from tasks tasks_2 inner join features on tasks_2.id = features.id where (id = tasks.id and tasks.type = 'feature' and tasks.id = 4)) <- FilterData n1 (id->id)
      n3 Update features set priority = 2, updated_at = now <- FilterData n2 (id->id)
      result: n2",
      }
    `);
  });

  it('gives both tables one timestamp', () => {
    const { base, variant } = updateValuesOf(targetOf(features), { title: 'X' });
    expect(base['updated_at']).toBeInstanceOf(Date);
    expect(variant['updated_at']).toEqual(base['updated_at']);
  });

  it('a callback that only writes related rows leaves the row alone', () => {
    expect({
      feature: print(updateFirstGraph(targetOf(features), {}, connectComment)),
      bug: print(
        updateFirstGraph(targetOf(tasks.variant('bug').where({ id: 1 })), {}, connectComment),
      ),
    }).toMatchInlineSnapshot(`
      {
        "bug": "n1 Find tasks where type = 'bug' and id = 1
      n2 Update task_comments set nothing where id = 9 <- PayloadData n1 (id->task_id)
      result: n1",
        "feature": "n1 Find tasks where type = 'feature' and id = 4 limit 1
      n2 Update task_comments set nothing where id = 9 <- PayloadData n1 (id->task_id)
      n3 Find tasks <- FilterData n1 (id->id)
      result: n3",
      }
    `);
  });

  it('a foreign key the row holds in either table applies the defaults of both', () => {
    expect({
      base: print(updateFirstGraph(targetOf(features), {}, connectOwner)),
      variant: print(updateFirstGraph(targetOf(features), {}, [], connectAssignee)),
    }).toMatchInlineSnapshot(`
      {
        "base": "n1 Find tasks where type = 'feature' and id = 4 limit 1 for update
      n2 Find people where id = 1 limit 1 <- Requires n1
      n3 Assert <- Rows n2, Requires n1
      n4 Update tasks set updated_at = now <- FilterData n1 (id->id), PayloadData n2 (id->owner_id)
      n5 Update features set updated_at = now <- FilterData n4 (id->id)
      n6 Find tasks <- FilterData n4 (id->id)
      result: n6",
        "variant": "n1 Find tasks where type = 'feature' and id = 4 limit 1 for update
      n2 Find people where id = 1 limit 1 <- Requires n1
      n3 Assert <- Rows n2, Requires n1
      n4 Update tasks set updated_at = now <- FilterData n1 (id->id)
      n5 Update features set updated_at = now <- FilterData n4 (id->id), PayloadData n2 (id->assignee_id)
      n6 Find tasks <- FilterData n4 (id->id)
      result: n6",
      }
    `);
  });

  it('after distinct, related rows follow the row found again with the filter', () => {
    const target = targetOf(features.orderBy((feature) => feature.id.asc()).distinct('label'));
    expect(print(updateFirstGraph(target, { priority: 2 }, connectComment))).toMatchInlineSnapshot(`
      "n1 Find tasks where __prisma_distinct_rn = 1 order by id asc limit 1
      n2 Find tasks where exists (select id from tasks tasks_2 inner join features on tasks_2.id = features.id where (id = tasks.id and tasks.type = 'feature' and tasks.id = 4)) for update <- FilterData n1 (id->id)
      n3 Update tasks set updated_at = now <- FilterData n2 (id->id)
      n4 Update features set priority = 2, updated_at = now <- FilterData n3 (id->id)
      n5 Update task_comments set nothing where id = 9 <- PayloadData n3 (id->task_id)
      n6 Find tasks <- FilterData n3 (id->id)
      result: n6"
    `);
  });
});
