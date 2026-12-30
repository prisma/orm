import { Collection } from '@internal/sql-orm-client';
import { describe, expect, expectTypeOf, it } from 'vitest';
import { defineContract, postgres18, postgresDriver } from '../../src/exports/contract-builder';
import postgres from '../../src/exports/runtime';
import postgresServerless from '../../src/exports/serverless';

const contract = defineContract(
  { requiredCapabilities: [...postgres18, ...postgresDriver], namespaces: ['fragment'] },
  ({ field, model, gen, type }) => ({
    models: {
      Audit: model('Audit', {
        namespace: 'fragment',
        fields: {
          id: field.column(type.Char(36)).id().onCreate(gen.uuid()),
          label: field.column(type.String()),
        },
      }).sql({ table: 'audits' }),
    },
  }),
);

describe('a namespace named fragment', () => {
  it('is db.orm.fragment beside db.fragment on a client', () => {
    const db = postgres({ contract, url: 'postgres://localhost/db' });
    const labelled = db.fragment({ label: { codecId: 'pg/text@1', nullable: false } }, (rows) =>
      rows.where((r) => r.label.eq('x')),
    );

    expect(db.orm.fragment.Audit).toBeInstanceOf(Collection);
    expect(db.orm.fragment.Audit.with(labelled).state.filters).toHaveLength(1);
    expectTypeOf(db.orm.fragment).toHaveProperty('Audit');
    expectTypeOf(db.fragment).toBeFunction();
  });

  it('is beside fragment on the serverless client', () => {
    const serverless = postgresServerless({ contract });

    expect(typeof serverless.fragment).toBe('function');
    expectTypeOf<
      Awaited<ReturnType<typeof serverless.connect>>['orm']['fragment']
    >().toHaveProperty('Audit');
  });
});
