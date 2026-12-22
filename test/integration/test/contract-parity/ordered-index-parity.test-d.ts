import { describe, expectTypeOf, test } from 'vitest';
import type { Built, Emitted } from './parity-types';

type OrderedPostIndex<Contract> = Contract extends {
  readonly storage: {
    readonly namespaces: {
      readonly public: {
        readonly entries: {
          readonly table: { readonly ordered_posts: { readonly indexes: infer Indexes } };
        };
      };
    };
  };
}
  ? Indexes extends readonly (infer Index)[]
    ? Index
    : never
  : never;

type ByPrefix<Contract, Prefix extends string> = Extract<
  OrderedPostIndex<Contract>,
  { readonly prefix: Prefix }
>;

type Compared<Index> = Index extends {
  readonly prefix: infer Prefix;
  readonly columns: infer Columns;
  readonly unique: infer Unique;
}
  ? { readonly prefix: Prefix; readonly columns: Columns; readonly unique: Unique }
  : never;

describe('a TS-built index with sorted columns has the type the emitted contract gives it', () => {
  test('a plain and a sorted column', () => {
    type BuiltIndex = ByPrefix<Built<'postgresParity'>, 'ordered_posts_user_id_created_at_idx'>;
    expectTypeOf<BuiltIndex>().not.toBeAny();
    expectTypeOf<Compared<BuiltIndex>>().not.toBeNever();
    expectTypeOf<Compared<BuiltIndex>>().toEqualTypeOf<
      Compared<ByPrefix<Emitted<'postgresParity'>, 'ordered_posts_user_id_created_at_idx'>>
    >();
  });

  test('a unique index with a direction and a nulls placement', () => {
    type BuiltIndex = ByPrefix<Built<'postgresParity'>, 'ordered_posts_title_idx'>;
    expectTypeOf<Compared<BuiltIndex>>().not.toBeNever();
    expectTypeOf<Compared<BuiltIndex>>().toEqualTypeOf<
      Compared<ByPrefix<Emitted<'postgresParity'>, 'ordered_posts_title_idx'>>
    >();
  });
});
