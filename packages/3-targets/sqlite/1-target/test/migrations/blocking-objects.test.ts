import { describe, expect, it } from 'vitest';
import {
  dependentObjects,
  dependentsSummary,
  nameTakenSummary,
  tableDependentsOf,
  tableHoldsOnlyColumnsOf,
  tableNameTakenOf,
  unexpectedColumnObjects,
  unexpectedColumnsSummary,
} from '../../src/core/migrations/blocking-objects';

const step = (meta?: Record<string, unknown>) => ({
  description: 'a check',
  sql: 'SELECT 1',
  ...(meta === undefined ? {} : { meta }),
});

describe('the objects a check of the _prisma space names', () => {
  it('names the views and triggers that keep a table from being dropped', () => {
    expect(
      dependentsSummary('_prisma_marker', [
        { kind: 'trigger', name: 'audit' },
        { kind: 'view', name: 'signed' },
      ]),
    ).toBe(
      'Table "_prisma_marker" cannot be dropped while trigger audit and view signed depend on it.',
    );
  });

  it('names one dependent in the singular', () => {
    expect(dependentsSummary('_prisma_marker', [{ kind: 'view', name: 'signed' }])).toBe(
      'Table "_prisma_marker" cannot be dropped while view signed depends on it.',
    );
  });

  it("names the index, view or trigger that has the name of one of Prisma's tables", () => {
    expect({
      one: nameTakenSummary('prisma_config', [{ kind: 'index', name: 'prisma_config' }]),
      meta: tableNameTakenOf(step({ tableNameTaken: { table: 'prisma_config' } })),
    }).toEqual({
      one: 'Table "prisma_config" cannot be created while index prisma_config has its name.',
      meta: { table: 'prisma_config' },
    });
  });

  it('names the columns Prisma did not create, under the table name the database gives', () => {
    const columns = [
      { table: 'PRISMA_CONFIG', column: 'theme' },
      { table: 'PRISMA_CONFIG', column: 'note' },
    ];
    expect({
      summary: unexpectedColumnsSummary(columns),
      objects: unexpectedColumnObjects(columns),
    }).toEqual({
      summary:
        'Table "PRISMA_CONFIG" has columns theme and note, which Prisma did not create and does not keep.',
      objects: [
        { kind: 'table column', name: 'PRISMA_CONFIG.theme' },
        { kind: 'table column', name: 'PRISMA_CONFIG.note' },
      ],
    });
  });

  it('quotes a name that is not a plain identifier, so the parts stay apart', () => {
    const columns = [{ table: 'prisma config', column: 'x.y' }];
    expect({
      summary: unexpectedColumnsSummary(columns),
      objects: unexpectedColumnObjects(columns),
      dependents: dependentsSummary('_prisma_marker', [{ kind: 'view', name: 'my view' }]),
      dependentObjects: dependentObjects([{ kind: 'view', name: 'my view' }]),
    }).toEqual({
      summary:
        'Table "prisma config" has column "x.y", which Prisma did not create and does not keep.',
      objects: [{ kind: 'table column', name: '"prisma config"."x.y"' }],
      dependents: 'Table "_prisma_marker" cannot be dropped while view "my view" depends on it.',
      dependentObjects: [{ kind: 'view', name: '"my view"' }],
    });
  });

  it('doubles a quote inside a quoted name', () => {
    expect(unexpectedColumnObjects([{ table: 'prisma_config', column: 'a"b' }])).toEqual([
      { kind: 'table column', name: 'prisma_config."a""b"' },
    ]);
  });

  it("reads the table and columns from a step's meta, and nothing from a step without them", () => {
    expect({
      dependents: tableDependentsOf(step({ tableDependents: { table: '_prisma_marker' } })),
      holdsOnly: tableHoldsOnlyColumnsOf(
        step({ tableHoldsOnlyColumns: { table: 'prisma_config', columns: ['id', 'policies'] } }),
      ),
      none: [tableDependentsOf(step()), tableHoldsOnlyColumnsOf(step())],
    }).toEqual({
      dependents: { table: '_prisma_marker' },
      holdsOnly: { table: 'prisma_config', columns: ['id', 'policies'] },
      none: [undefined, undefined],
    });
  });
});
