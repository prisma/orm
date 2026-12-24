import { type DiffableNode, diffSchemas, issueLabel } from '@internal/framework-components/control';
import { describe, expect, it } from 'vitest';
import {
  type ReportedSqlType,
  relationalNodeEntityKind,
  relationalNodeGranularity,
  SqlViewColumnIR,
  SqlViewIR,
} from '../src/exports/types';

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
      'mismatch: totals. The contract declares a view, but "totals" is a table in the database.',
    ]);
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
