import { type DataType, type DataTypeParams, dataType } from '@internal/framework-components/codec';
import { type DiffableNode, diffSchemas, issueLabel } from '@internal/framework-components/control';
import { describe, expect, it } from 'vitest';
import {
  type ReportedSqlType,
  relationalNodeEntityKind,
  relationalNodeGranularity,
  SqlSchemaIR,
  SqlViewColumnIR,
  SqlViewIR,
} from '../src/exports/types';

const testType = (id: string) => dataType(id, { read: (json) => json });

const reported = (text: string, qualifiedText?: string): ReportedSqlType => ({
  text,
  kind: undefined,
  schema: undefined,
  name: undefined,
  ...(qualifiedText === undefined ? {} : { qualifiedText }),
});

const declared = (catalogText: string, many?: boolean) =>
  new SqlViewColumnIR({
    name: 'c',
    typeText: catalogText,
    catalogText,
    ...(many === undefined ? {} : { many }),
  });

const live = (text: string, many?: boolean, qualifiedText?: string) =>
  new SqlViewColumnIR({
    name: 'c',
    typeText: text,
    reportedType: reported(text, qualifiedText),
    ...(many === undefined ? {} : { many }),
  });

const labels = (expected: DiffableNode, actual: DiffableNode) =>
  diffSchemas(expected, actual).map(issueLabel);

describe('a column of a view named by its catalog text', () => {
  it.each([
    ['numeric', 'numeric(12,4)', true],
    ['numeric(12,4)', 'numeric(12,4)', true],
    ['numeric(10,2)', 'numeric(12,4)', false],
    ['timestamp with time zone', 'timestamp(3) with time zone', true],
    ['timestamp(6) with time zone', 'timestamp(3) with time zone', false],
    ['"my (type)"', '"my (type)"', true],
    ['"my (type)"', '"my (other)"', false],
    ['text', 'character varying(3)', false],
  ])('%s against %s is equal: %s', (expected, actual, equal) => {
    expect(declared(expected).isEqualTo(live(actual))).toBe(equal);
  });

  it('is compared with its schema where the contract names one', () => {
    const actual = live('vector(3)', undefined, 'public.vector(3)');
    expect([
      declared('public.vector').isEqualTo(actual),
      declared('pdb.vector').isEqualTo(actual),
    ]).toEqual([true, false]);
  });

  it('is compared as a list or not', () => {
    expect([
      declared('text', true).isEqualTo(live('text', true)),
      declared('text', true).isEqualTo(live('text')),
    ]).toEqual([true, false]);
  });
});

describe('a column of a view with a data type', () => {
  const numeric = testType('pg/numeric');
  const typed = (
    typeText: string,
    rest: { storedTypeParams?: DataTypeParams; many?: boolean; storedType?: DataType } = {},
  ) => new SqlViewColumnIR({ name: 'c', typeText, storedType: numeric, ...rest });
  const reportedAs = (text: string, storedTypeParams: DataTypeParams) =>
    typed(text, { storedTypeParams });

  it('is compared with the parameters the contract states', () => {
    const actual = reportedAs('numeric(12,4)', { precision: 12, scale: 4 });
    expect({
      unstated: typed('numeric').isEqualTo(actual),
      same: typed('numeric(12,4)', {
        storedTypeParams: { scale: 4, precision: 12 },
      }).isEqualTo(actual),
      other: typed('numeric(10,2)', {
        storedTypeParams: { precision: 10, scale: 2 },
      }).isEqualTo(actual),
      statedAgainstNone: typed('numeric(12,4)', {
        storedTypeParams: { precision: 12, scale: 4 },
      }).isEqualTo(typed('numeric')),
      otherType: typed('text', { storedType: testType('pg/text') }).isEqualTo(actual),
    }).toEqual({
      unstated: true,
      same: true,
      other: false,
      statedAgainstNone: false,
      otherType: false,
    });
  });

  it('explains a difference by the two types', () => {
    const point = new SqlViewColumnIR({
      name: 'c',
      typeText: 'point',
      reportedType: reported('point'),
    });
    const explain = (expected: SqlViewColumnIR, actual: SqlViewColumnIR | undefined) =>
      expected.explainMismatch(actual)?.text;
    expect([
      explain(typed('numeric', { many: true }), typed('numeric')),
      explain(typed('numeric'), point),
      explain(declared('text'), live('character varying(3)')),
      explain(typed('numeric'), undefined),
    ]).toEqual([
      'The contract column is "numeric[]" and the database column is "numeric".',
      'The contract column is "numeric" and the database column is "point", which no data type in the configured stack declares.',
      'The contract column is "text" and the database column is "character varying(3)".',
      'The view has no column "c". Add the column to the view\'s SQL, or remove it from the contract. `db update` doesn\'t change views.',
    ]);
  });
});

describe('a view', () => {
  const view = new SqlViewIR({ name: 'totals', columns: { c: declared('text') } });

  it('equals a view of its name, and says what stands in its place otherwise', () => {
    expect(labels(view, new SqlViewIR({ name: 'totals', columns: { c: live('text') } }))).toEqual(
      [],
    );
    const table = new SqlViewIR({
      name: 'totals',
      columns: { c: live('text') },
      occupiedBy: 'table',
    });
    expect(labels(view, table)).toEqual([
      'mismatch: totals. The contract declares a view, but the database has this under the name "totals": table. Drop or rename that, and create the view with your own SQL. `db update` doesn\'t create views.',
    ]);
  });

  it('takes its columns as plain input too, and says that it is missing', () => {
    const plain = new SqlViewIR({
      name: 'totals',
      columns: { c: { name: 'c', typeText: 'text' } },
    });
    expect(plain.columns['c']).toBeInstanceOf(SqlViewColumnIR);
    expect(plain.explainMismatch(undefined)?.text).toBe(
      'The database has no view "totals". Create it with your own SQL, or remove it from the contract. `db update` doesn\'t create views.',
    );
    expect(plain.explainMismatch(view)).toBeUndefined();
  });

  it('is a child of the schema tree beside the tables, which has no `views` without one', () => {
    const plain = { name: 'totals', columns: { c: { name: 'c', typeText: 'text' } } };
    const schema = new SqlSchemaIR({ tables: {}, views: { totals: view, plain } });
    expect(schema.children()).toEqual([view, new SqlViewIR(plain)]);
    expect(Object.hasOwn(new SqlSchemaIR({ tables: {}, views: {} }), 'views')).toBe(false);
  });

  it('is an entity of its own kind, and its columns are fields of it', () => {
    const [column] = view.children();
    expect([
      relationalNodeGranularity(view.nodeKind),
      relationalNodeEntityKind(view.nodeKind),
      relationalNodeGranularity(column?.nodeKind ?? ''),
      relationalNodeEntityKind(column?.nodeKind ?? ''),
    ]).toEqual(['entity', 'view', 'field', undefined]);
  });
});
