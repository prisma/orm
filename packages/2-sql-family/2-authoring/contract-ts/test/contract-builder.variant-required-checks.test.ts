import { crossRef } from '@internal/contract/types';
import type { CheckExpressionInput } from '@internal/sql-contract/check-expressions';
import { composeCheckWirePrefix } from '@internal/sql-schema-ir/naming';
import { describe, expect, it } from 'vitest';
import { createTestSqlNamespace } from '../../../1-core/contract/test/test-support';
import { testTypeLookups } from '../../../1-core/contract/test/test-type-lookups';
import { buildSqlContractFromDefinition } from '../src/contract-builder';
import type { FieldNode, ModelNode } from '../src/contract-definition';

function renderCheckExpressions(input: CheckExpressionInput) {
  const required = input.requiredInVariants;
  return required === undefined
    ? []
    : [
        {
          kind: 'variantRequired' as const,
          columnName: input.columnName,
          expression: `"${required.discriminatorColumn}" NOT IN (${required.values.join(', ')}) OR "${input.columnName}" IS NOT NULL`,
        },
      ];
}

const targetPack = {
  kind: 'target',
  id: 'postgres',
  familyId: 'sql',
  targetId: 'postgres',
  version: '0.0.1',
  defaultNamespaceId: 'public',
  authoring: { type: {}, renderCheckExpressions },
} as const;

const int4 = { codecId: 'pg/int4@1' } as const;
const text = { codecId: 'pg/text@1' } as const;

function field(name: string, nullable: boolean): FieldNode {
  return { fieldName: name, columnName: name, descriptor: text, nullable };
}

interface Variant {
  readonly name: string;
  readonly value: string;
  readonly fields: readonly FieldNode[];
  readonly ownTable?: boolean;
}

/** `Task` in table `task`, with each variant's columns stored nullable on the base table, as PSL does. */
function taskModels(variants: readonly Variant[], control?: 'external'): readonly ModelNode[] {
  const shared = new Map<string, FieldNode>();
  for (const variant of variants.filter(({ ownTable }) => ownTable !== true)) {
    for (const variantField of variant.fields) {
      shared.set(variantField.columnName, { ...variantField, nullable: true });
    }
  }
  return [
    {
      modelName: 'Task',
      tableName: 'task',
      fields: [
        { fieldName: 'id', columnName: 'id', descriptor: int4, nullable: false },
        field('type', false),
        ...shared.values(),
      ],
      id: { columns: ['id'] },
      discriminator: { field: 'type' },
      variants: Object.fromEntries(
        variants.map(({ name, value }) => [value, crossRef(name, 'public')]),
      ),
      ...(control === undefined ? {} : { control }),
    },
    ...variants.map(
      ({ name, fields, ownTable }): ModelNode =>
        ownTable === true
          ? {
              modelName: name,
              tableName: name.toLowerCase(),
              fields: [
                { fieldName: 'id', columnName: 'id', descriptor: int4, nullable: false },
                ...fields,
              ],
              id: { columns: ['id'] },
              foreignKeys: [
                {
                  columns: ['id'],
                  references: { model: 'Task', table: 'task', columns: ['id'] },
                  constraint: true,
                },
              ],
              base: crossRef('Task', 'public'),
            }
          : {
              modelName: name,
              tableName: 'task',
              fields,
              sharesBaseTable: true,
              base: crossRef('Task', 'public'),
            },
    ),
  ];
}

function taskChecks(models: readonly ModelNode[]) {
  const contract = buildSqlContractFromDefinition(
    { warnings: undefined, target: targetPack, createNamespace: createTestSqlNamespace, models },
    testTypeLookups.codecLookup,
    testTypeLookups.dataTypeLookup,
  );
  return (contract.storage.namespaces['public']?.entries.table?.['task']?.checks ?? []).map(
    ({ prefix, expression }) => ({ prefix, expression }),
  );
}

describe('the derived check of a required field of a variant that shares its base table', () => {
  it('is one check per column, listing every variant that requires it, sorted', () => {
    expect(
      taskChecks(
        taskModels([
          { name: 'Epic', value: 'epic', fields: [field('severity', false)] },
          { name: 'Bug', value: 'bug', fields: [field('severity', false), field('note', false)] },
          { name: 'Chore', value: 'chore', fields: [field('severity', true), field('note', true)] },
        ]),
      ),
    ).toEqual([
      {
        prefix: composeCheckWirePrefix('task', 'note', 'variantRequired'),
        expression: '"type" NOT IN (bug) OR "note" IS NOT NULL',
      },
      {
        prefix: composeCheckWirePrefix('task', 'severity', 'variantRequired'),
        expression: '"type" NOT IN (bug, epic) OR "severity" IS NOT NULL',
      },
    ]);
  });

  it('is named <table>_<column>_required', () => {
    expect(composeCheckWirePrefix('task', 'severity', 'variantRequired')).toBe(
      'task_severity_required',
    );
  });

  it('is not derived when every variant field is optional', () => {
    expect(
      taskChecks(taskModels([{ name: 'Bug', value: 'bug', fields: [field('severity', true)] }])),
    ).toEqual([]);
  });

  it('is not derived for a variant with its own table, whose column is not nullable', () => {
    expect(
      taskChecks(
        taskModels([
          { name: 'Feature', value: 'feature', fields: [field('priority', false)], ownTable: true },
        ]),
      ),
    ).toEqual([]);
  });

  it('is not derived for a table that is not managed', () => {
    expect(
      taskChecks(
        taskModels([{ name: 'Bug', value: 'bug', fields: [field('severity', false)] }], 'external'),
      ),
    ).toEqual([]);
  });

  it('is not derived for a target that renders no checks', () => {
    const { authoring: _authoring, ...withoutRenderer } = targetPack;
    const contract = buildSqlContractFromDefinition(
      {
        warnings: undefined,
        target: withoutRenderer,
        createNamespace: createTestSqlNamespace,
        models: taskModels([{ name: 'Bug', value: 'bug', fields: [field('severity', false)] }]),
      },
      testTypeLookups.codecLookup,
      testTypeLookups.dataTypeLookup,
    );
    expect(contract.storage.namespaces['public']?.entries.table?.['task']?.checks ?? []).toEqual(
      [],
    );
  });
});
