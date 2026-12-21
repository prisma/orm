import { EMPTY_GENERATOR_FUNCTIONS } from '@internal/framework-components/components';
/**
 * What `contract infer` prints, `contract emit` reads back to the value the database reported.
 *
 * The printer writes the literal of a data type the column's own type takes; this parses the
 * printed schema with the real PSL parser and interprets it through the real codec descriptors, so
 * a literal that prints but does not read back fails here rather than in a user's terminal.
 */

import {
  type CodecLookupWithDescriptors,
  createDataTypeLookup,
} from '@internal/framework-components/codec';
import { assembleAuthoringContributions } from '@internal/framework-components/control';
import { withSeedDiagnostics } from '@internal/psl-parser/interpret';
import { bindPslSchema } from '@internal/psl-parser/test';
import type { SqlStorage } from '@internal/sql-contract/types';
import { interpretPslDocumentToSqlContract } from '@internal/sql-contract-psl';
import {
  describeUnsupportedSqlAttribute,
  sqlAttributeSpecs,
} from '@internal/sql-contract-psl/attribute-specs';
import { sqlContextInput } from '@internal/sql-contract-psl/test';
import type { IndexColumn } from '@internal/sql-schema-ir/naming';
import {
  type SqlColumnIRInput,
  type SqlIndexIRInput,
  SqlSchemaIR,
} from '@internal/sql-schema-ir/types';
import { ifDefined } from '@internal/utils/defined';
import { describe, expect, it } from 'vitest';
import {
  postgresAuthoringEntityTypes,
  postgresAuthoringPslBlockDescriptors,
} from '../../src/core/authoring';
import { postgresDataTypeEntries } from '../../src/core/data-type-entries';
import { postgresDataTypes } from '../../src/core/data-types';
import { type PostgresSchema, postgresCreateNamespace } from '../../src/core/postgres-schema';
import { postgresCodecRegistry } from '../../src/core/registry';
import { postgresCapabilitiesByVersion } from '../../src/core/server-version';
import { postgresScalarTypes } from '../../src/core/type-constructors';
import { printPslFromFlat } from './fixtures';

/** The type constructors the printed schema names, as the target contributes them. */
const authoringTypes = postgresScalarTypes;

const assembled = assembleAuthoringContributions([
  {
    authoring: {
      entityTypes: postgresAuthoringEntityTypes,
      type: authoringTypes,
      pslBlockDescriptors: postgresAuthoringPslBlockDescriptors,
      dataTypes: postgresDataTypeEntries(),
    },
  },
]);

const target = {
  kind: 'target' as const,
  familyId: 'sql' as const,
  targetId: 'postgres' as const,
  id: 'postgres',
  version: '0.0.1',
  defaultNamespaceId: 'public',
  authoring: { type: authoringTypes },
};

const codecLookup: CodecLookupWithDescriptors = {
  get: (id) => postgresCodecRegistry.descriptorFor(id)?.factory({})({ name: id }),
  descriptorFor: (id) => postgresCodecRegistry.descriptorFor(id),
  renderOutputTypeFor: () => undefined,
};

function introspected(
  name: string,
  typeText: string,
  rawDefault: string,
  shape: { readonly many?: true } = {},
): SqlColumnIRInput {
  return {
    name,
    typeText,
    nullable: shape.many === true,
    default: rawDefault,
    ...ifDefined('many', shape.many),
  };
}

