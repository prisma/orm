import { expectTypeOf, test } from 'vitest';
import type { NullableScopeTable } from '../src/scope';

test('outer-join nullability preserves list cardinality and element nullability', () => {
  type Source = {
    tags: {
      codecId: 'pg/text@1';
      nullable: false;
      many: true;
      elementNullable: false;
      input?: readonly string[];
    };
    loose: {
      codecId: 'pg/text@1';
      nullable: false;
      many: true;
      elementNullable: true;
    };
    id: { codecId: 'pg/int4@1'; nullable: false; input?: number };
  };
  type Actual = NullableScopeTable<Source>;
  expectTypeOf<Actual>().not.toBeAny();
  expectTypeOf<Actual>().toEqualTypeOf<{
    tags: {
      codecId: 'pg/text@1';
      nullable: true;
      many: true;
      elementNullable: false;
      input?: readonly string[] | null;
    };
    loose: {
      codecId: 'pg/text@1';
      nullable: true;
      many: true;
      elementNullable: true;
    };
    id: { codecId: 'pg/int4@1'; nullable: true; input?: number | null };
  }>();
});
