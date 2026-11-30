import { asNamespaceId, type JsonValue } from '@internal/contract/types';
import type { ResolvedEnumValueRenameStatement } from '@internal/framework-components/control';
import { describe, expect, it } from 'vitest';
import { planEnumValueRewrites } from '../src/core/migrations/enum-value-planning';
import {
  BIGINT_CODEC_ID,
  bigintCodecs,
  codecRef,
  contractWith,
  noCodecs,
  refusal,
  rename,
  rewrites,
  tablesOf,
  taskColumn,
} from './enum-value-fixtures';

type Members = Readonly<Record<string, JsonValue>>;

function plan(
  from: Members,
  to: Members,
  statements: readonly ResolvedEnumValueRenameStatement[] = [],
) {
  return planEnumValueRewrites({
    statements,
    fromContract: contractWith({ members: from, columns: [taskColumn] }),
    contract: contractWith({ members: to, columns: [taskColumn] }),
    tables: tablesOf(['app.task.status']),
    codecs: noCodecs,
  });
}

/** The rewrite of the `status` column of `task` that changes `from` to `to` for enum value `member`. */
function rewrite(
  member: string,
  from: JsonValue,
  to: JsonValue | undefined,
  statement?: ResolvedEnumValueRenameStatement,
) {
  return {
    enumValue: { namespaceId: asNamespaceId('app'), enum: 'Status', member },
    namespaceId: 'app',
    table: 'task',
    column: 'status',
    codecRef,
    many: false,
    member: undefined,
    from,
    to,
    statement,
  };
}

const CYCLE_WHY =
  'The plan rewrites a changed stored value in every row that holds it, one value after another, and no order of the rewrites moves values in a cycle.';

describe('planEnumValueRewrites refuses members that keep their names and move stored values in a cycle', () => {
  it('and gives a route through a value no member stores, in two plans', () => {
    expect(
      refusal(plan({ ACTIVE: 'active', OLD: 'old' }, { ACTIVE: 'old', OLD: 'active' })),
    ).toEqual({
      kind: 'unsupportedOperation',
      summary:
        'Cannot change the stored values of enum "Status": enum values "Status.ACTIVE" and "Status.OLD" move stored values in a cycle, "active" to "old" and "old" to "active", and a rewrite of one would overwrite the other before it is read',
      why: `${CYCLE_WHY} Make the change in two plans: first give "Status.ACTIVE" a stored value no member stores, such as "prisma_swap", and give "Status.OLD" the stored value "active", and plan and apply that; then give "Status.ACTIVE" the stored value "old", and plan again.`,
    });
  });

  it('plans both plans of the route', () => {
    const between = { ACTIVE: 'prisma_swap', OLD: 'active' };
    expect(rewrites(plan({ ACTIVE: 'active', OLD: 'old' }, between))).toEqual([
      rewrite('ACTIVE', 'active', 'prisma_swap'),
      rewrite('OLD', 'old', 'active'),
    ]);
    expect(rewrites(plan(between, { ACTIVE: 'old', OLD: 'active' }))).toEqual([
      rewrite('ACTIVE', 'prisma_swap', 'old'),
    ]);
  });

  it('moves a cycle of integer stored values through the next integer no member stores', () => {
    expect(
      refusal(plan({ LOW: 1, MID: 2, HIGH: 3, TOP: 7 }, { LOW: 2, MID: 3, HIGH: 1, TOP: 7 })),
    ).toEqual({
      kind: 'unsupportedOperation',
      summary:
        'Cannot change the stored values of enum "Status": enum values "Status.LOW", "Status.MID" and "Status.HIGH" move stored values in a cycle, 1 to 2, 2 to 3 and 3 to 1, and a rewrite of one would overwrite the other before it is read',
      why: `${CYCLE_WHY} Make the change in two plans: first give "Status.LOW" a stored value no member stores, such as 8, and give "Status.MID" the stored value 3 and "Status.HIGH" the stored value 1, and plan and apply that; then give "Status.LOW" the stored value 2, and plan again.`,
    });
  });

  it('moves a cycle of non-integer stored values through a whole number no member stores', () => {
    expect(refusal(plan({ LOW: 1.5, HIGH: 2.5 }, { LOW: 2.5, HIGH: 1.5 }))).toEqual({
      kind: 'unsupportedOperation',
      summary:
        'Cannot change the stored values of enum "Status": enum values "Status.LOW" and "Status.HIGH" move stored values in a cycle, 1.5 to 2.5 and 2.5 to 1.5, and a rewrite of one would overwrite the other before it is read',
      why: `${CYCLE_WHY} Make the change in two plans: first give "Status.LOW" a stored value no member stores, such as 3, and give "Status.HIGH" the stored value 1.5, and plan and apply that; then give "Status.LOW" the stored value 2.5, and plan again.`,
    });
  });
});