/** The account table after printing the schema and interpreting what was printed. */
async function roundTrippedTable(
  columns: readonly SqlColumnIRInput[],
  indexes: readonly SqlIndexIRInput[] = [],
) {
  const printed = await printPslFromFlat(
    new SqlSchemaIR({
      tables: {
        account: {
          name: 'account',
          columns: Object.fromEntries(
            [{ name: 'id', typeText: 'int4', nullable: false }, ...columns].map((column) => [
              column.name,
              column,
            ]),
          ),
          primaryKey: { columns: ['id'] },
          foreignKeys: [],
          uniques: [],
          indexes,
        },
      },
    }),
  );
  const bound = bindPslSchema(printed, {
    sourceId: 'schema.prisma',
    context: {
      composedExtensions: [],
      defaultNamespaceId: 'public',
      composedExtensionContracts: new Map(),
      authoringContributions: {
        ...assembled,
        type: { ...authoringTypes, ...assembled.type },
        attributeSpecs: sqlAttributeSpecs,
      },
      pslDiagnostics: { describeUnsupportedAttribute: describeUnsupportedSqlAttribute },
      codecLookup,
      controlMutationDefaults: { defaultFunctionRegistry: new Map(), generatorDescriptors: [] },
      generatorFunctions: EMPTY_GENERATOR_FUNCTIONS,
      dataTypes: {
        entries: assembled.dataTypes,
        lookup: createDataTypeLookup(postgresDataTypes),
        dataTypeOfCodec: () => undefined,
      },
      resolvedInputs: [],
    },
  });
  const emitted = withSeedDiagnostics(
    interpretPslDocumentToSqlContract({
      documents: bound.documents,
      sources: bound.sources,
      symbolTable: bound.symbolTable,
      binder: bound.binder,
      ...sqlContextInput(bound.context, postgresCapabilitiesByVersion[18]),
      target,
      createNamespace: postgresCreateNamespace,
    }),
    bound.seedDiagnostics,
  );
  if (!emitted.ok) {
    throw new Error(`${printed}\n\n${JSON.stringify(emitted.failure.diagnostics, null, 2)}`);
  }
  const storage = emitted.value.storage as SqlStorage;
  const namespace = storage.namespaces['public'] as PostgresSchema;
  return { printed, table: namespace.entries.table?.['account'] };
}

/** The `default` each column carries after printing the schema and interpreting what was printed. */
async function roundTrippedDefaults(columns: readonly SqlColumnIRInput[]) {
  const { table } = await roundTrippedTable(columns);
  return Object.fromEntries(
    Object.entries(table?.columns ?? {}).flatMap(([name, column]) =>
      column.default === undefined ? [] : [[name, column.default]],
    ),
  );
}

