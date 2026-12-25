import { describe, expect, it } from 'vitest';
import { sharedGetter } from '../src/exports/family-wiring';

const withTotal = sharedGetter('total', (state: { count: number }) => state.count * 2);

describe('sharedGetter', () => {
  it('reads the current state, also through an object that inherits the property', () => {
    const state = { count: 1 };
    const target = withTotal({ name: 'a' }, state);
    const inheriting: typeof target = Object.create(target);
    const before = [target.total, inheriting.total];
    state.count = 5;

    expect({ before, after: [target.total, inheriting.total] }).toEqual({
      before: [2, 2],
      after: [10, 10],
    });
  });

  it('lists the property and hides the state, so a spread copies the value', () => {
    const target = withTotal({ name: 'a' }, { count: 1 });
    const copy = { ...target };

    expect({ keys: Reflect.ownKeys(copy), copy }).toEqual({
      keys: ['name', 'total'],
      copy: { name: 'a', total: 2 },
    });
  });

  it('gives every object the same getter function', () => {
    const [first, second] = [1, 2].map(
      (count) => Object.getOwnPropertyDescriptor(withTotal({}, { count }), 'total')?.get,
    );

    expect(first).toBeTypeOf('function');
    expect(second).toBe(first);
  });
});
