import { sql } from '@internal/sql-contract/sql-expression';
import { createDevDatabase, timeouts } from '@repo/test-utils';
import { Pool } from 'pg';
import { expect, it } from 'vitest';
import { defineContract, field, model, type } from '../src/exports/contract-builder';
import postgres from '../src/exports/runtime';

const contract = defineContract({
  models: {
    Contact: model('Contact', {
      fields: {
        id: field.column(type.Int()).id(),
        tenantId: field.column(type.Int()).column('tenant_id'),
        phone: field.column(type.String()),
        label: field.column(type.String()),
      },
    }).sql(({ cols, constraints }) => ({
      table: 'contact',
      indexes: [
        constraints.index([cols.tenantId, cols.phone], {
          unique: true,
          map: 'contact_tenant_phone',
        }),
      ],
    })),
    PartialContact: model('PartialContact', {
      fields: {
        id: field.column(type.Int()).id(),
        phone: field.column(type.String()),
        active: field.column(type.Boolean()),
      },
    }).sql(({ cols, constraints }) => ({
      table: 'partial_contact',
      indexes: [
        constraints.index([cols.phone], {
          unique: true,
          where: sql`active`,
          map: 'partial_contact_phone',
        }),
      ],
    })),
  },
});

it(
  'uses full unique indexes for exactly one row and refuses partial keys that can match several',
  async () => {
    const database = await createDevDatabase();
    const pool = new Pool({ connectionString: database.connectionString, max: 2 });
    const db = postgres({ contract, pg: pool, verifyMarker: false });
    try {
      await pool.query(
        'CREATE TABLE contact (id int PRIMARY KEY, tenant_id int NOT NULL, phone text NOT NULL, label text NOT NULL)',
      );
      await pool.query('CREATE UNIQUE INDEX contact_tenant_phone ON contact (tenant_id, phone)');
      await pool.query(
        "INSERT INTO contact VALUES (1, 10, '123', 'first'), (2, 20, '123', 'second')",
      );
      const selected = db.orm.public.Contact.whereUnique({ tenantId: 10, phone: '123' } as never);
      await expect(selected.firstOrThrow()).resolves.toMatchObject({ id: 1, label: 'first' });
      await expect(selected.updateOrThrow({ label: 'changed' })).resolves.toMatchObject({
        id: 1,
        label: 'changed',
      });
      expect((await pool.query('SELECT id, label FROM contact ORDER BY id')).rows).toEqual([
        { id: 1, label: 'changed' },
        { id: 2, label: 'second' },
      ]);
      await expect(selected.deleteOrThrow()).resolves.toMatchObject({ id: 1 });
      await expect(selected.first()).resolves.toBeNull();
      await pool.query(
        'CREATE TABLE partial_contact (id int PRIMARY KEY, phone text NOT NULL, active bool NOT NULL)',
      );
      await pool.query(
        'CREATE UNIQUE INDEX partial_contact_phone ON partial_contact (phone) WHERE active',
      );
      await pool.query("INSERT INTO partial_contact VALUES (1, 'same', false), (2, 'same', false)");
      expect(() => db.orm.public.PartialContact.whereUnique({ phone: 'same' } as never)).toThrow(
        expect.objectContaining({ code: 'ORM.ARGUMENT_INVALID' }),
      );
      expect((await pool.query('SELECT count(*)::int AS n FROM partial_contact')).rows).toEqual([
        { n: 2 },
      ]);
    } finally {
      await db.close();
      await pool.end();
      await database.close();
    }
  },
  timeouts.spinUpPpgDev,
);
