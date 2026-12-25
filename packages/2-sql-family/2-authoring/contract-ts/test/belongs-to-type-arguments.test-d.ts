import type { FamilyPackRef, TargetPackRef } from '@internal/framework-components/components';
import { expectTypeOf, test } from 'vitest';
import { field, model, rel } from '../src/contract-builder';
import type { SqlContractResult } from '../src/contract-types';
import { columnDescriptor } from './helpers/column-descriptor';

declare const family: FamilyPackRef<'sql'>;
declare const target: TargetPackRef<'sql', 'postgres'> & { readonly defaultNamespaceId: 'public' };
declare const sometimes: boolean;
declare const trueOrAbsent: true | undefined;

const int4 = columnDescriptor('pg/int4@1');
const link = { from: 'userId', to: 'id' } as const;
const widened = { optional: false };

const User = model('User', { fields: { id: field.column(int4).id() } });
const Profile = model('Profile', {
  fields: {
    id: field.column(int4).id(),
    userId: field.column(int4),
    editorId: field.column(int4).optional(),
  },
}).relations({
  argumentsOmitted: rel.belongsTo<'User', 'userId', 'id'>('User', link),
  argumentsFalse: rel.belongsTo<'User', 'userId', 'id'>('User', { ...link, optional: false }),
  argumentsTrue: rel.belongsTo<'User', 'userId', 'id'>('User', { ...link, optional: true }),
  argumentsBoolean: rel.belongsTo<'User', 'userId', 'id'>('User', { ...link, optional: sometimes }),
  tokenArgumentsOmitted: rel.belongsTo<typeof User, 'userId', 'id'>(User, link),
  tokenArgumentsFalse: rel.belongsTo<typeof User, 'userId', 'id'>(User, {
    ...link,
    optional: false,
  }),
  tokenArgumentsTrue: rel.belongsTo<typeof User, 'userId', 'id'>(User, { ...link, optional: true }),
  lazyArgumentsTrue: rel.belongsTo<typeof User, 'userId', 'id'>(() => User, {
    ...link,
    optional: true,
  }),
  lazyArgumentsOmitted: rel.belongsTo<typeof User, 'userId', 'id'>(() => User, link),
  tokenArgumentsBoolean: rel.belongsTo<typeof User, 'userId', 'id'>(User, {
    ...link,
    optional: sometimes,
  }),
  nameOmitted: rel.belongsTo('User', { from: 'userId', to: 'id' }),
  nameFalse: rel.belongsTo('User', { from: 'userId', to: 'id', optional: false }),
  nameTrue: rel.belongsTo('User', { from: 'userId', to: 'id', optional: true }),
  nameBoolean: rel.belongsTo('User', { from: 'userId', to: 'id', optional: sometimes }),
  nameSpread: rel.belongsTo('User', { from: 'userId', to: 'id', ...widened }),
  tokenOmitted: rel.belongsTo(User, { from: 'userId', to: 'id' }),
  tokenFalse: rel.belongsTo(User, { from: 'userId', to: 'id', optional: false }),
  tokenTrue: rel.belongsTo(User, { from: 'userId', to: 'id', optional: true }),
  tokenBoolean: rel.belongsTo(User, { from: 'userId', to: 'id', optional: sometimes }),
  tokenSpread: rel.belongsTo(User, { from: 'userId', to: 'id', ...widened }),
  lazyTrue: rel.belongsTo(() => User, { from: 'userId', to: 'id', optional: true }),
  sqlTrue: rel
    .belongsTo(User, { from: 'userId', to: 'id', optional: true })
    .sql({ fk: { constraint: false } }),
  sqlBoolean: rel
    .belongsTo(User, { from: 'userId', to: 'id', optional: sometimes })
    .sql({ fk: { constraint: false } }),
  nullableField: rel.belongsTo(User, { from: 'editorId', to: 'id' }),
  nullableFieldBoolean: rel.belongsTo(User, { from: 'editorId', to: 'id', optional: sometimes }),
});

