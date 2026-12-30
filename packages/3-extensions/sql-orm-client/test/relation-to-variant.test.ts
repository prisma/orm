import { createPostgresAdapter } from '@internal/adapter-postgres/test';
import type { Contract } from '@internal/contract/types';
import type { SqlStorage } from '@internal/sql-contract/types';
import { PostgresContractSerializer } from '@internal/target-postgres/runtime';
import { blindCast } from '@internal/utils/casts';
import { describe, expect, it } from 'vitest';
import type { PostgresContract } from '../../../3-targets/postgres/2-adapter/src/core/types';
import { Collection } from '../src/collection';
import {
  collectionTargetOf,
  resolveModelRelations,
  resolveRelationTargetColumns,
} from '../src/collection-contract';
import { compileSelect, compileSelectWithIncludes } from '../src/query-plan-select';
import type { CollectionState } from '../src/types';
import polyContractJson from './fixtures/polymorphism/generated/contract.json' with {
  type: 'json',
};
import { buildTestContextFromContract, createMockRuntime, getTestAggregates } from './helpers';

const poly = new PostgresContractSerializer().deserializeContract<Contract<SqlStorage>>(
  polyContractJson,
);

/** The polymorphism contract with relations PSL does not emit yet: to the key a variant inherits, and through a junction table to it. */
const contract = withRelations({
  Ticket: {
    feature: {
      to: { model: 'Feature', namespace: 'public' },
      cardinality: 'N:1',
      on: { localFields: ['ownerId'], targetFields: ['id'] },
    },
  },
  Label: {
    features: {
      to: { model: 'Feature', namespace: 'public' },
      cardinality: 'N:M',
      on: { localFields: ['id'], targetFields: ['label_id'] },
      through: {
        table: 'task_labels',
        namespaceId: 'public',
        parentColumns: ['label_id'],
        childColumns: ['task_id'],
        targetColumns: ['id'],
      },
    },
  },
});

function withRelations(added: Record<string, Record<string, unknown>>): Contract<SqlStorage> {
  const json = structuredClone(polyContractJson) as unknown as {
    domain: { namespaces: { public: { models: Record<string, { relations: object }> } } };
  };
  const { models } = json.domain.namespaces.public;
  for (const [name, relations] of Object.entries(added)) {
    const model = models[name];
    if (model === undefined) throw new Error(`no model ${name}`);
    model.relations = { ...model.relations, ...relations };
  }
  return { ...poly, domain: json.domain } as unknown as Contract<SqlStorage>;
}

interface AnyCollection {
  readonly state: CollectionState;
  select(...fields: string[]): AnyCollection;
  where(
    filter: (row: Record<string, { some(filter?: object): unknown }>) => unknown,
  ): AnyCollection;
  include(relation: string, refine?: (related: AnyCollection) => AnyCollection): AnyCollection;
}

function collectionOf(modelName: string): AnyCollection {
  return blindCast<AnyCollection, 'the added relations are not in the static contract type'>(
    new Collection(
      { runtime: createMockRuntime(), context: buildTestContextFromContract(contract) },
      modelName,
      { namespaceId: 'public' },
    ),
  );
}

function sqlOf(modelName: string, { state }: AnyCollection): string {
  const plan =
    state.includes.length === 0
      ? compileSelect(contract, modelName, state)
      : compileSelectWithIncludes(contract, getTestAggregates(), modelName, state);
  return createPostgresAdapter().lower(plan.ast, {
    contract: blindCast<PostgresContract, 'the test contract targets postgres'>(contract),
    params: plan.params,
  }).sql;
}