describe('a printed default reads back as the value the database reported, in the text the contract stores', () => {
  it('round-trips every literal form the printer writes', async () => {
    expect(
      await roundTrippedDefaults([
        introspected('name', 'text', "'anonymous'::text"),
        introspected(
          'quoted',
          'text',
          `'he said "hi" \\ over
two lines é'::text`,
        ),
        introspected('small', 'int2', "'100'::integer"),
        introspected('count', 'int4', "'100000'::integer"),
        introspected('balance', 'int8', "'100000000000000099'::bigint"),
        introspected('price', 'numeric(10,2)', '1.50'),
        introspected('ratio', 'float8', "'NaN'::numeric"),
        introspected('active', 'bool', 'true'),
        introspected('meta', 'jsonb', `'{"plan": "free", "seats": 1}'::jsonb`),
        introspected('ticked', 'jsonb', '\'{"tick": "`", "slash": "\\\\"}\'::jsonb'),
        introspected('stamp', 'timestamp(3)', "'2024-01-01 00:00:00'::timestamp(3)"),
        introspected('scores', 'int4', "'{1,2}'::integer[]", { many: true }),
        introspected('docs', 'jsonb', `ARRAY['{}'::jsonb, '[]'::jsonb]`, { many: true }),
      ]),
    ).toEqual({
      name: { kind: 'literal', value: 'anonymous' },
      quoted: { kind: 'literal', value: 'he said "hi" \\ over\ntwo lines é' },
      small: { kind: 'literal', value: 100 },
      count: { kind: 'literal', value: 100000 },
      balance: { kind: 'literal', value: '100000000000000099' },
      price: { kind: 'literal', value: '1.50' },
      ratio: { kind: 'literal', value: 'NaN' },
      active: { kind: 'literal', value: true },
      meta: { kind: 'literal', value: { plan: 'free', seats: 1 } },
      ticked: { kind: 'literal', value: { tick: '`', slash: '\\' } },
      stamp: { kind: 'literal', value: '2024-01-01T00:00:00' },
      scores: { kind: 'literal', value: [1, 2] },
      docs: { kind: 'literal', value: [{}, []] },
    });
  });

  it.each([
    ['timestamp', "'2024-01-01 00:00:00'::timestamp without time zone", '2024-01-01T00:00:00'],
    [
      'timestamp(3)',
      "'2024-01-01 00:00:00.5'::timestamp(3) without time zone",
      '2024-01-01T00:00:00.5',
    ],
    ['timestamptz', "'2024-01-01 01:00:00+00'::timestamp with time zone", '2024-01-01T01:00:00Z'],
    [
      'timestamptz',
      "'0044-03-15 00:00:00+00 BC'::timestamp with time zone",
      '-000043-03-15T00:00:00Z',
    ],
    ['date', "'2024-01-01'::date", '2024-01-01'],
    ['date', "'0044-03-15 BC'::date", '-000043-03-15'],
    ['time', "'12:34:56.5'::time without time zone", '12:34:56.5'],
    ['time(3)', "'12:34:56.123'::time(3) without time zone", '12:34:56.123'],
    ['timetz', "'12:34:56+02'::time with time zone", '12:34:56+02:00'],
    ['date', "'infinity'::date", 'infinity'],
  ])('round-trips a %s default of %s', async (typeText, rawDefault, value) => {
    expect(await roundTrippedDefaults([introspected('stamp', typeText, rawDefault)])).toEqual({
      stamp: { kind: 'literal', value },
    });
  });

  it('round-trips a list of timestamps', async () => {
    expect(
      await roundTrippedDefaults([
        introspected(
          'stamps',
          'timestamp(3)',
          "ARRAY['2024-01-01 00:00:00'::timestamp(3) without time zone]",
          { many: true },
        ),
      ]),
    ).toEqual({ stamps: { kind: 'literal', value: ['2024-01-01T00:00:00'] } });
  });

  it('round-trips a default of every parameterized type infer writes', async () => {
    expect(
      await roundTrippedDefaults([
        introspected('name', 'character varying(10)', "'abc'::character varying"),
        introspected('code', 'character(10)', "'abc'::bpchar"),
        introspected('hundreds', 'numeric(5,-2)', '12300'),
        introspected('tiny', 'numeric(2,5)', '0.00012'),
        introspected('stamp', 'timestamp(3)', "'2024-01-01 00:00:00'::timestamp(3)"),
        introspected('at', 'timestamptz(3)', "'2024-01-01 00:00:00+00'::timestamptz(3)"),
        introspected('clock', 'time(3)', "'12:00:00'::time(3)"),
        introspected('zoned', 'timetz(3)', "'12:00:00+00'::timetz(3)"),
      ]),
    ).toEqual({
      name: { kind: 'literal', value: 'abc' },
      code: { kind: 'literal', value: 'abc' },
      hundreds: { kind: 'literal', value: '12300' },
      tiny: { kind: 'literal', value: '0.00012' },
      stamp: { kind: 'literal', value: '2024-01-01T00:00:00' },
      at: { kind: 'literal', value: '2024-01-01T00:00:00Z' },
      clock: { kind: 'literal', value: '12:00:00' },
      zoned: { kind: 'literal', value: '12:00:00Z' },
    });
  });
});

describe('a printed index with ordered columns reads back as the columns the database reported', () => {
  const ordered = (columns: readonly IndexColumn[], name: string): SqlIndexIRInput => ({
    naming: { kind: 'exact', name },
    columns,
    where: undefined,
    unique: false,
    type: undefined,
    options: undefined,
    annotations: undefined,
    dependsOn: undefined,
    partial: false,
  });

  it.each([
    [[{ name: 'a', direction: 'desc' }]],
    [[{ name: 'a', direction: 'desc', nulls: 'last' }]],
    [[{ name: 'a', direction: 'asc' }]],
    [[{ name: 'a', direction: 'asc', nulls: 'first' }]],
    [[{ name: 'a', nulls: 'first' }]],
    [['a', { name: 'b', direction: 'desc' }, 'c']],
  ] as const)('round-trips %j', async (columns) => {
    const { printed, table } = await roundTrippedTable(
      [
        introspected('a', 'int4', '0'),
        introspected('b', 'int4', '0'),
        introspected('c', 'int4', '0'),
      ],
      [ordered(columns, 'account_ordered_idx')],
    );
    expect(printed).toContain('sort(');
    expect(table?.indexes).toEqual([
      { name: 'account_ordered_idx', columns: [...columns], unique: false },
    ]);
  });
});
