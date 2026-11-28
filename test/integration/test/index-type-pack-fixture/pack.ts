/** A test-only extension pack with one index type and one query operation whose result has a method. See README.md. */
import type { SqlControlExtensionDescriptor } from '@internal/family-sql/control';
import { defineIndexTypes } from '@internal/sql-contract/index-types';
import type { SqlQueryOperationTypes } from '@internal/sql-contract/types';
import {
  buildOperation,
  type CodecExpression,
  type Expression,
  toExpr,
} from '@internal/sql-relational-core/expression';
import { type } from 'arktype';

export const fixtureIndexTypes = defineIndexTypes().add('fixture_am', {
  options: type({
    '+': 'reject',
    key_column: 'string',
  }),
});

type CodecTypesBase = Record<string, { readonly input: unknown; readonly output: unknown }>;

const TEXT_REF = { codecId: 'pg/text@1' } as const;
const TEXT_RESULT = { codecId: 'pg/text@1', nullable: false } as const;

type TextResult = typeof TEXT_RESULT;

/** The result of `fixtureChain`: a text expression that `and` extends with another term. */
export interface FixtureChain extends Expression<TextResult> {
  and(term: unknown): FixtureChain;
}

export type FixtureQueryOperationTypes<CT extends CodecTypesBase> = SqlQueryOperationTypes<
  CT,
  {
    readonly fixtureChain: {
      readonly self: { readonly codecId: 'pg/text@1' };
      readonly impl: (start: CodecExpression<'pg/text@1', boolean, CT>) => FixtureChain;
    };
  }
>;

function chainOf(expression: Expression<TextResult>): FixtureChain {
  return {
    ...expression,
    and: (term) =>
      chainOf(
        buildOperation({
          method: 'fixtureChain',
          args: [expression.buildAst(), toExpr(term, TEXT_REF)],
          returns: TEXT_RESULT,
          lowering: { targetFamily: 'sql', template: '{{self}} || {{arg0}}' },
        }),
      ),
  };
}

export function fixtureQueryOperations<
  CT extends CodecTypesBase,
>(): FixtureQueryOperationTypes<CT> {
  return {
    fixtureChain: {
      self: TEXT_REF,
      impl: (start) =>
        chainOf({ returnType: TEXT_RESULT, buildAst: () => toExpr(start, TEXT_REF) }),
    },
  };
}

export const fixtureIndexTypePack = {
  kind: 'extension',
  id: 'fixture-index-type',
  familyId: 'sql',
  targetId: 'postgres',
  version: '0.0.1',
  indexTypes: fixtureIndexTypes,
} as const;

export const fixtureIndexTypeControl: SqlControlExtensionDescriptor<'postgres'> = {
  ...fixtureIndexTypePack,
  queryOperations: () => fixtureQueryOperations(),
  create: () => ({ familyId: 'sql', targetId: 'postgres' }),
};
