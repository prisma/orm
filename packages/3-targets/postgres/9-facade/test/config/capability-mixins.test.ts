import { describe, expect, it } from 'vitest';
import * as configExports from '../../src/exports/config';

describe('the mixins /config supplies', () => {
  it('are the lists /config exports, under the same names and with the same keys', () => {
    const lists = Object.entries(configExports).filter(
      ([name, value]) =>
        name !== 'capabilityMixins' &&
        Array.isArray(value) &&
        value.every((key: unknown) => typeof key === 'string'),
    );

    expect(configExports.capabilityMixins.map(({ name, keys }) => [name, keys])).toEqual(lists);
  });
});
