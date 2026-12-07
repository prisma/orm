import { Collection } from '@internal/sql-orm-client';
import { describe, expect, expectTypeOf, it } from 'vitest';
import { defineContract, mysql8_4, mysqlDriver } from '../../src/exports/contract-builder';
import mysql, { type MysqlClient, type MysqlTransactionContext } from '../../src/exports/runtime';
import mysqlStatic, { contractFromJson } from '../../src/exports/static';
import type { Contract } from '../fixtures/generated/contract.d';
import contractJson from '../fixtures/generated/contract.json' with { type: 'json' };

const contract = contractFromJson<Contract>(contractJson);

describe('the fragment member of a MySQL client', () => {
  it('is on db and the static entry, not on db.orm', () => {
    const db = mysql({ contract });

    expect(typeof db.fragment).toBe('function');
    expect(mysqlStatic({ contract }).fragment).toBe(db.fragment);
    expect(Reflect.get(db.orm, 'fragment')).toBeUndefined();
    expectTypeOf(db.orm).not.toHaveProperty('fragment');
  });

  it('has one type on the client and a transaction', () => {
    expectTypeOf<MysqlTransactionContext<Contract>['fragment']>().toEqualTypeOf<
      MysqlClient<Contract>['fragment']
    >();
  });

  it('builds a fragment a collection of the client applies', () => {
    const db = mysql({ contract });
    const firstByEmail = db.fragment(
      { email: { codecId: 'sql/varchar@1', nullable: false } },
      (rows) => rows.orderBy((r) => r.email.asc()).limit(1),
    );

    expect(db.toSql(db.orm.User.with(firstByEmail).select('id').prepared.all().plan).sql).toBe(
      'SELECT `User`.`id` AS `id` FROM `User` ORDER BY `User`.`email` ASC LIMIT 1',
    );
  });
});

describe('a MySQL model named fragment', () => {
  it('is the collection db.orm.fragment, beside db.fragment', () => {
    const db = mysql({
      contract: defineContract(
        { requiredCapabilities: [...mysql8_4, ...mysqlDriver] },
        ({ field, model, type }) => ({
          models: {
            fragment: model('fragment', { fields: { id: field.column(type.Int()).id() } }),
          },
        }),
      ),
    });

    expect(db.orm.fragment).toBeInstanceOf(Collection);
    expectTypeOf(db.orm.fragment).toHaveProperty('all');
    expect(typeof db.fragment).toBe('function');
  });
});
