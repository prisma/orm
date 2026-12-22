import type {
  ContractWithTypeMaps,
  ExtractCodecTypes,
  TypeMapsPhantomKey,
} from '@internal/sql-contract/types';
import type { Expression } from '@internal/sql-relational-core/expression';
import type { BindSiteParams } from '@internal/sql-runtime';
import { expectTypeOf, test } from 'vitest';
import type { shorthandToWhereExpr } from '../src/filters';
import type { CodecField, CodecListField, ModelAccessor, ShorthandWhereFilter } from '../src/types';
import { createCollectionFor } from './collection-fixtures';
import { createFragmentsOrm, type SoftDeleteContract } from './fragments-fixture';
import type { TestContract } from './helpers';

declare const params: BindSiteParams<{
  id: 'pg/int4@1';
  email: 'pg/text@1';
  optional: { codecId: 'pg/int4@1'; nullable: true };
}>;
declare const many: Expression<{ codecId: 'pg/int4@1'; nullable: false; many: true }>;
declare const lists: BindSiteParams<{
  ids: { codecId: 'pg/int4@1'; many: { elementNullable: false } };
  maybeIds: { codecId: 'pg/int4@1'; nullable: true; many: { elementNullable: false } };
  idsWithNulls: { codecId: 'pg/int4@1'; many: { elementNullable: true } };
  emails: { codecId: 'pg/text@1'; many: { elementNullable: false } };
}>;

test('prepared predicate positions preserve codec identity, scalar shape, nullability and traits', () => {
  const { collection } = createCollectionFor('User');
  collection.where({ id: params.id, email: params.email, invitedById: params.id });
  collection.where((user) => user.id.eq(params.id));
  collection.where((user) => user.invitedById.neq(params.id));
  collection.where((user) => user.id.gte(params.id));
  collection.where((user) => user.email.like(params.email));
  collection.where((user) => user.id.in([params.id, 1, params.id]));
  collection.where((user) => user.id.notIn([2, params.id]));
  collection.where((user) => user.posts.some((post) => post.id.eq(params.id)));
  collection.where((user) => user.posts.some({ id: params.id }));
  collection.select('id').prepared.first({ id: params.id });
  collection.select('id').prepared.first((user) => user.id.eq(params.id));
  // @ts-expect-error different codec identity
  collection.where({ id: params.email });
  // @ts-expect-error different codec identity
  collection.where((user) => user.id.eq(params.email));
  collection.where({ invitedById: params.optional, id: params.optional });
  collection.where((user) => user.invitedById.eq(params.optional));
  collection.where((user) => user.id.neq(params.optional));
  // @ts-expect-error nullable ordering operands remain unsupported
  collection.where((user) => user.id.gt(params.optional));
  collection.where((user) => user.id.gt(user.invitedById));
  collection.where((user) => user.id.gte(user.invitedById));
  collection.where((user) => user.id.lt(user.invitedById));
  collection.where((user) => user.invitedById.lte(user.invitedById));
  collection.where((user) => user.posts.some((post) => post.views.lt(user.invitedById)));
  // @ts-expect-error nullable column of a different codec
  collection.where((user) => user.email.gt(user.invitedById));
  // @ts-expect-error nullable prepared parameter on a nullable receiver
  collection.where((user) => user.invitedById.lte(params.optional));
  // @ts-expect-error nullable list member
  collection.where((user) => user.id.in([params.id, params.optional]));
  // @ts-expect-error wrong codec in a fixed list
  collection.where((user) => user.id.notIn([params.email]));
  collection.where((user) => user.id.in(lists.ids));
  collection.where((user) => user.id.notIn(lists.ids));
  collection.where((user) => user.posts.some((post) => post.id.in(lists.ids)));
  collection.select('id').prepared.first((user) => user.id.notIn(lists.ids));
  // @ts-expect-error a list parameter of another element codec
  collection.where((user) => user.id.in(lists.emails));
  // @ts-expect-error a list parameter that may be null
  collection.where((user) => user.id.in(lists.maybeIds));
  // @ts-expect-error a list parameter whose elements may be null
  collection.where((user) => user.id.notIn(lists.idsWithNulls));
  // @ts-expect-error a scalar parameter where a list is required
  collection.where((user) => user.id.in(params.id));
  // @ts-expect-error a list parameter cannot stand in for one member of a fixed list
  collection.where((user) => user.id.in([lists.ids]));
  // @ts-expect-error list expressions cannot stand in for individual scalar operands
  collection.where((user) => user.id.eq(many));
  // @ts-expect-error a list parameter cannot stand in for a scalar operand
  collection.where((user) => user.id.eq(lists.ids));
  // @ts-expect-error numeric fields have no textual trait
  collection.where((user) => user.id.like(params.email));
  // @ts-expect-error wrong terminal-filter codec
  collection.select('id').prepared.first({ id: params.email });
});

