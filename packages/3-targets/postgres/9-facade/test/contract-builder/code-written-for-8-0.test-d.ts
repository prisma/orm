/**
 * Code that compiles against the published 8.0.1, in which `.sql()` knew no `view` and `rel` no `localFields`. Every line has the type it has there; this file compiles against both.
 */
import type { Contract, ControlPolicy } from '@internal/contract/types';
import type { SqlStorage } from '@internal/sql-contract/types';
import type { ModelLike } from '@internal/sql-contract-ts/contract-builder';
import { expectTypeOf, test } from 'vitest';
import {
  type ContractModelBuilder,
  defineContract,
  field,
  model,
  postgres18,
  postgresDriver,
  rel,
} from '../../src/exports/contract-builder';

const base = { requiredCapabilities: [...postgres18, ...postgresDriver] };
declare const anything: ReturnType<typeof JSON.parse>;
declare const flag: boolean;
declare const someString: string;

const int = { codecId: 'pg/int4@1' } as const;
const User = model('User', { fields: { id: field.column(int).id() } });
const Post = model('Post', { fields: { id: field.column(int).id(), userId: field.column(int) } });
const Link = model('Link', { fields: { userId: field.column(int), postId: field.column(int) } });

type StateOf<T> = T extends { readonly __state: infer State } ? State : never;
type ByOf<T> = StateOf<T> extends { readonly by: infer By } ? By : never;

test('type arguments are written out', () => {
  const many = rel.hasMany<'Post', 'userId'>('Post', { by: 'userId' });
  expectTypeOf<ByOf<typeof many>>().toEqualTypeOf<'userId'>();
  rel.hasMany<typeof Post, 'userId'>(Post, { by: 'userId' });
  rel.hasOne<'Post', 'userId'>('Post', { by: 'userId' });
  rel.hasOne<typeof Post, readonly ['userId']>(Post, { by: ['userId'] });
  rel.manyToMany<'Post', 'Link', 'userId', 'postId'>('Post', {
    through: 'Link',
    from: 'userId',
    to: 'postId',
  });
  rel.manyToMany<typeof Post, typeof Link, 'userId', 'postId'>(Post, {
    through: Link,
    from: 'userId',
    to: 'postId',
  });
});

test('a value of type any gives what it gave', () => {
  const options = rel.hasMany('Post', anything);
  expectTypeOf<ByOf<typeof options>>().toEqualTypeOf<string | readonly string[]>();
  expectTypeOf<keyof StateOf<typeof options>>().toEqualTypeOf<'kind' | 'toModel' | 'by'>();
  const token = rel.hasOne(Post, anything);
  expectTypeOf<keyof StateOf<typeof token>>().toEqualTypeOf<'kind' | 'toModel' | 'by'>();
  const by = rel.hasMany(Post, { by: anything });
  expectTypeOf<keyof StateOf<typeof by>>().toEqualTypeOf<'kind' | 'toModel' | 'by'>();
  const whole = rel.manyToMany(anything, anything);
  expectTypeOf<keyof StateOf<typeof whole>>().toEqualTypeOf<
    'kind' | 'toModel' | 'through' | 'from' | 'to'
  >();
  rel.hasMany(anything, anything);

  const stage = User.sql(anything);
  const models: Record<string, ModelLike> = { User: stage, Any: anything };
  expectTypeOf(models).not.toBeAny();
  const contract = defineContract({ ...base, models: { User: User.sql(anything) } });
  type Entries = (typeof contract)['storage']['namespaces']['public']['entries'];
  expectTypeOf<'view' extends keyof Entries ? true : false>().toEqualTypeOf<false>();
});

