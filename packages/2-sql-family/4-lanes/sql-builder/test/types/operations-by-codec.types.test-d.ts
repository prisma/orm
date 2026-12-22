import type { CodecExpression, Expression } from '@internal/sql-relational-core/expression';
import type { Functions } from '@internal/sql-relational-core/functions';
import { expectTypeOf, test } from 'vitest';
import type { FieldProxy } from '../../src/expression';
import type { QueryContext, Scope } from '../../src/scope';

type CT = {
  'pg/int4@1': { input: number; output: number; traits: readonly ['equality', 'numeric'] };
  'pg/text@1': { input: string; output: string; traits: readonly ['equality', 'textual'] };
};

type NumberResult = Expression<{ codecId: 'pg/int4@1'; nullable: false }>;
type TextResult = Expression<{ codecId: 'pg/text@1'; nullable: false }>;

type TargetOperations = {
  readonly distance: {
    readonly self: { readonly codecId: 'pg/int4@1' };
    readonly impl: (self: CodecExpression<'pg/int4@1', false, CT>, other: number) => NumberResult;
  };
};

type ExtensionOperations = {
  readonly distance: {
    readonly self: { readonly codecId: 'pg/text@1' };
    readonly impl: (self: CodecExpression<'pg/text@1', false, CT>, other: string) => TextResult;
  };
};

type Columns = {
  views: { codecId: 'pg/int4@1'; nullable: false };
  title: { codecId: 'pg/text@1'; nullable: false };
};
type PostScope = Scope & { topLevel: Columns; namespaces: { Post: Columns } };

type QueryContextWith<Operations> = QueryContext & {
  codecTypes: CT;
  capabilities: Record<string, Record<string, boolean>>;
  queryOperationTypes: Operations;
  resolvedColumnOutputTypes: Record<string, never>;
};

declare const f: FieldProxy<PostScope>;
declare const twoPackages: Functions<QueryContextWith<TargetOperations | ExtensionOperations>>;
declare const onePackage: Functions<QueryContextWith<TargetOperations>>;

test('one name from two packages is one function with each package signature as an overload', () => {
  expectTypeOf(twoPackages.distance(f.views, 3)).toEqualTypeOf<NumberResult>();
  expectTypeOf(twoPackages.distance(f.title, 'x')).toEqualTypeOf<TextResult>();
  // @ts-expect-error a text column takes the text overload's argument
  twoPackages.distance(f.title, 3);
});

test('one package keeps its signature', () => {
  expectTypeOf(onePackage.distance).toEqualTypeOf<TargetOperations['distance']['impl']>();
});
