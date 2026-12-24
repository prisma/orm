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

const User = model('User', { fields: { id: field.column(int4).id() } });
const Profile = model('Profile', {
  fields: { id: field.column(int4).id(), userId: field.column(int4) },
}).relations({
  omitted: rel.belongsTo<'User', 'userId', 'id'>('User', { from: 'userId', to: 'id' }),
  required: rel.belongsTo<'User', 'userId', 'id'>('User', {
    from: 'userId',
    to: 'id',
    optional: false,
  }),
  either: rel.belongsTo<'User', 'userId', 'id'>('User', {
    from: 'userId',
    to: 'id',
    optional: sometimes,
  }),
  tokenOmitted: rel.belongsTo<typeof User, 'userId', 'id'>(User, { from: 'userId', to: 'id' }),
  tokenRequired: rel.belongsTo<typeof User, 'userId', 'id'>(User, {
    from: 'userId',
    to: 'id',
    optional: false,
  }),
  tokenEither: rel.belongsTo<typeof User, 'userId', 'id'>(User, {
    from: 'userId',
    to: 'id',
    optional: sometimes,
  }),
  inferredTrue: rel.belongsTo(User, { from: 'userId', to: 'id', optional: true }),
  inferredEither: rel.belongsTo(User, { from: 'userId', to: 'id', optional: sometimes }),
  inferredOmitted: rel.belongsTo(User, { from: 'userId', to: 'id' }),
});

type Contract = SqlContractResult<{
  readonly family: typeof family;
  readonly target: typeof target;
  readonly models: { readonly User: typeof User; readonly Profile: typeof Profile };
}>;
type Relations = Contract['domain']['namespaces']['public']['models']['Profile']['relations'];

test('a belongsTo with the three type arguments of 8.0 takes optional, and has its nullability', () => {
  expectTypeOf<Relations['omitted']['nullable']>().toEqualTypeOf<false>();
  expectTypeOf<Relations['required']['nullable']>().toEqualTypeOf<false>();
  expectTypeOf<Relations['either']['nullable']>().toEqualTypeOf<boolean>();
  expectTypeOf<Relations['tokenOmitted']['nullable']>().toEqualTypeOf<false>();
  expectTypeOf<Relations['tokenRequired']['nullable']>().toEqualTypeOf<false>();
  expectTypeOf<Relations['tokenEither']['nullable']>().toEqualTypeOf<boolean>();
});

test('an inferred belongsTo has the nullability its optional states', () => {
  expectTypeOf<Relations['inferredTrue']['nullable']>().toEqualTypeOf<true>();
  expectTypeOf<Relations['inferredEither']['nullable']>().toEqualTypeOf<boolean>();
  expectTypeOf<Relations['inferredOmitted']['nullable']>().toEqualTypeOf<false>();
});

test('an optional that may be undefined is refused, as in 8.0', () => {
  // @ts-expect-error the property may be left out, but not hold undefined
  rel.belongsTo(User, { from: 'userId', to: 'id', optional: trueOrAbsent });
});
