import type { SupabaseDb } from '@internal/extension-supabase/runtime';
import {
  defineContract,
  field,
  model,
  postgres18,
  postgresDriver,
  rel,
} from '@internal/postgres/contract-builder';
import { expectTypeOf, test } from 'vitest';
import { AuthUser } from '../src/exports/contract';
import supabasePack from '../src/exports/pack';
import type { Contract as EmittedContract } from './fixtures/example-app/contract';

const pgUuid = { codecId: 'pg/uuid@1', dataType: 'pg/uuid', nullable: false } as const;

const Profile = model('Profile', {
  fields: {
    id: field.column(pgUuid).id(),
    userId: field.column(pgUuid).unique(),
  },
  relations: {
    user: rel.belongsTo(AuthUser, { from: 'userId', to: 'id' }),
  },
}).sql({ table: 'profile' });

const Post = model('Post', {
  fields: {
    id: field.column(pgUuid).id(),
    profileId: field.column(pgUuid),
  },
  relations: {
    author: rel.belongsTo(Profile, { from: 'profileId', to: 'id' }),
  },
}).sql({ table: 'post' });

const builtContract = defineContract({
  requiredCapabilities: [...postgres18, ...postgresDriver],
  extensions: { supabase: supabasePack },
  models: { Profile, Post },
});

type BuiltContract = typeof builtContract;
type BuiltModels = BuiltContract['domain']['namespaces']['public']['models'];

const emittedDb = {} as SupabaseDb<EmittedContract>;
const builtDb = {} as SupabaseDb<BuiltContract>;

test('an emitted relation to another contract space cannot be included', () => {
  const profiles = emittedDb.asServiceRole().orm.public.Profile;
  expectTypeOf(profiles.where({ username: 'ada' }).select('id', 'userId')).not.toBeNever();
  // @ts-expect-error a relation to another contract space cannot be followed in a query
  profiles.include('user');
});

test('a TypeScript-built relation to another contract space is typed never', () => {
  expectTypeOf<BuiltModels['Profile']['relations']['user']>().toBeNever();
});

test('a TypeScript-built relation to another contract space cannot be included', () => {
  const profiles = builtDb.asServiceRole().orm.public.Profile;
  expectTypeOf(profiles.select('id', 'userId')).not.toBeNever();
  // @ts-expect-error a relation to another contract space cannot be followed in a query
  profiles.include('user');
});

test('a TypeScript-built relation within the contract keeps its target', () => {
  expectTypeOf<BuiltModels['Post']['relations']['author']>().not.toBeAny();
  expectTypeOf<
    BuiltModels['Post']['relations']['author']['to']['model']
  >().toEqualTypeOf<'Profile'>();
  expectTypeOf(builtDb.asServiceRole().orm.public.Post.include('author')).not.toBeNever();
});