test('a value is typed after a function', () => {
  type Many = ReturnType<typeof rel.hasMany>;
  type One = ReturnType<typeof rel.hasOne>;
  type Through = ReturnType<typeof rel.manyToMany>;
  const many: Many = rel.hasMany('Post', { by: 'userId' });
  const one: One = rel.hasOne(Post, { by: 'userId' });
  const through: Through = rel.manyToMany(Post, { through: Link, from: 'userId', to: 'postId' });
  model('User', { fields: { id: field.column(int).id() }, relations: { many, one, through } });

  const wrapped = (...args: Parameters<typeof rel.hasMany>) => rel.hasMany(...args);
  wrapped('Post', { by: 'userId' });
  const typed: typeof rel.hasMany = rel.hasMany;
  typed(Post, { by: 'userId' });
  const narrow: (to: string, options: { readonly by: string }) => Many = rel.hasMany;
  narrow('Post', { by: 'userId' });
  const link = (...args: Parameters<typeof rel.manyToMany>) => rel.manyToMany(...args);
  link('Post', { through: 'Link', from: 'userId', to: 'postId' });

  const modelName: Parameters<typeof rel.hasMany>[0] = 'Post';
  expectTypeOf(modelName).toEqualTypeOf<string>();
  const junction: Parameters<typeof rel.manyToMany>[1] = { through: 'Link', from: 'a', to: 'b' };
  const junctionName: string = junction.through;
  expectTypeOf(junctionName).toEqualTypeOf<string>();
  const owner: Parameters<typeof rel.belongsTo>[0] = 'User';
  expectTypeOf(owner).toEqualTypeOf<string>();

  type Stage = Parameters<typeof User.sql>[0];
  const stage: Stage = { table: 'users' };
  const models: Record<string, ModelLike> = { User: User.sql(stage) };
  expectTypeOf(models).not.toBeAny();
});

test('a union, a boolean and a policy that is any policy', () => {
  rel.hasMany(Post, { by: flag ? 'id' : 'userId' });
  rel.hasMany('Post', { by: flag ? 'id' : ['userId'] });
  rel.hasOne('Post', { by: someString });
  const options = { by: someString };
  rel.hasMany('Post', options);
  const policy: ControlPolicy = 'external';
  const contract = defineContract({
    ...base,
    models: {
      User: User.sql({ table: flag ? 'users' : 'user', control: policy }),
      Post: Post.sql(flag ? { table: 'posts' } : { control: 'observed' }),
      Link: Link.sql({ table: someString }),
    },
  });
  expectTypeOf(contract.target).toEqualTypeOf<'postgres'>();
});

test('wrappers', () => {
  function childrenOf<const Name extends string, const By extends string>(name: Name, by: By) {
    return rel.hasMany(name, { by });
  }
  const children = childrenOf('Post', 'userId');
  expectTypeOf<ByOf<typeof children>>().toEqualTypeOf<'userId'>();
  function parentOf<const Name extends string>(name: Name) {
    return rel.belongsTo(name, { from: 'userId', to: 'id', optional: true });
  }
  model('Post', {
    fields: { userId: field.column(int).optional() },
    relations: { user: parentOf('User'), post: rel.hasMany(flag ? User : Post, { by: 'id' }) },
  });
  function withOptions<O extends { readonly by: string }>(options: O) {
    return rel.hasOne('Post', options);
  }
  withOptions({ by: 'userId' });

  function stored<const Table extends string>(table: Table) {
    return User.sql({ table });
  }
  const contract = defineContract({ ...base, models: { User: stored('users') } });
  expectTypeOf<
    keyof (typeof contract)['storage']['namespaces']['public']['entries']['table']
  >().toEqualTypeOf<'users'>();

  function named<Name extends string>(name: Name) {
    return defineContract({
      ...base,
      models: { User: User.sql({ table: name }) },
    });
  }
  const general: Contract<SqlStorage> = named('users');
  expectTypeOf(general).not.toBeAny();
});

test('a builder is annotated', () => {
  const builder: ContractModelBuilder<
    'User',
    typeof User.stageOne.fields,
    Record<never, never>,
    undefined,
    { readonly table: 'users' }
  > = User.sql({ table: 'users' });
  const models: Record<string, ModelLike> = { User: builder };
  const byHand: ModelLike = {
    stageOne: User.stageOne,
    __attributes: undefined,
    __sql: { table: 'users' },
    __duplicateNames: undefined,
    buildAttributesSpec: () => undefined,
    buildSqlSpec: () => ({ table: 'users' }),
  };
  const table: string | undefined = byHand.__sql?.table;
  expectTypeOf(models).not.toBeAny();
  expectTypeOf(table).toEqualTypeOf<string | undefined>();
});