describe('collectionTargetOf()', () => {
  it('is the model itself, or the base narrowed to the variant', () => {
    expect({
      task: collectionTargetOf(poly, 'public', 'Task'),
      bug: collectionTargetOf(poly, 'public', 'Bug'),
      feature: collectionTargetOf(poly, 'public', 'Feature'),
    }).toEqual({
      task: { namespaceId: 'public', modelName: 'Task', variantValue: undefined },
      bug: { namespaceId: 'public', modelName: 'Task', variantValue: 'bug' },
      feature: { namespaceId: 'public', modelName: 'Task', variantValue: 'feature' },
    });
  });

  it('reports a variant its base does not list as an internal error', () => {
    const { models } = poly.domain.namespaces['public'] ?? { models: {} };
    const orphan = {
      ...poly,
      domain: {
        ...poly.domain,
        namespaces: {
          public: {
            ...poly.domain.namespaces['public'],
            models: { ...models, Orphan: { ...models['Bug'] } },
          },
        },
      },
    } as unknown as Contract<SqlStorage>;
    expect(() => collectionTargetOf(orphan, 'public', 'Orphan')).toThrow(
      'Model "Orphan" names base "Task", which does not list it as a variant',
    );
  });
});

describe('a relation to a variant', () => {
  const targetOf = (modelName: string, relation: string) => {
    const resolved = resolveModelRelations(contract, 'public', modelName)[relation];
    if (resolved === undefined) throw new Error(`no relation ${relation}`);
    const { to, toNamespace, toVariantValue } = resolved;
    return { to, toNamespace, toVariantValue, ...resolveRelationTargetColumns(contract, resolved) };
  };

  it("joins on the variant's own table for its own field, and on the base table for a field it inherits", () => {
    expect({
      sharedTable: targetOf('Person', 'bugs'),
      ownField: targetOf('Person', 'features'),
      inheritedKey: targetOf('Ticket', 'feature'),
      throughJunction: targetOf('Label', 'features'),
    }).toEqual({
      sharedTable: {
        to: 'Task',
        toNamespace: 'public',
        toVariantValue: 'bug',
        columns: ['bug_assignee_person_id'],
        ownTableOf: undefined,
      },
      ownField: {
        to: 'Task',
        toNamespace: 'public',
        toVariantValue: 'feature',
        columns: ['feature_assignee_person_id'],
        ownTableOf: 'feature',
      },
      inheritedKey: {
        to: 'Task',
        toNamespace: 'public',
        toVariantValue: 'feature',
        columns: ['id'],
        ownTableOf: undefined,
      },
      throughJunction: {
        to: 'Task',
        toNamespace: 'public',
        toVariantValue: 'feature',
        columns: ['id'],
        ownTableOf: undefined,
      },
    });
  });

  it('that joins on fields of both of its tables is an internal error', () => {
    expect(() =>
      resolveRelationTargetColumns(contract, {
        to: 'Task',
        toNamespace: 'public',
        toVariantValue: 'feature',
        on: { targetFields: ['id', 'assigneeId'] },
      }),
    ).toThrow(/joins on fields of both of the variant's tables: id, assigneeId/);
  });

  it('filters by the inherited key on the base table, joined to the own table', () => {
    const tickets = collectionOf('Ticket')
      .select('id')
      .where((ticket) => ticket['feature']?.some({ priority: 1 }));
    expect(sqlOf('Ticket', tickets)).toMatchInlineSnapshot(
      `"SELECT "tickets"."id" AS "id" FROM "public"."tickets" WHERE EXISTS (SELECT "tasks"."id" AS "_exists" FROM "public"."tasks" INNER JOIN "public"."features" ON "tasks"."id" = "features"."id" WHERE (("tasks"."id" = "tickets"."owner_id" AND "tasks"."type" = $1) AND "features"."priority" = $2))"`,
    );
  });

  it('includes through a junction table on the base table, joined to the own table', () => {
    const labels = collectionOf('Label')
      .select('id')
      .include('features', (features) => features.select('priority'));
    expect(sqlOf('Label', labels)).toMatchInlineSnapshot(
      `"SELECT "labels"."id" AS "id", (SELECT coalesce(json_agg(json_build_object('features__priority', "features__rows"."features__priority")), json_build_array()) AS "features" FROM (SELECT "features"."priority" AS "features__priority" FROM "public"."tasks" INNER JOIN "public"."features" ON "tasks"."id" = "features"."id" INNER JOIN "public"."task_labels" ON "task_labels"."task_id" = "tasks"."id" WHERE ("task_labels"."label_id" = "labels"."id" AND "tasks"."type" = $1)) AS "features__rows") AS "features" FROM "public"."labels""`,
    );
  });
});
