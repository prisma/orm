import type { Client } from 'pg';

/** Changes Supabase had made to its own `auth` and `storage` tables on new hosted projects by 2026-12-22, after the reference fixture was captured. */
export async function applyHostedChanges(client: Client): Promise<void> {
  await client.query(`
    DROP TABLE storage.iceberg_tables, storage.iceberg_namespaces CASCADE;
    DROP INDEX storage.bucketid_objname;
    ALTER TYPE auth.factor_type ADD VALUE 'recovery_code';
  `);
}