type Contract = SqlContractResult<{
  readonly family: typeof family;
  readonly target: typeof target;
  readonly models: { readonly User: typeof User; readonly Profile: typeof Profile };
}>;
type Relations = Contract['domain']['namespaces']['public']['models']['Profile']['relations'];
type NullableOf<Name extends keyof Relations> = {
  [Relation in Name]: Relations[Relation] extends { readonly nullable: infer Nullable }
    ? Nullable
    : never;
};

test('a belongsTo with the three type arguments of 8.0 takes optional', () => {
  expectTypeOf<
    NullableOf<
      | 'argumentsOmitted'
      | 'argumentsFalse'
      | 'argumentsTrue'
      | 'argumentsBoolean'
      | 'tokenArgumentsOmitted'
      | 'tokenArgumentsFalse'
      | 'tokenArgumentsTrue'
      | 'tokenArgumentsBoolean'
      | 'lazyArgumentsTrue'
      | 'lazyArgumentsOmitted'
    >
  >().toEqualTypeOf<{
    argumentsOmitted: false;
    argumentsFalse: false;
    argumentsTrue: true;
    argumentsBoolean: false;
    tokenArgumentsOmitted: false;
    tokenArgumentsFalse: false;
    tokenArgumentsTrue: true;
    tokenArgumentsBoolean: false;
    lazyArgumentsTrue: true;
    lazyArgumentsOmitted: false;
  }>();
});

test('over required fields, only a literal optional: true makes the relation nullable', () => {
  expectTypeOf<
    NullableOf<
      | 'nameOmitted'
      | 'nameFalse'
      | 'nameTrue'
      | 'nameBoolean'
      | 'nameSpread'
      | 'tokenOmitted'
      | 'tokenFalse'
      | 'tokenTrue'
      | 'tokenBoolean'
      | 'tokenSpread'
      | 'lazyTrue'
      | 'sqlTrue'
      | 'sqlBoolean'
    >
  >().toEqualTypeOf<{
    nameOmitted: false;
    nameFalse: false;
    nameTrue: true;
    nameBoolean: false;
    nameSpread: false;
    tokenOmitted: false;
    tokenFalse: false;
    tokenTrue: true;
    tokenBoolean: false;
    tokenSpread: false;
    lazyTrue: true;
    sqlTrue: true;
    sqlBoolean: false;
  }>();
});

test('a nullable field makes the relation nullable whatever is known about optional', () => {
  expectTypeOf<NullableOf<'nullableField' | 'nullableFieldBoolean'>>().toEqualTypeOf<{
    nullableField: true;
    nullableFieldBoolean: true;
  }>();
});

test('a variable that holds a belongsTo takes one with another optional', () => {
  const omitted = rel.belongsTo(User, { from: 'editorId', to: 'id' });
  const optional = rel.belongsTo(User, { from: 'editorId', to: 'id', optional: true });
  expectTypeOf(optional).toExtend<typeof omitted>();
  expectTypeOf(omitted).toExtend<typeof optional>();

  const omittedByName = rel.belongsTo('User', { from: 'editorId', to: 'id' });
  const optionalByName = rel.belongsTo('User', { from: 'editorId', to: 'id', optional: true });
  expectTypeOf(optionalByName).toExtend<typeof omittedByName>();
  expectTypeOf(omittedByName).toExtend<typeof optionalByName>();

  const omittedWithSql = omitted.sql({ fk: { constraint: false } });
  const optionalWithSql = optional.sql({ fk: { constraint: false } });
  expectTypeOf(optionalWithSql).toExtend<typeof omittedWithSql>();
  expectTypeOf(omittedWithSql).toExtend<typeof optionalWithSql>();
});

test('an optional that may be undefined is refused, as in 8.0', () => {
  // @ts-expect-error the property may be left out, but not hold undefined
  rel.belongsTo(User, { from: 'userId', to: 'id', optional: trueOrAbsent });
});

test('a field the target model does not have is refused', () => {
  // @ts-expect-error User has no field named nope
  rel.belongsTo(User, { from: 'userId', to: 'nope', optional: true });
});