type NoEqualityContract = ContractWithTypeMaps<
  Omit<TestContract, TypeMapsPhantomKey>,
  {
    codecTypes: Omit<ExtractCodecTypes<TestContract>, 'pg/int4@1'> & {
      'pg/int4@1': { input: number; output: number; traits: 'numeric' };
    };
  }
>;

test('shorthand translation preserves the model and codec boundary', () => {
  type Filter = Parameters<typeof shorthandToWhereExpr<TestContract, 'public', 'User'>>[3];
  expectTypeOf<{ id: number }>().toExtend<Filter>();
  expectTypeOf<{ id: typeof params.id }>().toExtend<Filter>();
  expectTypeOf<{ missing: number }>().not.toExtend<Filter>();
  expectTypeOf<{ id: typeof params.email }>().not.toExtend<Filter>();
});

test('prepared shorthand does not add equality to an untraited codec', () => {
  expectTypeOf<typeof params.id>().not.toExtend<
    ShorthandWhereFilter<NoEqualityContract, 'public', 'User'>['id']
  >();
  expectTypeOf<ModelAccessor<NoEqualityContract, 'User'>['id']>().not.toHaveProperty('eq');
});

type RefinedInputContract = ContractWithTypeMaps<
  Omit<TestContract, TypeMapsPhantomKey>,
  {
    codecTypes: ExtractCodecTypes<TestContract>;
    fieldInputTypes: { public: { User: { id: `${number}` } } };
  }
>;

test('predicate literals take the field input type', () => {
  type FieldInputOperand = Parameters<ModelAccessor<RefinedInputContract, 'User'>['id']['eq']>[0];
  type FieldInputFilter = ShorthandWhereFilter<RefinedInputContract, 'public', 'User'>;
  expectTypeOf<'42'>().toExtend<FieldInputOperand>();
  expectTypeOf<number>().not.toExtend<FieldInputOperand>();
  expectTypeOf<{ id: '42' }>().toExtend<FieldInputFilter>();
  expectTypeOf<{ id: 42 }>().not.toExtend<FieldInputFilter>();
  expectTypeOf<{ id: typeof params.optional }>().toExtend<FieldInputFilter>();
});

test('a list field does not take a list parameter in in or notIn', () => {
  const { plain } = createFragmentsOrm();
  plain.Tag.where((tag) => tag.labels.in([['a']]));
  // @ts-expect-error a list field has no membership test against a list parameter
  plain.Tag.where((tag) => tag.labels.in(lists.emails));
  // @ts-expect-error a list field has no membership test against a list parameter
  plain.Tag.where((tag) => tag.labels.notIn(lists.emails));
});

test('a codec field takes a list parameter and a codec list field does not', () => {
  const textLists = {} as BindSiteParams<{
    names: { codecId: 'pg/text@1'; many: { elementNullable: false } };
  }>;
  const title = {} as CodecField<SoftDeleteContract, 'pg/text@1'>;
  const labels = {} as CodecListField<SoftDeleteContract, 'pg/text@1'>;
  title.in(textLists.names);
  // @ts-expect-error a list field has no membership test against a list parameter
  labels.in(textLists.names);
});
