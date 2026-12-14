import { Collection, orm } from '@internal/sql-orm-client';
import { describe, expect, expectTypeOf, it } from 'vitest';
import type { Contract } from '../../1-target/test/fixtures/sqlite-contract.d';
import contractJson from '../../1-target/test/fixtures/sqlite-contract.json' with { type: 'json' };
import { defineContract, sqlite3_38, sqliteDriver } from '../src/exports/contract-builder';
import sqlite from '../src/exports/runtime';
import sqliteStatic, { contractFromJson } from '../src/exports/static';

const withFragmentModel = defineContract(
  { requiredCapabilities: [...sqlite3_38, ...sqliteDriver] },
  ({ field, model, gen, type }) => ({
    models: {
      fragment: model('fragment', {
        fields: { id: field.column(type.sql.Char(36)).id().onCreate(gen.uuid()) },
      }),
    },
  }),
);

describe('a model named fragment', () => {
  it('is the collection db.orm.fragment, and db.fragment is still the fragment member', () => {
    const db = sqlite({ contract: withFragmentModel });

    expect(db.orm.fragment).toBeInstanceOf(Collection);
    expectTypeOf(db.orm.fragment).toHaveProperty('all');
    expect(typeof db.fragment).toBe('function');
    expectTypeOf(db.fragment).toBeFunction();
  });
});

describe('the static entry', () => {
  it('has the fragment member of the client', () => {
    const contract = contractFromJson<Contract>(contractJson);

    expect(sqliteStatic({ contract }).fragment).toBe(sqlite({ contract }).fragment);
  });
});

describe('db.orm and tx.orm', () => {
  it('enumerate as the namespace does', async () => {
    const db = sqlite({ contract: contractFromJson<Contract>(contractJson), path: ':memory:' });
    const namespace = orm({ runtime: db.runtime(), context: db.context }).__unbound__;
    const txKeys = await db.transaction(async (tx) => Object.keys(tx.orm));
    await db.close();

    expect({ db: Object.keys(db.orm), tx: txKeys }).toEqual({
      db: Object.keys(namespace ?? {}),
      tx: Object.keys(namespace ?? {}),
    });
  });
});