describe('planEnumValueRewrites refuses rename statements that move stored values in a cycle', () => {
  it('gives the route in two plans', () => {
    const statements = [rename('ACTIVE', 'X'), rename('OLD', 'Y')];
    expect(
      refusal(plan({ ACTIVE: 'active', OLD: 'old' }, { X: 'old', Y: 'active' }, statements)),
    ).toEqual({
      kind: 'statementRefused',
      summary:
        'Cannot rename enum value "Status.ACTIVE" to "Status.X": the renames move stored values in a cycle, "active" to "old" and "old" to "active", and a rewrite of one would overwrite the other before it is read',
      why: `${CYCLE_WHY} Make the change in two plans: first give "Status.X" a stored value no member stores, such as "prisma_swap", and give "Status.Y" the stored value "active", and plan and apply that with the same statements; then give "Status.X" the stored value "old", and plan again without them.`,
      refusedStatement: rename('ACTIVE', 'X'),
    });
    expect(rewrites(plan({ ACTIVE: 'active', OLD: 'old' }, { X: 'old', Y: 'active' }))).toEqual([
      rewrite('ACTIVE', 'active', undefined),
      rewrite('OLD', 'old', undefined),
    ]);
  });

  it('plans both plans of the route', () => {
    const statements = [rename('ACTIVE', 'X'), rename('OLD', 'Y')];
    const between = { X: 'prisma_swap', Y: 'active' };
    expect(rewrites(plan({ ACTIVE: 'active', OLD: 'old' }, between, statements))).toEqual([
      rewrite('ACTIVE', 'active', 'prisma_swap', statements[0]),
      rewrite('OLD', 'old', 'active', statements[1]),
    ]);
    expect(rewrites(plan(between, { X: 'old', Y: 'active' }))).toEqual([
      rewrite('X', 'prisma_swap', 'old'),
    ]);
  });

  it('gives the route in two plans when a member that keeps its name is in the cycle', () => {
    const statement = rename('OLD', 'LEGACY');
    expect(
      refusal(
        plan({ ACTIVE: 'active', OLD: 'old' }, { ACTIVE: 'old', LEGACY: 'active' }, [statement]),
      ),
    ).toEqual({
      kind: 'statementRefused',
      summary:
        'Cannot rename enum value "Status.OLD" to "Status.LEGACY": the renames move stored values in a cycle, "active" to "old" and "old" to "active", and a rewrite of one would overwrite the other before it is read',
      why: `${CYCLE_WHY} Make the change in two plans: first give "Status.ACTIVE" a stored value no member stores, such as "prisma_swap", and give "Status.LEGACY" the stored value "active", and plan and apply that with the same statements; then give "Status.ACTIVE" the stored value "old", and plan again without them.`,
      refusedStatement: statement,
    });
  });

  it('plans both plans of the route when a member that keeps its name is in the cycle', () => {
    const statement = rename('OLD', 'LEGACY');
    const between = { ACTIVE: 'prisma_swap', LEGACY: 'active' };
    expect(rewrites(plan({ ACTIVE: 'active', OLD: 'old' }, between, [statement]))).toEqual([
      rewrite('ACTIVE', 'active', 'prisma_swap'),
      rewrite('OLD', 'old', 'active', statement),
    ]);
    expect(rewrites(plan(between, { ACTIVE: 'old', LEGACY: 'active' }))).toEqual([
      rewrite('ACTIVE', 'prisma_swap', 'old'),
    ]);
  });
});

describe('planEnumValueRewrites, a new member that stores the value of a member the change removes', () => {
  it('removes the value of the removed member before a member that keeps its name takes it', () => {
    expect(rewrites(plan({ ARCHIVED: 'archived', DONE: 'done' }, { ARCHIVED: 'done' }))).toEqual([
      rewrite('DONE', 'done', undefined),
      rewrite('ARCHIVED', 'archived', 'done'),
    ]);
  });

  it('rewrites the rows a rename statement moves, and the new member starts with none', () => {
    const statement = rename('ARCHIVED', 'RETIRED');
    expect(
      rewrites(
        plan({ ARCHIVED: 'archived' }, { RETIRED: 'retired', HIDDEN: 'archived' }, [statement]),
      ),
    ).toEqual([rewrite('ARCHIVED', 'archived', 'retired', statement)]);
  });

  it('removes the value of a member the change removes before a rename statement gives its value to another', () => {
    const statement = rename('ARCHIVED', 'CLOSED');
    expect(
      rewrites(plan({ ARCHIVED: 'archived', DONE: 'done' }, { CLOSED: 'done' }, [statement])),
    ).toEqual([
      rewrite('DONE', 'done', undefined),
      rewrite('ARCHIVED', 'archived', 'done', statement),
    ]);
  });

  it('keeps the rows under the new member a rename statement names', () => {
    expect(
      rewrites(plan({ A: 'a', B: 'b' }, { V: 'v', N: 'a', B: 'b' }, [rename('A', 'N')])),
    ).toEqual([]);
  });

  it('removes the value of a member no statement pairs, whichever new member stores it', () => {
    expect(rewrites(plan({ A: 'a', B: 'b' }, { V: 'v', N: 'a', B: 'b' }))).toEqual([
      rewrite('A', 'a', undefined),
    ]);
  });
});

describe('planEnumValueRewrites refusals', () => {
  it('write integer stored values without quotes', () => {
    const integers = (members: Members) =>
      contractWith({ members, columns: [taskColumn], codecId: BIGINT_CODEC_ID });
    expect(
      refusal(
        planEnumValueRewrites({
          statements: [],
          fromContract: integers({ LOW: '3', HIGH: '4' }),
          contract: integers({ LOW: '4', HIGH: '3' }),
          tables: tablesOf(['app.task.status']),
          codecs: bigintCodecs,
        }),
      ).summary,
    ).toBe(
      'Cannot change the stored values of enum "Status": enum values "Status.LOW" and "Status.HIGH" move stored values in a cycle, 3 to 4 and 4 to 3, and a rewrite of one would overwrite the other before it is read',
    );
  });
});
