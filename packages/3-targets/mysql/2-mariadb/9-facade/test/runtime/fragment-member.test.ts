import { describe, expect, expectTypeOf, it } from 'vitest';
import mariadb from '../../src/exports/runtime';
import mariadbStatic, { contractFromJson } from '../../src/exports/static';
import type { Contract } from '../fixtures/generated/contract.d';
import contractJson from '../fixtures/generated/contract.json' with { type: 'json' };

const contract = contractFromJson<Contract>(contractJson);

describe('the fragment member of a MariaDB client', () => {
  it('is on db and the static entry, not on db.orm', () => {
    const db = mariadb({ contract });

    expect(typeof db.fragment).toBe('function');
    expect(mariadbStatic({ contract }).fragment).toBe(db.fragment);
    expect(Reflect.get(db.orm, 'fragment')).toBeUndefined();
    expectTypeOf(db.orm).not.toHaveProperty('fragment');
  });
});
