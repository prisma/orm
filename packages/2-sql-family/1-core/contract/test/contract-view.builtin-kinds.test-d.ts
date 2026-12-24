import type { SingleNamespaceView } from '@internal/framework-components/ir';
import { expectTypeOf, test } from 'vitest';
import type { SqlBuiltinKind } from '../src/contract-view';

type Entries = {
  readonly table: { readonly users: { readonly name: 'users' } };
  readonly view: { readonly totals: { readonly control: 'external' } };
  readonly policy: { readonly ownRows: { readonly name: 'ownRows' } };
};

type View = SingleNamespaceView<Entries, SqlBuiltinKind>;

test('a pack-contributed kind stays reachable under entries', () => {
  expectTypeOf<View['entries']['policy']>().toEqualTypeOf<Entries['policy']>();
});

test('a database view is reachable under entries', () => {
  expectTypeOf<View['entries']['view']>().toEqualTypeOf<Entries['view']>();
});

test('entries holds exactly the kinds that are not promoted', () => {
  expectTypeOf<keyof View['entries']>().toEqualTypeOf<'policy' | 'view'>();
});
